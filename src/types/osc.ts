import type { Client, Server } from 'node-osc'
import type { OSCQueryService } from '../osc/OSCQueryService'

export type OSCAdvertisedIpMode = 'local' | 'loopback'

export interface OSCInboundDiagnostics {
  rawDatagrams: number
  oscMessages: number
  oscBundles: number
  senders: string[]
}

export interface OSCListenerControls {
  recover: (recoveryIndex: number, shouldCancel?: () => boolean) => Promise<boolean>
  getDiagnostics: () => OSCInboundDiagnostics
  getReceivePort: () => number | null
}

export interface OSCReceiver {
  start: () => Promise<void>
  handleMessage: (data: unknown[]) => void
  stop: () => void
}

export interface OSCConnection {
  client: Client
  server: Server
  query: OSCQueryService
  activeReceivePort: number
  stop: () => Promise<void>
}

export interface OSCQueryExtensions {
  ACCESS: boolean
  VALUE: boolean
  RANGE: boolean
  DESCRIPTION: boolean
  TAGS: boolean
  CRITICAL: boolean
  CLIPMODE: boolean
}

export interface OSCQueryHostInfo {
  NAME: string
  EXTENSIONS: OSCQueryExtensions
  OSC_IP: string
  OSC_PORT: number
  OSC_TRANSPORT: 'UDP' | 'TCP'
}

export type { OSCStartupStatus } from './oscStartupStatus'
