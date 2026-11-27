import { BrowserWindow, dialog } from 'electron'
import { Logger } from 'electron-log'
import fs from 'fs'
import { checkDataFolder } from '../file/checkDataFolder'
import type { operationResultInterface } from '../types/ipc'

export async function loadAvatarConfig(
  log: Logger,
  mainWindow: BrowserWindow
): Promise<exportAllConfigsInterface | operationResultInterface | string | null> {
  const dataFolder = checkDataFolder()

  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Select an Avatar Share Code or JSON',
    defaultPath: dataFolder.avatarData,
    filters: [
      {
        name: 'JSON, TXT Files',
        extensions: ['json', 'txt']
      },
      {
        name: 'JSON Files',
        extensions: ['json']
      },
      {
        name: 'Text Files',
        extensions: ['txt']
      },
      {
        name: 'All Files',
        extensions: ['*']
      }
    ],
    properties: ['openFile']
  })

  if (canceled || filePaths.length === 0) {
    log.info('Load configuration canceled or no file selected')
    return null
  }

  try {
    const data = fs.readFileSync(filePaths[0], 'utf-8')
    let parsed: unknown

    try {
      parsed = JSON.parse(data)
    } catch {
      return data
    }

    if (typeof parsed === 'string') return parsed
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('avatarId' in parsed)) {
      return {
        success: false,
        message: 'Invalid avatar file. Select an avatar or config export.'
      }
    }

    return parsed as exportAllConfigsInterface
  } catch (e) {
    log.error('Failed to load configuration file', e)
    return null
  }
}
