import { BrowserWindow } from 'electron'
import { Logger } from 'electron-log'
import { isVRChatRunning } from '../helpers/isVRChatRunning'
import {
  ASMStorage,
  MAX_PENDING_CHANGES,
  MAX_PARAMETER_NAME_LENGTH,
  MAX_PARAMETER_STRING_LENGTH
} from './ASMStorage'
import { VRChatLogMonitor } from '../file/getVRChatLog'
import { OSCHandler } from '../osc/oscHandler'
import { isDuplicateAvatarChange } from '../osc/isDuplicateAvatarChange'
import { logLocalNetworkSummary } from '../helpers/networkDiagnostics'
import type { OSCListenerControls, OSCStartupStatus } from '../types/osc'

export class VRChatMonitor {
  private isRunning: boolean | null = null
  private vrchatCheckSkipped: boolean = false
  private checkInterval: NodeJS.Timeout | null = null
  private avatarPollingInterval: NodeJS.Timeout | null = null
  private processCheck: AbortController | null = null
  private isCheckingAvatarId: boolean = false
  private avatarPollingGeneration: number = 0
  private oscConnectedAt: number | null = null
  private pendingOSC: {
    packets: Map<
      string,
      {
        data: unknown[]
        receivedAt: number
        confirmsConnection: boolean
      }
    >
    avatarId: string | null
    avatarChangedAt: number
  } | null = null
  private oscWaitTimeout: NodeJS.Timeout | null = null
  private oscWaitStartedAt: number | null = null
  private connectionAttempt: number = 0
  private rejectedOscMessages: number = 0
  private rejectedOscSamples: string[] = []
  private recoveryAttempts: number = 0
  private loggedNetworkSummary: boolean = false
  private readonly POLL_INTERVAL = 5000 // 5 seconds
  private readonly OSC_WAIT_TIMEOUT = 15000
  private readonly MAX_OSC_RECOVERY_ATTEMPTS = 3
  private readonly MAX_REJECTED_SAMPLES = 3

  constructor(
    private log: Logger,
    private mainWindow: BrowserWindow,
    private storage: ASMStorage,
    private vrchatLog: VRChatLogMonitor,
    private oscHandler: OSCHandler,
    private reportOSCStatus: (status: OSCStartupStatus) => void,
    private oscControls?: OSCListenerControls
  ) {}

  async start(shutdown?: AbortSignal): Promise<void> {
    this.log.info('Starting VRChat monitor...')

    if (this.checkInterval) this.stop()
    if (shutdown?.aborted) return
    this.checkInterval = setInterval(() => {
      void this.checkStatus(false, shutdown)
    }, this.POLL_INTERVAL)
    await this.checkStatus(true, shutdown)
  }

  private async checkStatus(initial: boolean, shutdown?: AbortSignal): Promise<void> {
    if (this.processCheck || this.vrchatCheckSkipped || shutdown?.aborted) {
      return
    }

    const check = new AbortController()
    this.processCheck = check
    const signal = shutdown ? AbortSignal.any([shutdown, check.signal]) : check.signal

    try {
      const currentStatus = await isVRChatRunning(signal, this.log)
      if (signal.aborted || this.vrchatCheckSkipped) return
      if (currentStatus === null) {
        if (initial) this.reportWaitingForVRChat()
        return
      }

      const previousStatus = this.isRunning
      if (previousStatus === currentStatus) return

      this.isRunning = currentStatus

      if (currentStatus) {
        this.log.info('VRChat started')
        void this.startSession()
      } else if (previousStatus === true) {
        this.log.info('VRChat closed - cleaning up data')
        this.stopAvatarIdPolling()
        this.clearOSCWait()
        this.oscConnectedAt = null
        this.pendingOSC = null
        this.recoveryAttempts = 0
        this.loggedNetworkSummary = false
        this.storage.cleanState()
        this.vrchatLog.stop()
        this.reportWaitingForVRChat()
      } else if (initial) {
        this.reportWaitingForVRChat()
      }

      this.mainWindow.webContents.send('vrchat-status-changed', { isRunning: currentStatus })
    } catch (error) {
      this.log.error('Error checking VRChat status:', error)
    } finally {
      if (this.processCheck === check) this.processCheck = null
    }
  }

  stop(): void {
    this.processCheck?.abort()
    this.processCheck = null
    this.isRunning = null
    this.vrchatCheckSkipped = false
    if (this.checkInterval) {
      clearInterval(this.checkInterval)
      this.checkInterval = null
    }

    this.stopAvatarIdPolling()
    this.clearOSCWait()
    this.oscConnectedAt = null
    this.pendingOSC = null
    this.recoveryAttempts = 0
    this.loggedNetworkSummary = false
    this.vrchatLog.stop()
    this.log.info('VRChat monitor stopped')
  }

  getStatus(): boolean {
    return this.isRunning === true
  }

  isOSCConnected(): boolean {
    return this.oscConnectedAt !== null
  }

  skipVRChatCheck(): boolean {
    if (this.isRunning || !this.checkInterval) return false

    this.vrchatCheckSkipped = true
    this.processCheck?.abort()
    this.isRunning = true
    this.log.info('VRChat check skipped by user. Assuming VRChat is running until the app closes.')
    void this.startSession()

    return true
  }

  private async startSession(): Promise<void> {
    const pending = this.pendingOSC

    try {
      this.waitForOSC()
      await this.vrchatLog.start()

      if (!pending) return

      for (const [address, packet] of pending.packets) {
        if (this.pendingOSC !== pending) return

        pending.packets.delete(address)

        const logCreatedAt = this.vrchatLog.getCurrentLog()?.createdAt

        if (logCreatedAt && packet.receivedAt < logCreatedAt.getTime()) continue
        if (!packet.confirmsConnection && this.oscConnectedAt === null) continue

        await this.dispatchOSCMessage(packet.data, packet.receivedAt).catch((error) =>
          this.log.error('Error handling OSC message:', error)
        )
      }
    } catch (error) {
      this.log.error('Error starting VRChat session:', error)
    } finally {
      if (this.pendingOSC === pending) this.pendingOSC = null
    }
  }

  private clearOSCWait(): void {
    if (this.oscWaitTimeout) clearTimeout(this.oscWaitTimeout)
    this.oscWaitTimeout = null
  }

  private reportWaitingForVRChat(): void {
    this.reportOSCStatus({
      state: 'waiting-vrchat',
      attempt: this.connectionAttempt,
      message: 'Waiting for VRChat...'
    })
  }

  private waitForOSC(message?: string): void {
    this.clearOSCWait()
    this.oscConnectedAt = null
    this.oscWaitStartedAt = Date.now()
    this.rejectedOscMessages = 0
    this.rejectedOscSamples = []
    this.connectionAttempt++
    const attempt = this.connectionAttempt
    this.reportOSCStatus({
      state: 'waiting-osc',
      attempt,
      vrchatCheckSkipped: this.vrchatCheckSkipped,
      message:
        message ??
        (this.vrchatCheckSkipped
          ? 'Waiting for an OSC response...'
          : 'VRChat is running.\nWaiting for an OSC response...')
    })

    this.oscWaitTimeout = setTimeout(() => {
      this.oscWaitTimeout = null
      this.log.warn(
        `No OSC response from VRC after ${this.OSC_WAIT_TIMEOUT / 1000} seconds (attempt ${attempt}). Still waiting...`
      )
      void this.handleOSCWaitTimeout(attempt)
    }, this.OSC_WAIT_TIMEOUT)
  }

  private async handleOSCWaitTimeout(attempt: number): Promise<void> {
    let avatarId: string | null = null
    if (typeof this.vrchatLog.getAvatarIdFromOscQuery === 'function') {
      try {
        avatarId = await this.vrchatLog.getAvatarIdFromOscQuery()
      } catch (error) {
        this.log.error('Error hitting OSCQuery after timeout:', error)
      }
    }

    if (!this.isRunning || this.oscConnectedAt !== null || this.connectionAttempt !== attempt) {
      return
    }

    if (!avatarId) {
      await this.logVRChatOscAdvertisement(attempt)
      if (!this.isRunning || this.oscConnectedAt !== null || this.connectionAttempt !== attempt) {
        return
      }

      this.log.info(
        `OSCQuery hit did not find an active avatar (attempt ${attempt}), OSC might be disabled in VRC`
      )

      this.reportOSCStatus({
        state: 'failed',
        attempt,
        vrchatCheckSkipped: this.vrchatCheckSkipped,
        message:
          'No OSC response received.\nEnable OSC in VRChat under Options > OSC.\nStill waiting for OSC...'
      })
      return
    }

    const diagnostics = this.formatInboundDiagnostics()
    this.log.warn(
      `VRC OSCQuery is active (avatar ${avatarId}), no usable OSC messages arrived (attempt ${attempt}: ${diagnostics})`
    )

    await this.logVRChatOscAdvertisement(attempt)
    if (!this.isRunning || this.oscConnectedAt !== null || this.connectionAttempt !== attempt) {
      return
    }

    if (!this.loggedNetworkSummary) {
      this.loggedNetworkSummary = true
      logLocalNetworkSummary(this.log)
    }

    // port and adapter rotate
    // because heck vrc
    // we got no packets
    if (this.oscControls && this.recoveryAttempts < this.MAX_OSC_RECOVERY_ATTEMPTS) {
      const recoveryAttempt = ++this.recoveryAttempts
      const recoveryMessage =
        `OSC is enabled, but ASM has not received OSC packets yet.\n` +
        `Retrying OSC connection (${recoveryAttempt}/${this.MAX_OSC_RECOVERY_ATTEMPTS})...`

      this.log.info(`Trying OSC recovery (${recoveryAttempt}/${this.MAX_OSC_RECOVERY_ATTEMPTS})`)
      this.reportOSCStatus({
        state: 'waiting-osc',
        attempt,
        vrchatCheckSkipped: this.vrchatCheckSkipped,
        message: recoveryMessage
      })

      let recovered = false
      try {
        recovered = await this.oscControls.recover(
          recoveryAttempt - 1,
          () => this.oscConnectedAt !== null
        )
      } catch (error) {
        this.log.error('OSC recovery failed:', error)
      }

      if (!this.isRunning || this.oscConnectedAt !== null || this.connectionAttempt !== attempt) {
        return
      }

      if (recovered) {
        this.waitForOSC(recoveryMessage)
        return
      }
    }

    this.reportOSCStatus({
      state: 'failed',
      attempt,
      vrchatCheckSkipped: this.vrchatCheckSkipped,
      message:
        'OSC is enabled, but ASM is not receiving OSC packets.\nToggle OSC off and on in VRC.\nStill waiting for OSC...'
    })
  }

  private formatInboundDiagnostics(): string {
    const diag = this.oscControls?.getDiagnostics()
    const samplesSuffix =
      this.rejectedOscSamples.length > 0
        ? `, rejected samples: ${this.rejectedOscSamples.join(', ')}`
        : ''

    if (!diag) {
      return `${this.rejectedOscMessages} rejected${samplesSuffix}`
    }

    const senders = diag.senders.length > 0 ? diag.senders.join(', ') : 'none'
    return `${diag.rawDatagrams} UDP packets, ${diag.oscMessages} OSC messages, ${diag.oscBundles} bundles, ${this.rejectedOscMessages} rejected${samplesSuffix}, senders: ${senders}`
  }

  private recordRejectedMessage(address?: unknown, payload?: unknown): void {
    if (this.oscConnectedAt !== null) return
    this.rejectedOscMessages++
    if (this.rejectedOscSamples.length >= this.MAX_REJECTED_SAMPLES) return

    const addrText =
      typeof address === 'string' && address.length > 0 ? address.slice(0, 80) : typeof address
    const sample = `${addrText}(${typeof payload})`
    if (!this.rejectedOscSamples.includes(sample)) {
      this.rejectedOscSamples.push(sample)
    }
  }

  private async logVRChatOscAdvertisement(attempt: number): Promise<void> {
    if (typeof this.vrchatLog.getOscAdvertisementDiagnostics !== 'function') {
      return
    }

    try {
      const info = await this.vrchatLog.getOscAdvertisementDiagnostics()
      if (!info) return

      const hostInfoSummary = info.hostInfoError
        ? `unreachable (${info.hostInfoError})`
        : `${info.hostInfoIp ?? 'unknown'}:${info.hostInfoPort ?? 'unknown'}`
      this.log.info(
        `VRC OSC info (attempt ${attempt}): ${info.serviceName ?? 'none'}, OSCQuery ${info.oscQueryPort ?? 'none'}, OSC ${info.oscPort ?? 'none'}, host ${hostInfoSummary}`
      )
    } catch (error) {
      this.log.error('Error reading VRC OSC info:', error)
    }
  }

  async handleOSCMessage(data: unknown[]): Promise<void> {
    if (!Array.isArray(data)) {
      this.recordRejectedMessage('non-array', data)
      return
    }
    if (this.oscConnectedAt === null || this.pendingOSC) {
      const [address, payload] = data
      const isAvatarChange =
        address === '/avatar/change' &&
        typeof payload === 'string' &&
        /^avtr_[a-zA-Z0-9_-]+$/.test(payload)

      if (
        typeof address !== 'string' ||
        !(
          typeof payload === 'boolean' ||
          typeof payload === 'string' ||
          (typeof payload === 'number' && Number.isFinite(payload))
        )
      ) {
        this.recordRejectedMessage(address, payload)
        return
      }

      const isParameter =
        address.startsWith('/avatar/parameters/') && address.length > '/avatar/parameters/'.length
      const confirmsConnection = isAvatarChange || isParameter

      if (
        !confirmsConnection &&
        (!this.pendingOSC?.avatarId || address === '/avatar/change' || !address.startsWith('/'))
      ) {
        this.recordRejectedMessage(address, payload)
        return
      }

      if (!this.isRunning || this.pendingOSC) {
        if (
          address.length > MAX_PARAMETER_NAME_LENGTH + '/avatar/parameters/'.length ||
          (typeof payload === 'string' && payload.length > MAX_PARAMETER_STRING_LENGTH)
        ) {
          this.recordRejectedMessage(address, payload)
          return
        }

        const receivedAt = Date.now()
        const pending = (this.pendingOSC ??= {
          packets: new Map(),
          avatarId: null,
          avatarChangedAt: 0
        })

        if (isAvatarChange) {
          if (
            !isDuplicateAvatarChange(payload, receivedAt, pending.avatarId, pending.avatarChangedAt)
          ) {
            pending.packets.clear()
            pending.avatarId = payload
            pending.avatarChangedAt = receivedAt
          }
        } else {
          pending.packets.delete(address)
        }
        if (pending.packets.size < MAX_PENDING_CHANGES || pending.packets.has(address)) {
          pending.packets.set(address, { data: [address, payload], receivedAt, confirmsConnection })
        }
        return
      }
    }
    await this.dispatchOSCMessage(data)
  }

  private async dispatchOSCMessage(data: unknown[], receivedAt?: number): Promise<void> {
    if (this.oscConnectedAt === null) {
      this.oscConnectedAt = receivedAt ?? Date.now()
      const elapsedMs =
        this.oscWaitStartedAt !== null
          ? Math.max(0, this.oscConnectedAt - this.oscWaitStartedAt)
          : 0
      const firstAddress = typeof data[0] === 'string' ? data[0].slice(0, 80) : 'unknown'

      this.log.info(
        `OSC connected on attempt ${this.connectionAttempt} in ${elapsedMs}ms (${firstAddress}, ${this.formatInboundDiagnostics()})`
      )
      this.recoveryAttempts = 0
      this.loggedNetworkSummary = false
      this.clearOSCWait()
      this.reportOSCStatus({
        state: 'ready',
        attempt: this.connectionAttempt,
        message: 'Receiving OSC from VRChat.'
      })
    }

    await this.oscHandler.handleMessage(data, receivedAt)
    if (this.isRunning && !this.storage.hasOscAvatarId()) this.startAvatarIdPolling()
  }

  public onNewLogFileFound(): void {
    if (!this.isRunning) {
      return
    }

    const logCreatedAt = this.vrchatLog.getCurrentLog()?.createdAt
    if (logCreatedAt && !this.storage.hasOscAvatarId(logCreatedAt.getTime())) {
      this.storage.cleanState()
      if (this.oscConnectedAt !== null && this.oscConnectedAt < logCreatedAt.getTime()) {
        this.waitForOSC()
      }
    }

    this.log.info('New VRChat log detected, restarting avatar ID polling')
    this.stopAvatarIdPolling()
    if (this.oscConnectedAt !== null) this.startAvatarIdPolling()
  }

  private startAvatarIdPolling(): void {
    if (this.avatarPollingInterval) {
      return
    }

    this.log.info('Starting avatar ID polling...')
    this.avatarPollingInterval = setInterval(() => {
      void this.checkAvatarIdFromLog()
    }, this.POLL_INTERVAL)
    void this.checkAvatarIdFromLog()
  }

  private stopAvatarIdPolling(): void {
    this.avatarPollingGeneration++
    if (this.avatarPollingInterval) {
      clearInterval(this.avatarPollingInterval)
      this.avatarPollingInterval = null
      this.log.info('Stopped avatar ID polling')
    }
  }

  private async checkAvatarIdFromLog(): Promise<void> {
    if (this.isCheckingAvatarId || !this.isRunning || this.oscConnectedAt === null) {
      return
    }

    if (this.storage.hasOscAvatarId()) {
      this.stopAvatarIdPolling()
      return
    }

    this.isCheckingAvatarId = true
    const generation = this.avatarPollingGeneration

    try {
      const avatarId =
        (await this.vrchatLog.getAvatarIdFromOscQuery()) ??
        (await this.vrchatLog.getAvatarIdFromLog())

      if (!this.isRunning || generation !== this.avatarPollingGeneration) {
        return
      }

      if (this.storage.hasOscAvatarId()) {
        this.stopAvatarIdPolling()
        return
      }

      if (!avatarId) {
        return
      }

      if (this.storage.getCurrentAvatarId() !== avatarId) {
        this.log.info(`Recovered avatar ID: ${avatarId}`)
        await this.oscHandler.handleAvatarChangeTrigger(avatarId)
      }

      if (generation === this.avatarPollingGeneration && this.storage.hasOscAvatarId()) {
        this.log.info('Avatar polling stopping')
        this.stopAvatarIdPolling()
      }
    } catch (error) {
      this.log.error('Error checking avatar ID from log:', error)
    } finally {
      this.isCheckingAvatarId = false
    }
  }
}
