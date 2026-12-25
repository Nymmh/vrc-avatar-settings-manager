import Database from 'better-sqlite3'
import { Logger } from 'electron-log'
import { OSCPortSettings } from '../types/oscPorts'
import {
  DEFAULT_OSC_RECEIVE_PORT,
  DEFAULT_OSC_SEND_PORT,
  isValidPortNumber
} from '../helpers/oscPorts'

export function getOSCPortSettings(db: Database, log: Logger): OSCPortSettings {
  try {
    const rows = db
      .prepare(`SELECT key, value FROM settings WHERE key IN ('oscSendPort', 'oscReceivePort')`)
      .all() as { key: string; value: string }[]

    let sendPort = DEFAULT_OSC_SEND_PORT
    let receivePort: number | null = DEFAULT_OSC_RECEIVE_PORT

    for (const row of rows) {
      if (row.key === 'oscSendPort') {
        const port = Number(row.value)

        if (isValidPortNumber(port)) sendPort = port
      } else if (row.key === 'oscReceivePort') {
        const port = Number(row.value.trim())
        receivePort = row.value.trim() !== '' && isValidPortNumber(port) ? port : null
      }
    }

    return {
      sendPort,
      receivePort
    }
  } catch (e) {
    log.error('Error getting OSC port settings', e)
    return {
      sendPort: DEFAULT_OSC_SEND_PORT,
      receivePort: DEFAULT_OSC_RECEIVE_PORT
    }
  }
}
