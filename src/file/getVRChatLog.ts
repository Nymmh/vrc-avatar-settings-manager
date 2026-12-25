import path from 'node:path'
import fsPromises from 'node:fs/promises'
import { Logger } from 'electron-log'
import { isValidPortNumber } from '../helpers/oscPorts'

const vrcPath = path.join(process.env.APPDATA!.replace('Roaming', 'LocalLow'), 'VRChat/VRChat')
const LOG_FILE_PREFIX = 'output_log_'
const LOG_FILE_SUFFIX = '.txt'
const MAX_LOG_READ = 2 * 1024 * 1024 // 2MB

const AVATAR_DATA_REGEX = /(Saving Avatar Data|Loading Avatar Data):([a-zA-Z0-9_-]+)/g
const OSCQUERY_AD_REGEX = /Advertising Service (VRChat-Client-\S+) of type OSCQuery on (\d+)/g
const OSC_AD_REGEX = /Advertising Service (VRChat-Client-\S+) of type OSC on (\d+)/g

export interface VRChatOscAdvertisementInfo {
  serviceName: string | null
  oscQueryPort: number | null
  oscPort: number | null
}

export interface VRChatOscDiagnostics extends VRChatOscAdvertisementInfo {
  hostInfoIp: string | null
  hostInfoPort: number | null
  hostInfoError: string | null
}

function parseValidPort(value: string | undefined): number | null {
  if (!value) return null
  const port = Number(value)
  return isValidPortNumber(port) ? port : null
}

function parseVRChatOscAdvertisements(content: string): VRChatOscAdvertisementInfo {
  const oscQueryMatches = Array.from(content.matchAll(OSCQUERY_AD_REGEX))
  const oscMatches = Array.from(content.matchAll(OSC_AD_REGEX))
  const latestOscQuery = oscQueryMatches.at(-1)
  const latestOsc = oscMatches.at(-1)

  return {
    serviceName: latestOscQuery?.[1] ?? latestOsc?.[1] ?? null,
    oscQueryPort: parseValidPort(latestOscQuery?.[2]),
    oscPort: parseValidPort(latestOsc?.[2])
  }
}

interface VRChatLogFile {
  path: string
  name: string
  mtime: Date
  createdAt: Date
}

function getLoadedAvatarId(content: string): string | null {
  AVATAR_DATA_REGEX.lastIndex = 0
  let avatarId: string | null = null
  let match = AVATAR_DATA_REGEX.exec(content)

  while (match) {
    if (match[1] === 'Loading Avatar Data') {
      avatarId = match[2]
    } else if (match[2] !== avatarId) {
      avatarId = null
    }
    match = AVATAR_DATA_REGEX.exec(content)
  }

  return avatarId
}

async function readLog(filePath: string, max: number, fromStart = false): Promise<string> {
  const fileRead = await fsPromises.open(filePath, 'r')

  try {
    const stats = await fileRead.stat()
    const readLength = Math.min(stats.size, max)

    if (readLength <= 0) {
      return ''
    }

    const startPos = fromStart ? 0 : stats.size - readLength
    const buffer = Buffer.allocUnsafe(readLength)
    let offset = 0

    while (offset < readLength) {
      const pos = startPos + offset
      const { bytesRead } = await fileRead.read(buffer, offset, readLength - offset, pos)

      if (bytesRead === 0) break
      offset += bytesRead
    }

    return buffer.toString('utf-8', 0, offset)
  } finally {
    await fileRead.close()
  }
}

export async function getVRChatLogFiles(log: Logger): Promise<VRChatLogFile[]> {
  const logFiles: VRChatLogFile[] = []

  await scanLogFiles(log, logFiles)
  return logFiles.sort((a, b) => b.mtime.getTime() - a.mtime.getTime())
}

export function getNewestLog(log: Logger): Promise<VRChatLogFile | null> {
  return scanLogFiles(log)
}

async function scanLogFiles(
  log: Logger,
  logFiles?: VRChatLogFile[]
): Promise<VRChatLogFile | null> {
  try {
    const files = await fsPromises.readdir(vrcPath, { withFileTypes: true })
    let newestFile: VRChatLogFile | null = null
    let newestMtimeMs = -Infinity

    for (const f of files) {
      if (!f.isFile() || !f.name.startsWith(LOG_FILE_PREFIX) || !f.name.endsWith(LOG_FILE_SUFFIX)) {
        continue
      }

      const filePath = path.join(vrcPath, f.name)

      try {
        const stats = await fsPromises.stat(filePath)

        if (!stats.isFile()) continue

        const file = {
          path: filePath,
          name: f.name,
          mtime: stats.mtime,
          createdAt: stats.birthtime
        }

        if (logFiles) logFiles.push(file)
        else if (stats.mtimeMs > newestMtimeMs) {
          newestMtimeMs = stats.mtimeMs
          newestFile = file
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
        log.error('Error checking VRC log:', filePath, err)

        if (!logFiles) return null
      }
    }

    return newestFile
  } catch (e) {
    log.error('Error getting VRC log files:', e)
    return null
  }
}

export class VRChatLogMonitor {
  private currentNewestFile: VRChatLogFile | null = null
  private checkTimeout?: NodeJS.Timeout
  private generation = 0
  private readonly POLL_INTERVAL = 5000 // 5 seconds

  constructor(
    private log: Logger,
    private onNewLog?: (logFile: VRChatLogFile) => void
  ) {}

  start(): Promise<void> {
    clearTimeout(this.checkTimeout)
    this.currentNewestFile = null
    this.log.info('Starting VRChat log monitor...')

    const generation = ++this.generation
    const poll = (): Promise<void> =>
      this.checkForNewLog(generation).finally(() => {
        if (generation !== this.generation) return

        this.checkTimeout = setTimeout(() => {
          void poll().catch((err) => this.log.error('Log scan failed:', err))
        }, this.POLL_INTERVAL)
      })

    return poll()
  }

  private async checkForNewLog(generation: number): Promise<void> {
    const newestFile = await getNewestLog(this.log)
    if (!newestFile || this.generation !== generation) return

    if (
      newestFile.path !== this.currentNewestFile?.path ||
      newestFile.createdAt.getTime() !== this.currentNewestFile.createdAt.getTime()
    ) {
      this.currentNewestFile = newestFile
      this.onNewLog?.(newestFile)
      this.log.info('New VRChat log file found')
    }
  }

  stop(): void {
    this.generation++
    clearTimeout(this.checkTimeout)
    this.currentNewestFile = null
    this.log.info('VRChat log monitor stopped')
  }

  getCurrentLog(): VRChatLogFile | null {
    return this.currentNewestFile
  }

  private async readOscAdvertisements(logFile: VRChatLogFile): Promise<VRChatOscAdvertisementInfo> {
    const logTail = await readLog(logFile.path, MAX_LOG_READ, false)
    const tailAds = parseVRChatOscAdvertisements(logTail)

    if (tailAds.oscQueryPort !== null && tailAds.oscPort !== null) return tailAds

    const logStart = await readLog(logFile.path, MAX_LOG_READ, true)
    const startAds = parseVRChatOscAdvertisements(logStart)

    return {
      serviceName: tailAds.serviceName ?? startAds.serviceName,
      oscQueryPort: tailAds.oscQueryPort ?? startAds.oscQueryPort,
      oscPort: tailAds.oscPort ?? startAds.oscPort
    }
  }

  async getOscAdvertisementDiagnostics(
    fallbackToNewest = false
  ): Promise<VRChatOscDiagnostics | null> {
    const logFile = this.getCurrentLog() ?? (fallbackToNewest ? await getNewestLog(this.log) : null)
    if (!logFile) return null

    try {
      const ads = await this.readOscAdvertisements(logFile)

      if (!ads.oscQueryPort) {
        return {
          ...ads,
          hostInfoIp: null,
          hostInfoPort: null,
          hostInfoError: 'no OSCQuery port found in VRC log'
        }
      }

      try {
        const response = await fetch(`http://127.0.0.1:${ads.oscQueryPort}/?HOST_INFO`, {
          signal: AbortSignal.timeout(2000),
          redirect: 'error'
        })

        if (!response.ok) {
          return {
            ...ads,
            hostInfoIp: null,
            hostInfoPort: null,
            hostInfoError: `HTTP ${response.status}`
          }
        }

        const hostInfo = (await response.json()) as {
          OSC_IP?: unknown
          OSC_PORT?: unknown
        } | null

        return {
          ...ads,
          hostInfoIp: typeof hostInfo?.OSC_IP === 'string' ? hostInfo.OSC_IP : null,
          hostInfoPort:
            typeof hostInfo?.OSC_PORT === 'number' && isValidPortNumber(hostInfo.OSC_PORT)
              ? hostInfo.OSC_PORT
              : null,
          hostInfoError: null
        }
      } catch (error) {
        return {
          ...ads,
          hostInfoIp: null,
          hostInfoPort: null,
          hostInfoError: error instanceof Error ? error.message : String(error)
        }
      }
    } catch {
      return null
    }
  }

  async getAvatarIdFromOscQuery(): Promise<string | null> {
    const logFile = this.getCurrentLog()
    if (!logFile) {
      return null
    }

    try {
      const ads = await this.readOscAdvertisements(logFile)
      const port = ads.oscQueryPort
      if (!port) {
        return null
      }

      const response = await fetch(`http://127.0.0.1:${port}/avatar/change`, {
        signal: AbortSignal.timeout(2000),
        redirect: 'error'
      })
      if (!response.ok) {
        return null
      }

      const node = (await response.json()) as {
        FULL_PATH?: unknown
        TYPE?: unknown
        VALUE?: unknown
      } | null
      const avatarId = Array.isArray(node?.VALUE) ? node.VALUE[0] : null
      if (
        node?.FULL_PATH !== '/avatar/change' ||
        node.TYPE !== 's' ||
        typeof avatarId !== 'string' ||
        !/^avtr_[a-zA-Z0-9_-]+$/.test(avatarId)
      ) {
        return null
      }

      return avatarId
    } catch {
      return null
    }
  }
  async getAvatarIdFromLog(): Promise<string | null> {
    const logFile = this.getCurrentLog()

    if (!logFile) {
      return null
    }

    try {
      const logTail = await readLog(logFile.path, MAX_LOG_READ)
      return getLoadedAvatarId(logTail)
    } catch (error) {
      this.log.error('Error reading VRChat log file:', error)
    }

    return null
  }
}
