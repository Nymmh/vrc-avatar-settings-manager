import { app, dialog } from 'electron'
import { saveStartupDiagnostics } from '../file/saveStartupDiagnostics'
import { baseStatus, type StartupStatus } from '../types/baseStatus'
import { lifecycleAdvice, type lifecycleCategory } from '../types/lifecycleAdvice'

export function showStartupFailure(
  lifetime: AbortController,
  failedStage: lifecycleCategory,
  health: Record<lifecycleCategory, StartupStatus>,
  err: unknown
): void {
  if (lifetime.signal.aborted) return

  lifetime.abort()
  health[failedStage] = baseStatus.failed
  const diag = saveStartupDiagnostics(health)
  const detail = [lifecycleAdvice[failedStage], err instanceof Error ? err.message : String(err)]

  if (diag) {
    detail.push('Startup summary: ' + diag)
  }
  try {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'Startup Failure',
      message: `ASM could not start (${failedStage})`,
      detail: detail.join('\n\n'),
      buttons: ['Quit', 'Restart'],
      defaultId: 0,
      cancelId: 0
    })

    if (choice === 1) app.relaunch()
  } finally {
    app.quit()
  }
}
export type { lifecycleCategory }
