export interface OSCPortSettings {
  sendPort: number
  receivePort: number | null
}

export interface OSCPortStatus extends OSCPortSettings {
  activeReceivePort: number | null
}

export interface OSCPortTestResult {
  success: boolean
  message: string
}
