import { Logger } from 'electron-log'
import { Client } from 'node-osc'
import { BrowserWindow } from 'electron'
import { Database } from 'better-sqlite3'
import { saveConfig } from './saveConfig'
import { showDialogNoSound } from '../services/showDialogNoSound'
import { readOscConfig } from '../file/readOscConfig'
import { resolveDesktopParameters, type DesktopParameter } from '../services/formatConfig'
import { type OscConfig } from '../services/resolveParameters'
import { applyConfig } from '../services/applyConfig'

export async function uploadConfigAndApply(
  log: Logger,
  db: Database,
  loadedJson: avatarDBInterface,
  OSC_CLIENT: Client,
  saveName: string,
  saveOption: boolean,
  currentAviId: string,
  avatarName: string,
  mainWindow: BrowserWindow
): Promise<uploadConfigAndApplyTypeInterface> {
  log.info('Uploading configuration and applying...')
  if (
    (loadedJson.type && loadedJson.type !== 'config') ||
    !loadedJson.valuedParams ||
    !Array.isArray(loadedJson.valuedParams) ||
    !loadedJson.avatarId
  ) {
    log.error('Uploaded data is not a valid config')
    return {
      upload: false,
      saveMessage: 'Uploaded data is not a valid config'
    }
  }

  currentAviId = currentAviId?.trim()

  if (currentAviId !== loadedJson.avatarId) {
    const userResponse = await showDialogNoSound(
      ['Yes', 'No'],
      0,
      'Confirm',
      `The avatar ID in the uploaded config does not match the current avatar. Do you want to proceed?`,
      mainWindow
    )

    if (userResponse.response !== 0) {
      log.info('Upload cancelled by user due to avatar ID mismatch')
      return {
        upload: false,
        saveMessage: 'Upload cancelled by user'
      }
    }
  }

  let nsfwResponse = 0
  let upload: unknown

  let oscConfig: OscConfig
  try {
    oscConfig = readOscConfig(currentAviId, log)
  } catch (error) {
    log.warn('Current avatar OSC config not found:', error)
    return { upload: false, saveMessage: 'Current avatar data files not found' }
  }

  let resolvedParams: DesktopParameter[]
  try {
    resolvedParams = resolveDesktopParameters(db, loadedJson.valuedParams, oscConfig, log)
  } catch (error) {
    log.error('Cannot resolve imported parameters:', error)
    return { upload: false, saveMessage: 'Could not map saved parameters to this avatar' }
  }

  if (resolvedParams.length === 0) {
    log.warn('No saved parameters matched current avatar')
    return { upload: false, saveMessage: 'No saved parameters matched this avatar' }
  }

  loadedJson = { ...loadedJson, valuedParams: resolvedParams }

  if (loadedJson?.nsfw) {
    const userResponse = await showDialogNoSound(
      ['Yes', 'No'],
      0,
      'NSFW Warning',
      `This config is marked as NSFW, are you sure you want to apply it?`,
      mainWindow
    )

    nsfwResponse = userResponse.response
  }

  if (nsfwResponse === 0) {
    upload = applyConfig(log, resolvedParams, OSC_CLIENT)
  } else {
    log.info('Upload cancelled by user due to NSFW warning')
    upload = false
  }

  if (!saveOption) {
    const uploadWait = (await upload) as boolean

    log.info(uploadWait ? 'Upload successful' : 'Upload failed')
    return { upload: uploadWait }
  }

  avatarName = avatarName?.trim()
  saveName = saveName?.trim()

  if (!currentAviId) {
    log.error('Invalid avatar ID in file')

    return {
      upload: (await upload) as boolean,
      save: false,
      saveMessage: 'Invalid avatar ID in file'
    }
  }

  if (!avatarName) {
    log.error('Invalid avatar name in file')

    return {
      upload: (await upload) as boolean,
      save: false,
      saveMessage: 'Invalid avatar name in file'
    }
  }

  if (!saveName) {
    log.error('Invalid save name')
    return { upload: (await upload) as boolean, save: false, saveMessage: 'Invalid save name' }
  }

  loadedJson.avatarId = currentAviId
  loadedJson.name = avatarName

  const save = await saveConfig(
    log,
    db,
    loadedJson,
    saveName,
    loadedJson?.nsfw ? true : false,
    true,
    mainWindow
  )

  const u = (await upload) as boolean

  log.info(
    `Upload: ${u ? 'successful' : 'failed'}, Save: ${save.success ? 'successful' : 'failed'}`
  )

  return {
    upload: u,
    save: save.success,
    saveMessage: save.message || ''
  }
}
