import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Worker } from 'node:worker_threads'
import type { Logger } from 'electron-log'
import type { OSCAdvertisedIpMode, OSCQueryExtensions, OSCQueryHostInfo } from '../types/osc'
import createDiscoveryWorker from './oscDiscoveryWorker?nodeWorker'
import {
  normalizeIPv4Address,
  OSC_HTTP_BIND_HOST,
  OSC_LOOPBACK_HOST,
  resolveAdvertisedOscIp
} from './oscEndpoints'

export interface OSCQueryServiceOptions {
  oscPort?: number
  ipMode?: OSCAdvertisedIpMode
  restrictedAddresses?: string[]
}

const serviceNamePrefix = 'Nymh-avatar-settings-manager'
const maxLoggedRequests = 16
const maxLoggedErrorResponses = 8
const discoveryTimeoutMs = 15_000
const goodbyeTimeoutMs = 3_000
const discoveryRetryMs = 5_000
const extensions: OSCQueryExtensions = {
  ACCESS: true,
  VALUE: true,
  RANGE: true,
  DESCRIPTION: true,
  TAGS: true,
  CRITICAL: true,
  CLIPMODE: true
}
const change = { FULL_PATH: '/avatar/change', ACCESS: 2, TYPE: 's' }
const avatar = { FULL_PATH: '/avatar', ACCESS: 0, CONTENTS: { change } }
const root = { FULL_PATH: '/', DESCRIPTION: 'root node', ACCESS: 0, CONTENTS: { avatar } }
const nodes = new Map<string, Record<string, unknown>>([
  [root.FULL_PATH, root],
  [avatar.FULL_PATH, avatar],
  [change.FULL_PATH, change]
])
const attributes = new Set([
  'FULL_PATH',
  'CONTENTS',
  'TYPE',
  'ACCESS',
  'RANGE',
  'DESCRIPTION',
  'TAGS',
  'CRITICAL',
  'CLIPMODE',
  'VALUE'
])

export class OSCQueryService {
  private readonly server: http.Server
  private discovery?: Worker
  private advertised = false
  private discoveryRetry?: NodeJS.Timeout
  private starting?: Promise<void>
  private stopping?: Promise<void>
  private stopped = false
  private rejectBind?: (error: Error) => void
  private boundPort: number
  private readonly targetOscPort?: number
  private readonly advertisedIpMode: OSCAdvertisedIpMode
  private readonly restrictedIps?: string[]
  private readonly loggedRequests = new Set<string>()
  private readonly loggedErrorResponses = new Set<string>()

  constructor(
    httpPort: number,
    private readonly log: Logger,
    options: OSCQueryServiceOptions = {}
  ) {
    this.boundPort = httpPort
    this.targetOscPort = options.oscPort
    this.advertisedIpMode = options.ipMode ?? 'local'

    const sanitized: string[] = []
    if (options.restrictedAddresses) {
      for (const address of options.restrictedAddresses) {
        const ip = normalizeIPv4Address(address)
        if (ip && !sanitized.includes(ip)) sanitized.push(ip)
      }
    }

    this.restrictedIps = sanitized.length > 0 ? sanitized : undefined
    this.server = http.createServer((request, response) => this.handleRequest(request, response))
    this.server.on('error', (error) => {
      if (this.rejectBind) this.rejectBind(error)
      else this.log.error('OSCQuery HTTP error:', error)
    })
  }

  get port(): number {
    return this.boundPort
  }

  get oscPort(): number {
    return this.targetOscPort ?? this.boundPort
  }

  get serviceName(): string {
    return `${serviceNamePrefix}-${this.boundPort}`
  }

  get ipMode(): OSCAdvertisedIpMode {
    return this.advertisedIpMode
  }

  get restrictedAddresses(): string[] | undefined {
    return this.restrictedIps
  }

  start(): Promise<void> {
    this.starting ??= this.listenAndAdvertise()
    return this.starting
  }

  private async listenAndAdvertise(): Promise<void> {
    if (this.stopped) throw new Error('OSCQuery service stopped')
    try {
      await new Promise<void>((resolve, reject) => {
        this.rejectBind = reject
        this.server.once('listening', () => {
          if (this.stopped) {
            this.server.close()
            reject(new Error('OSCQuery startup cancelled'))
            return
          }

          this.boundPort = (this.server.address() as AddressInfo).port
          resolve()
        })
        this.server.listen(this.boundPort, OSC_HTTP_BIND_HOST)
      })
    } finally {
      this.rejectBind = undefined
    }

    if (this.stopped) throw new Error('OSCQuery startup cancelled')
    await this.advertise()
  }

  private async advertise(): Promise<void> {
    const workerData: Record<string, unknown> = {
      name: this.serviceName,
      type: 'oscjson',
      port: this.port,
      protocol: 'tcp'
    }

    if (this.restrictedIps && this.restrictedIps.length > 0) {
      workerData.restrictedAddresses = this.restrictedIps
    }

    const worker = createDiscoveryWorker({ workerData })
    this.discovery = worker
    this.advertised = false
    let timer: NodeJS.Timeout | undefined

    try {
      await new Promise<void>((resolve, reject) => {
        const onMessage = (message: unknown): void => {
          if (message === 'ready') {
            if (this.stopped || this.advertised) return
            this.advertised = true
            resolve()
            return
          }

          if (message && typeof message === 'object' && 'type' in message) {
            const event = message as { type?: unknown; name?: unknown; hostname?: unknown }

            if (event.type === 'name-change' && typeof event.name === 'string') {
              this.log.warn(`OSCQuery mDNS name changed to ${event.name}`)
            } else if (event.type === 'hostname-change' && typeof event.hostname === 'string') {
              this.log.warn(`OSCQuery mDNS hostname changed to ${event.hostname}`)
            }
          }
        }
        const fail = (error: unknown): void => {
          if (!this.advertised) {
            worker.off('message', onMessage)
            reject(error)
          }
        }

        worker.on('message', onMessage)
        timer = setTimeout(
          () => fail(new Error('OSCQuery discovery timed out')),
          discoveryTimeoutMs
        )

        worker.on('error', (error) => {
          if (this.advertised) this.log.error('OSCQuery discovery error:', error)
          fail(error)
        })

        worker.once('exit', (code) => {
          this.discovery = undefined

          const error = new Error(
            this.stopped
              ? 'OSCQuery startup cancelled'
              : `OSCQuery discovery exited with code ${code}`
          )

          if (this.advertised && !this.stopped) {
            this.log.error(error.message)
            this.scheduleDiscoveryRetry()
          }
          fail(error)
        })
      })
    } finally {
      clearTimeout(timer)
    }
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping
    this.stopped = true
    clearTimeout(this.discoveryRetry)
    this.rejectBind?.(new Error('OSCQuery startup cancelled'))
    this.stopping = Promise.all([
      new Promise<void>((resolve, reject) => {
        this.server.close((error?: NodeJS.ErrnoException) => {
          if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error)
          else resolve()
        })
        this.server.closeAllConnections()
      }),
      this.stopDiscovery()
    ]).then(() => {})

    return this.stopping
  }

  private scheduleDiscoveryRetry(): void {
    if (this.stopped || this.discoveryRetry) return

    this.discoveryRetry = setTimeout(async () => {
      this.discoveryRetry = undefined
      try {
        await this.advertise()
      } catch (error) {
        if (this.stopped) return

        this.log.error('OSCQuery discovery retry failed:', error)
        await this.stopDiscovery()
        this.scheduleDiscoveryRetry()
      }
    }, discoveryRetryMs)
  }

  private async stopDiscovery(): Promise<void> {
    const worker = this.discovery
    if (!worker) return
    if (!this.advertised) {
      await worker.terminate()
      return
    }

    const exit = new Promise<void>((resolve) => worker.once('exit', () => resolve()))
    const timer = setTimeout(() => {
      this.log.warn('OSCQuery goodbye timed out. Stopping discovery worker.')

      void worker.terminate()
    }, goodbyeTimeoutMs)
    try {
      worker.postMessage('stop')
      await exit
    } finally {
      clearTimeout(timer)
    }
  }

  private handleRequest(request: IncomingMessage, response: ServerResponse): void {
    if (request.method !== 'GET') {
      this.logErrorResponse(request, 400, request.url ?? '/')
      response.writeHead(400).end()
      return
    }

    let url: URL
    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    } catch {
      this.logErrorResponse(request, 400, request.url ?? '/')
      response.writeHead(400).end()
      return
    }

    const attribute = url.search.slice(1)
    if (attribute === 'HOST_INFO') {
      const oscIp =
        this.advertisedIpMode === 'loopback'
          ? OSC_LOOPBACK_HOST
          : resolveAdvertisedOscIp(request.socket.localAddress)
      this.logRequest(request, 'HOST_INFO', oscIp)
      this.respond(response, this.buildHostInfo(oscIp))
      return
    }

    if (attribute && !attributes.has(attribute)) {
      this.logErrorResponse(request, 400, `${url.pathname}?${attribute}`)
      response.writeHead(400).end()
      return
    }

    const nodePath = '/' + url.pathname.split('/').filter(Boolean).join('/')
    const node = nodes.get(nodePath)

    if (!node) {
      this.logErrorResponse(request, 404, nodePath)
      response.writeHead(404).end()
      return
    }

    this.logRequest(request, attribute ? `${nodePath}?${attribute}` : nodePath)

    if (attribute === 'VALUE') {
      response.writeHead(204).end()
      return
    }

    this.respond(response, attribute ? { [attribute]: node[attribute] } : node)
  }

  private logRequest(request: IncomingMessage, target: string, advertisedIp?: string): void {
    const remoteAddress = request.socket.remoteAddress ?? 'unknown'
    const localAddress = request.socket.localAddress ?? 'unknown'
    const key = `${target}|${remoteAddress}|${localAddress}`

    if (this.loggedRequests.has(key) || this.loggedRequests.size >= maxLoggedRequests) return

    this.loggedRequests.add(key)
    const advertisedSuffix = advertisedIp
      ? ` (advertising ${advertisedIp}:${this.oscPort}, ${this.advertisedIpMode})`
      : ''

    this.log.info(
      `OSCQuery ${target} requested from ${remoteAddress} on ${localAddress}${advertisedSuffix}`
    )
  }

  private logErrorResponse(request: IncomingMessage, status: number, target: string): void {
    const remoteAddress = request.socket.remoteAddress ?? 'unknown'
    const localAddress = request.socket.localAddress ?? 'unknown'
    const method = request.method ?? 'UNKNOWN'
    const key = `${status}|${method}|${target}|${remoteAddress}`

    if (
      this.loggedErrorResponses.has(key) ||
      this.loggedErrorResponses.size >= maxLoggedErrorResponses
    )
      return

    this.loggedErrorResponses.add(key)
    this.log.warn(
      `OSCQuery ${status} for ${method} ${target} from ${remoteAddress} on ${localAddress}`
    )
  }

  private buildHostInfo(oscIp: string): OSCQueryHostInfo {
    return {
      NAME: this.serviceName,
      EXTENSIONS: extensions,
      OSC_IP: oscIp,
      OSC_PORT: this.oscPort,
      OSC_TRANSPORT: 'UDP'
    }
  }

  private respond(response: ServerResponse, value: unknown): void {
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(value))
  }
}
