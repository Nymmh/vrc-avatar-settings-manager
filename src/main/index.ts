import { baseStatus, type StartupStatus } from '../types/baseStatus'
import type { lifecycleCategory } from '../types/lifecycleAdvice'
import { saveStartupDiagnostics } from '../file/saveStartupDiagnostics'
import { app } from 'electron'
import { showStartupFailure } from '../services/showStartupFailure'

function runMeow(): void {
  const lifetime = new AbortController()
  const health: Record<lifecycleCategory, StartupStatus> = {
    components: baseStatus.starting,
    storage: baseStatus.pending,
    database: baseStatus.pending,
    window: baseStatus.pending,
    OSC: baseStatus.pending
  }
  let stage: keyof typeof health = 'components'
  let mainLife: typeof import('./mainLifecycle') | undefined
  let shutdown: 'running' | 'closing' | 'closed' = 'running'
  let focusRequested = false

  function requestWindowFocus(): void {
    if (lifetime.signal.aborted) return
    if (health.window !== baseStatus.ready) {
      focusRequested = true
      return
    }

    void mainLife
      ?.openWindow(lifetime.signal)
      .catch((e) => showStartupFailure(lifetime, 'window', health, e))
  }

  app.on('second-instance', requestWindowFocus)
  app.on('activate', requestWindowFocus)

  const startup = app
    .whenReady()
    .then(async () => {
      if (lifetime.signal.aborted) return
      mainLife = await import('./mainLifecycle')
      if (lifetime.signal.aborted) return

      await mainLife.startLifecycle(lifetime.signal, (next) => {
        health[stage] = baseStatus.ready
        stage = next
        health[stage] = baseStatus.starting

        if (stage === 'OSC') {
          saveStartupDiagnostics(health)
          if (focusRequested) {
            requestWindowFocus()
          }
        }
      })

      if (!lifetime.signal.aborted) {
        health[stage] = baseStatus.ready
        saveStartupDiagnostics(health)
      }
    })
    .catch((e) => showStartupFailure(lifetime, stage, health, e))

  app.on('before-quit', () => lifetime.abort())
  app.on('will-quit', async (event) => {
    if (shutdown === 'closed') return
    event.preventDefault()
    if (shutdown === 'closing') return
    shutdown = 'closing'
    lifetime.abort()

    try {
      if (app.isReady()) await startup
      await mainLife?.stopLifecycle()
    } catch (e) {
      console.error('Shutdown error: ', e)
    } finally {
      shutdown = 'closed'
      setImmediate(() => app.quit())
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

if (app.requestSingleInstanceLock()) runMeow()
else app.quit()
