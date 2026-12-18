export type AppUpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'installing'
  | 'error'
  | 'unavailable'

export interface AppUpdateStatus {
  state: AppUpdateState
  message: string
  version?: string
  progress?: number
  manual?: boolean
}

export interface AppUpdateController {
  getStatus: () => AppUpdateStatus
  checkForUpdates: (manual?: boolean) => Promise<AppUpdateStatus>
  installUpdate: () => Promise<{ success: boolean; message: string }>
  stop: () => void
}
