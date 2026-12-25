import { OSCPortSettings } from '../types/oscPorts'

export const DEFAULT_OSC_SEND_PORT = 9000
export const DEFAULT_OSC_RECEIVE_PORT: number | null = null

export function isValidPortNumber(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535
}

export function validateOSCPortSettings(input: { sendPort: unknown; receivePort: unknown }): {
  settings?: OSCPortSettings
  error?: string
} {
  const sendPort = Number(String(input.sendPort ?? '').trim())

  if (!isValidPortNumber(sendPort)) {
    return {
      error: 'Send port must be a number between 1 and 65535'
    }
  }

  const receiveText = String(input.receivePort ?? '').trim()
  let receivePort: number | null = null

  if (receiveText !== '') {
    receivePort = Number(receiveText)

    if (!isValidPortNumber(receivePort)) {
      return {
        error: 'Receive port must be empty for Auto or a number between 1 and 65535'
      }
    }
  }

  if (receivePort === sendPort) {
    return {
      error: 'Send port and receive port can not be the same'
    }
  }

  return {
    settings: { sendPort, receivePort }
  }
}

export function isDefaultOSCPortSettings(settings: OSCPortSettings): boolean {
  return (
    settings.sendPort === DEFAULT_OSC_SEND_PORT && settings.receivePort === DEFAULT_OSC_RECEIVE_PORT
  )
}
