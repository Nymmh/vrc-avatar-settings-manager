import { app } from 'electron/main'
import { mkdirSync, writeFileSync } from 'fs'
import path from 'path'

export function saveStartupDiagnostics(
  health: Readonly<Record<string, string>>
): string | undefined {
  try {
    const dir = app.getPath('logs')
    mkdirSync(dir, { recursive: true })

    const file = path.join(dir, 'startup-diagnostics.json')
    const recordedAt = new Date().toISOString()
    const summary = {
      recordedAt,
      app: app.getVersion(),
      health
    }

    writeFileSync(file, JSON.stringify(summary, null, 2))
    return file
  } catch {
    return undefined
  }
}
