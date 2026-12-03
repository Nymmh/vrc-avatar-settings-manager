import { BrowserWindow } from 'electron'
import { Logger } from 'electron-log'
import Database from 'better-sqlite3'
import { Client } from 'node-osc'
import { avatarConfig } from '../services/avatarConfig'
import { getNames } from '../database/getSavedNames'
import { applyPreset } from '../database/applyPreset'
import { updatePreset } from '../database/updatePreset'
import { ASMStorage } from '../main/ASMStorage'
import { readOscConfig } from '../file/readOscConfig'
import { isDuplicateAvatarChange } from './isDuplicateAvatarChange'
import { clearNonExcludedFromCache, isExcluded } from '../helpers/excludedParameters'
import { recordOscReceived } from './oscStats'

export class OSCHandler {
  private readonly PARAM_PREFIX = '/avatar/parameters/'
  private readonly PRESET_TOKEN = 'Nymh/ASM/Preset/'
  private readonly outputNames = new Map<string, string | null>()
  private parameterCount: number = 0
  private lastResetTime: number = Date.now()
  private rateInterval: NodeJS.Timeout
  private changeInProgress: boolean = false
  private lastOscAddress: string | null = null
  private lastOscPayload: unknown = undefined
  private lastOscMessageAt: number = 0
  private lastAviChangeId: string | null = null
  private lastAviChangeAt: number = 0
  private lastPresetAddress: string | null = null
  private lastPresetAt: number = 0
  private readonly OSC_MSG_DUP_MS = 50
  private readonly PRESET_DUP_MS = 500

  constructor(
    private log: Logger,
    private mainWindow: BrowserWindow,
    private avatarDB: Database,
    private oscClient: Client,
    private storage: ASMStorage
  ) {
    this.rateInterval = setInterval(() => {
      const now = Date.now()
      const elapsed = (now - this.lastResetTime) / 1000
      const rate = Math.round(this.parameterCount / elapsed)

      if (this.parameterCount > 0) {
        this.mainWindow.webContents.send('parameterRateUpdate', `${rate} params/sec`)
      }

      this.parameterCount = 0
      this.lastResetTime = now
    }, 1000)
  }

  cleanup(): void {
    clearInterval(this.rateInterval)
  }

  async handleMessage(data: unknown[], receivedAt?: number): Promise<void> {
    if (!data || data.length === 0) {
      this.log.warn('Received malformed OSC message')
      return
    }

    const [address, payload] = data as [string, unknown]

    if (typeof address !== 'string') {
      this.log.warn('Received malformed OSC address')
      return
    }

    recordOscReceived()

    const canonicalName = this.outputNames.get(address)
    if (address !== '/avatar/change' && canonicalName === null) {
      this.log.warn(`Ambiguous OSC output address: ${address}`)
      return
    }
    const classifiedAddress =
      address !== '/avatar/change' && canonicalName !== undefined
        ? `${this.PARAM_PREFIX}${canonicalName}`
        : address
    if (isExcluded(classifiedAddress)) return

    if (address === '/avatar/change') {
      if (typeof payload !== 'string' || payload.trim().length === 0) {
        this.log.warn('Avatar change payload is not a nonempty string, malformed data')
        return
      }

      this.storage.confirmAvatarIdFromOsc(receivedAt)
      await this.handleAvatarChangeTrigger(payload, receivedAt)
    } else if (classifiedAddress.includes(this.PRESET_TOKEN)) {
      await this.handlePresets(classifiedAddress)
    } else if (address.startsWith(this.PARAM_PREFIX) || this.outputNames.has(address)) {
      if (this.skipDupOsc(address, payload)) {
        return
      }

      this.handleParamChange(address, payload)
    }
  }

  private skipDupOsc(address: string, payload: unknown): boolean {
    const now = Date.now()
    const deltaMs = now - this.lastOscMessageAt
    const isDup =
      this.lastOscAddress === address &&
      Object.is(this.lastOscPayload, payload) &&
      deltaMs >= 0 &&
      deltaMs <= this.OSC_MSG_DUP_MS

    this.lastOscAddress = address
    this.lastOscPayload = payload
    this.lastOscMessageAt = now

    return isDup
  }

  public async handleAvatarChangeTrigger(
    avatarId: string,
    receivedAt: number = Date.now()
  ): Promise<void> {
    if (this.changeInProgress) {
      this.log.warn('Avatar change already in progress, ignoring...')
      return
    }

    const deltaMs = receivedAt - this.lastAviChangeAt
    const isDupAviChange =
      this.storage.getCurrentAvatarId() === avatarId &&
      isDuplicateAvatarChange(avatarId, receivedAt, this.lastAviChangeId, this.lastAviChangeAt)

    if (isDupAviChange) {
      this.log.info(`Duplicate avatar change ignoring... (deltaMs=${deltaMs}): ${avatarId}`)
      return
    }

    clearNonExcludedFromCache()

    this.lastAviChangeId = avatarId
    this.lastAviChangeAt = receivedAt
    this.changeInProgress = true

    try {
      await this.handleAvatarChange(avatarId)
    } finally {
      this.changeInProgress = false
    }
  }

  private async handleAvatarChange(avatarId: string): Promise<void> {
    this.log.info(`Received avatar change: ${avatarId}`)

    this.outputNames.clear()
    try {
      for (const parameter of readOscConfig(avatarId, this.log).parameters) {
        const address = parameter.output?.address
        if (!address) continue
        this.outputNames.set(address, this.outputNames.has(address) ? null : parameter.name)
      }
    } catch (error) {
      this.log.warn('Could not read OSC output mappings:', error)
    }
    this.storage.clearPendingChanges()
    this.storage.clearLoadedJson()
    this.storage.setCurrentAvatarId(avatarId)
    this.mainWindow.webContents.send('avatarId', { id: avatarId })

    const avatarData = await avatarConfig(
      this.avatarDB,
      avatarId,
      this.mainWindow,
      new Map(),
      this.log
    )

    getNames(this.log, this.avatarDB, this.mainWindow, avatarId)

    const valuedParams = avatarData?.valuedParams

    if (!valuedParams || valuedParams.length === 0) {
      return
    }

    const setPendingChanges = new Map<string, unknown>()

    for (let i = 0; i < valuedParams.length; i++) {
      const param = valuedParams[i]
      if (typeof param === 'string' || param.name === undefined) continue
      setPendingChanges.set(param.name, param.value)
    }

    if (!this.storage.setPendingChangesBulk(setPendingChanges)) {
      this.log.warn('Avatar parameters exceed pending-state limits or contain unsupported values')
    }
    setPendingChanges.clear()
  }

  private async handlePresets(address: string): Promise<void> {
    if (this.storage.getPendingState()) {
      this.log.warn('Preset change already in progress, ignoring...')
      return
    }

    const now = Date.now()
    const deltaMs = now - this.lastPresetAt
    const isDupPreset =
      this.lastPresetAddress === address && deltaMs >= 0 && deltaMs < this.PRESET_DUP_MS

    if (isDupPreset) {
      this.log.info(`Duplicate preset request ignoring... (deltaMs=${deltaMs}): ${address}`)
      return
    }

    this.lastPresetAddress = address
    this.lastPresetAt = now

    try {
      this.storage.setPendingState(true)
      const presetId = this.getPresetId(address)
      if (presetId === null) {
        this.log.warn('Invalid preset address format:', address)
        return
      }

      const currentAvatarId = this.storage.getCurrentAvatarId()

      if (address.includes('Apply')) {
        await applyPreset(
          this.log,
          this.mainWindow,
          this.avatarDB,
          currentAvatarId,
          presetId,
          this.oscClient,
          false
        )
      } else if (address.includes('Update')) {
        await updatePreset(
          this.log,
          this.avatarDB,
          presetId,
          currentAvatarId,
          this.storage.getPendingChanges(),
          this.mainWindow
        )

        await avatarConfig(this.avatarDB, currentAvatarId, this.mainWindow, new Map(), this.log)
        getNames(this.log, this.avatarDB, this.mainWindow, currentAvatarId)
      } else {
        this.log.warn('Unknown preset address:', address)
      }
    } finally {
      this.storage.setPendingState(false)
    }
  }

  private getPresetId(address: string): number | null {
    const tokenIdx = address.indexOf(this.PRESET_TOKEN)
    if (tokenIdx === -1) {
      return null
    }

    const startIdx = tokenIdx + this.PRESET_TOKEN.length
    const endIdx = address.indexOf('/', startIdx)
    if (endIdx === -1) {
      return null
    }

    const presetId = Number.parseInt(address.slice(startIdx, endIdx), 10)
    if (Number.isNaN(presetId)) {
      return null
    }

    return presetId
  }

  private handleParamChange(address: string, payload: unknown): void {
    const mappedName = this.outputNames.get(address)
    if (mappedName === null) {
      this.log.warn(`Ambiguous OSC output address: ${address}`)
      return
    }
    const cleanAddress = mappedName ?? address.slice(this.PARAM_PREFIX.length)
    if (isExcluded(cleanAddress, true)) return
    if (this.storage.setPendingChanges(cleanAddress, payload)) {
      this.parameterCount++
    }
  }
}
