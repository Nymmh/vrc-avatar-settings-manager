import { Logger } from 'electron-log'
import { BrowserWindow } from 'electron'
import Database from 'better-sqlite3'
import { Client } from 'node-osc'
import { readOscConfig } from '../file/readOscConfig'
import { resolveDesktopParameters } from '../services/formatConfig'
import { type OscConfig } from '../services/resolveParameters'
import { applyConfig } from '../services/applyConfig'
import { showDialogNoSound } from '../services/showDialogNoSound'
import { ASMStorage } from '../main/ASMStorage'
import { getApplyConfigBufferSetting } from '../database/getApplyConfigBufferSetting'

// Workaround for some avis having issue updating params, it will be a setting in the app to toggle
// We basically buffer a default value to force it to change on the next update
const APPLY_BUFFER_THRESHOLD = 0.9
const APPLY_BUFFER_VALUE = 0.75

export async function applyFromSaved(
  log: Logger,
  db: Database,
  id: number,
  currentAvatarId: string,
  OSC_CLIENT: Client,
  mainWindow: BrowserWindow,
  storage: ASMStorage
): Promise<boolean> {
  try {
    log.info(`Applying config: ${id}`)

    const q = db
      .prepare('SELECT avatarId,nsfw,parameters FROM avatars WHERE id = ? LIMIT 1')
      .get(id) as applyFromSavedInterface | undefined

    if (!q) {
      log.error(`Config not found: ${id}`)
      return false
    }

    let parameters: valuedParamsInterface[]

    try {
      parameters = JSON.parse(q.parameters)
    } catch {
      log.error('Error parsing JSON:')
      return false
    }

    const warningButtons = ['Apply', 'Cancel']

    if (q.avatarId !== currentAvatarId) {
      const userResponse = await showDialogNoSound(
        warningButtons,
        0,
        'Avatar Mismatch',
        `The avatar ID's do not match. Applying this configuration may lead to unexpected results. Do you want to proceed?`,
        mainWindow
      )

      if (userResponse.response !== 0) {
        log.info('User cancelled avatar mismatch')
        return false
      }
    }

    if (q.nsfw) {
      const userResponse = await showDialogNoSound(
        warningButtons,
        0,
        'NSFW',
        `This config is marked as NSFW. Do you want to proceed?`,
        mainWindow
      )

      if (userResponse.response !== 0) {
        log.info('User cancelled NSFW')
        return false
      }
    }

    let oscConfig: OscConfig
    try {
      oscConfig = readOscConfig(currentAvatarId, log)
    } catch (error) {
      log.warn('Avatar OSC config unavailable; could not apply:', error)
      return false
    }

    const paramsToApply = resolveDesktopParameters(db, parameters, oscConfig, log)
    if (paramsToApply.length === 0) {
      log.warn('No saved parameters matched current avatar; could not apply')
      return false
    }

    const pendingPreview = storage.getPendingChanges()
    const bufferParams: valuedParamsInterface[] = []
    const useApplyBuffer = getApplyConfigBufferSetting(db, log)

    for (const parameter of paramsToApply) {
      const previousValue = pendingPreview.get(parameter.name)
      const needsBuffer =
        useApplyBuffer &&
        parameter.type === 'f' &&
        typeof previousValue === 'number' &&
        previousValue >= APPLY_BUFFER_THRESHOLD &&
        previousValue !== parameter.value

      if (needsBuffer) {
        bufferParams.push({ ...parameter, value: APPLY_BUFFER_VALUE })
      }

      pendingPreview.set(parameter.name, parameter.value)
    }

    if (!storage.canSetPendingChangesBulk(pendingPreview)) {
      log.warn('Config parameters exceed pending-state limits or contain unsupported values')
      return false
    }

    if (storage.getCurrentAvatarId() !== currentAvatarId) {
      log.warn('Active avatar changed before applying saved config; aborting')
      return false
    }

    if (bufferParams.length > 0) {
      const bufferApplied = await applyConfig(log, bufferParams, OSC_CLIENT)
      if (!bufferApplied) {
        log.warn('Apply buffer pass failed; continuing with target parameters')
      }

      if (storage.getCurrentAvatarId() !== currentAvatarId) {
        log.warn('Active avatar changed during apply buffer pass; aborting')
        return false
      }
    }

    const applied = await applyConfig(log, paramsToApply, OSC_CLIENT)

    if (applied && storage.getCurrentAvatarId() === currentAvatarId) {
      const latestPending = storage.getPendingChanges()
      for (const parameter of paramsToApply) {
        latestPending.set(parameter.name, parameter.value)
      }

      if (!storage.setPendingChangesBulk(latestPending)) {
        log.warn('Could not update pending state after applying config')
      }
    }

    return applied
  } catch (e) {
    log.error('Error applying config from saved:', e)
    return false
  }
}
