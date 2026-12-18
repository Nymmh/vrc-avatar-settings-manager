import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Worker } from 'node:worker_threads'
import type { Logger } from 'electron-log'
import type { OSCQueryExtensions, OSCQueryHostInfo } from '../types/osc'
import { OSC_HTTP_BIND_HOST, OSC_LOOPBACK_HOST } from './oscEndpoints'
import createDiscoveryWorker from './oscDiscoveryWorker?nodeWorker'

const serviceName = 'Nymh-avatar-settings-manager'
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
  private loggedHostInfoRequest = false

  constructor(
    port: number,
    private readonly log: Logger
  ) {
    this.boundPort = port
    this.server = http.createServer((request, response) => this.handleRequest(request, response))
    this.server.on('error', (error) => {
      if (this.rejectBind) this.rejectBind(error)
      else this.log.error('OSCQuery HTTP error:', error)
    })
  }

  get port(): number {
    return this.boundPort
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
    const worker = createDiscoveryWorker({
      workerData: {
        name: serviceName,
        type: 'oscjson',
        port: this.port,
        protocol: 'tcp',
        hostname: `${serviceName}._oscjson._tcp`
      }
    })
    this.discovery = worker
    this.advertised = false
    let timer: NodeJS.Timeout | undefined

    try {
      await new Promise<void>((resolve, reject) => {
        const onReady = (): void => {
          if (this.stopped) return
          this.advertised = true
          resolve()
        }
        const fail = (error: unknown): void => {
          worker.off('message', onReady)
          reject(error)
        }

        worker.once('message', onReady)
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
      response.writeHead(400).end()
      return
    }

    let url: URL
    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    } catch {
      response.writeHead(400).end()
      return
    }

    const attribute = url.search.slice(1)
    if (attribute === 'HOST_INFO') {
      this.logFirstHostInfoRequest(request)
      this.respond(response, this.buildHostInfo())
      return
    }

    if (attribute && !attributes.has(attribute)) {
      response.writeHead(400).end()
      return
    }

    const node = nodes.get('/' + url.pathname.split('/').filter(Boolean).join('/'))

    if (!node) {
      response.writeHead(404).end()
      return
    }

    if (attribute === 'VALUE') {
      response.writeHead(204).end()
      return
    }

    this.respond(response, attribute ? { [attribute]: node[attribute] } : node)
  }

  private logFirstHostInfoRequest(request: IncomingMessage): void {
    if (this.loggedHostInfoRequest) return

    this.loggedHostInfoRequest = true
    const remoteAddress = request.socket.remoteAddress ?? 'unknown'
    this.log.info(
      `OSCQuery HOST_INFO requested from ${remoteAddress} (advertising ${OSC_LOOPBACK_HOST}:${this.port})`
    )
  }

  private buildHostInfo(): OSCQueryHostInfo {
    return {
      EXTENSIONS: extensions,
      OSC_IP: OSC_LOOPBACK_HOST,
      OSC_PORT: this.port,
      OSC_TRANSPORT: 'UDP'
    }
  }

  private respond(response: ServerResponse, value: unknown): void {
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(value))
  }
}
