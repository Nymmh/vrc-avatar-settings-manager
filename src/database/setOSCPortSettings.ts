import Database from 'better-sqlite3'
import { Logger } from 'electron-log'
import { OSCPortSettings } from '../types/oscPorts'

export function setOSCPortSettings(db: Database, settings: OSCPortSettings, log: Logger): boolean {
  try {
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'oscSendPort'`).run(
      String(settings.sendPort)
    )

    db.prepare(`UPDATE settings SET value = ? WHERE key = 'oscReceivePort'`).run(
      settings.receivePort === null ? '' : String(settings.receivePort)
    )

    return true
  } catch (e) {
    log.error('Error setting OSC port settings', e)
    return false
  }
}
