import { execFile, type ExecException } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import type { Logger } from 'electron-log'

const execFileAsync = promisify(execFile)
const tasklist = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe')
const queryTimeoutMs = 5000

export async function isVRChatRunning(signal?: AbortSignal, log?: Logger): Promise<boolean | null> {
  try {
    const { stdout, stderr } = await execFileAsync(
      tasklist,
      ['/FI', 'IMAGENAME eq VRChat.exe', '/NH'],
      {
        timeout: queryTimeoutMs,
        windowsHide: true,
        signal
      }
    )
    if (signal?.aborted) return null
    if (stderr.trim() || !stdout.trim()) {
      log?.warn('VRC process check failed:', stderr.trim() || 'No output received')
      return null
    }

    return /^\s*VRChat\.exe\s+\d+\b/im.test(stdout)
  } catch (error) {
    if (signal?.aborted) return null
    const failure = error as ExecException
    if (failure?.killed && failure.code == null) {
      log?.warn(`VRC process check timed out after ${queryTimeoutMs} ms.`, error)
    } else {
      log?.warn('VRC process check failed:', error)
    }
    // We need to null instead of false here
    // if we false it will incorrectly report VRC is not running
    // then clear current avi data
    // should instead let the monitor figure it out
    // smile :)
    return null
  }
}
