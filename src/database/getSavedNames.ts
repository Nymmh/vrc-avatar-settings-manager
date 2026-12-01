import { Logger } from 'electron-log'
import Database from 'better-sqlite3'
import { BrowserWindow } from 'electron'

export function getNames(
  log: Logger,
  db: Database,
  mainWindow: BrowserWindow,
  avatarId: string
): void {
  try {
    log.info(`Fetching saved names for avatarId: ${avatarId}`)
    const names = db
      .prepare('SELECT id,uqid,name,nsfw FROM avatars WHERE avatarId = ?')
      .all(avatarId) as {
      id: number
      uqid: string
      name: string
      nsfw: number
    }[]

    mainWindow.webContents.send('savedNames', names)
  } catch (e) {
    log.error('Error getting saved names:', e)
  }
}
