export const baseStatus = {
  starting: 'starting',
  pending: 'pending',
  failed: 'failed',
  ready: 'ready'
} as const

export type StartupStatus = (typeof baseStatus)[keyof typeof baseStatus]
