import type { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import type { Logger } from 'electron-log'
import type { Client, Server } from 'node-osc'
import type { OSCQueryService } from './OSCQueryService'
import type {
  OSCConnection,
  OSCInboundDiagnostics,
  OSCListenerControls,
  OSCReceiver,
  OSCStartupStatus
} from '../types/osc'
import type { OSCPortSettings } from '../types/oscPorts'
import { DEFAULT_OSC_SEND_PORT, isValidPortNumber } from '../helpers/oscPorts'
import { oscQuery } from './oscQuery'
import { oscServer } from './oscServer'
import { oscClient } from './oscClient'
import {
  normalizeIPv4Address,
  OSC_HTTP_BIND_HOST,
  OSC_UDP_BIND_HOST,
  selectRecoveryAdvertisement
} from './oscEndpoints'
import { randomNumber } from '../helpers/randomNumber'

const MAX_TRACKED_SENDERS = 8
const MAX_RECOVERY_PORT_ATTEMPTS = 5

function isPortBindConflict(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'EACCES' || code === 'EADDRINUSE'
}

function createInboundTracker(): {
  rawDatagrams: number
  oscMessages: number
  oscBundles: number
  recordSender: (address?: string) => void
  snapshot: () => OSCInboundDiagnostics
} {
  const senders = new Set<string>()
  const tracker = {
    rawDatagrams: 0,
    oscMessages: 0,
    oscBundles: 0,
    recordSender(address?: string) {
      if (!address || senders.size >= MAX_TRACKED_SENDERS) return
      senders.add(normalizeIPv4Address(address) ?? address)
    },
    snapshot(): OSCInboundDiagnostics {
      return {
        rawDatagrams: tracker.rawDatagrams,
        oscMessages: tracker.oscMessages,
        oscBundles: tracker.oscBundles,
        senders: Array.from(senders)
      }
    }
  }

  return tracker
}

function attachServerListeners(
  server: Server,
  receiver: OSCReceiver,
  tracker: ReturnType<typeof createInboundTracker>
): () => void {
  const onMessage = (data: unknown[], rinfo?: { address?: string }): void => {
    tracker.oscMessages++
    tracker.recordSender(rinfo?.address)
    receiver.handleMessage(data)
  }

  const onBundle = (_bundle: unknown, rinfo?: { address?: string }): void => {
    tracker.oscBundles++
    tracker.recordSender(rinfo?.address)
  }

  const onRawDatagram = (_msg: Buffer, rinfo?: { address?: string }): void => {
    tracker.rawDatagrams++
    tracker.recordSender(rinfo?.address)
  }

  server.on('message', onMessage)
  const emitter = server as unknown as EventEmitter
  emitter.on('bundle', onBundle)

  const rawSock = (server as unknown as { _sock?: EventEmitter })._sock
  rawSock?.on?.('message', onRawDatagram)

  return () => {
    server.off('message', onMessage)
    emitter.off('bundle', onBundle)
    rawSock?.off?.('message', onRawDatagram)
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(resolve)
  })
}

export async function startOSC(
  log: Logger,
  report: (status: OSCStartupStatus) => void,
  signal: AbortSignal,
  createReceiver: (client: Client, controls: OSCListenerControls) => OSCReceiver,
  portSettings?: OSCPortSettings
): Promise<OSCConnection | null> {
  const sendPort = portSettings?.sendPort ?? DEFAULT_OSC_SEND_PORT
  const configuredReceivePort = portSettings?.receivePort ?? null

  let attempt = 0
  let previousPort: number | undefined

  while (!signal.aborted) {
    attempt++
    let query: OSCQueryService | undefined
    let server: Server | undefined
    let client: Client | undefined
    let receiver: OSCReceiver | undefined
    let detachServer: (() => void) | undefined
    let tracker = createInboundTracker()
    let recovering: Promise<boolean> | null = null
    let isStopped = false
    let stopping: Promise<void> | undefined
    let httpBindPort: number | undefined

    const cleanup = async (): Promise<void> => {
      isStopped = true
      if (recovering) {
        await recovering.catch(() => {})
      }

      detachServer?.()
      detachServer = undefined

      const currentServer = server
      server = undefined

      const results = await Promise.allSettled([
        Promise.resolve().then(() => receiver?.stop()),
        Promise.resolve().then(() => client?.close()),
        currentServer ? closeServer(currentServer) : Promise.resolve(),
        Promise.resolve().then(() => query?.stop())
      ])

      for (const result of results) {
        if (result.status === 'rejected') {
          log.error('OSC cleanup failed:', result.reason)
        }
      }
    }

    const stop = (): Promise<void> => {
      stopping ??= cleanup()
      return stopping
    }

    const recoverListener = (
      recoveryIndex: number,
      shouldCancel?: () => boolean
    ): Promise<boolean> => {
      if (recovering) return recovering

      recovering = (async () => {
        if (isStopped || signal.aborted || !receiver || shouldCancel?.()) return false

        const plan = selectRecoveryAdvertisement(recoveryIndex)
        const interfacesLabel = plan.restrictedAddresses?.join(', ') ?? 'all interfaces'

        if (configuredReceivePort !== null) {
          let nextQuery: OSCQueryService | undefined
          try {
            log.info(
              `Re-advertising OSCQuery for fixed port ${configuredReceivePort} (${plan.ipMode}, ${interfacesLabel})`
            )

            const started = await oscQuery(log, signal, configuredReceivePort, {
              httpPort: 0,
              ipMode: plan.ipMode,
              restrictedAddresses: plan.restrictedAddresses
            })

            nextQuery = started.service
            signal.throwIfAborted()
            if (isStopped) throw new Error('OSC recovery cancelled')

            const oldQuery = query
            query = nextQuery
            await Promise.resolve()
              .then(() => oldQuery?.stop())
              .catch(() => {})

            log.info(`OSCQuery re-advertised for fixed port ${configuredReceivePort}`)
            return true
          } catch (error) {
            await Promise.resolve()
              .then(() => nextQuery?.stop())
              .catch(() => {})

            if (!signal.aborted && !isStopped) {
              log.error(`Failed to re-advertise OSCQuery for port ${configuredReceivePort}:`, error)
            }
            return false
          }
        }

        const triedPorts = new Set<number>()
        if (previousPort !== undefined) triedPorts.add(previousPort)

        for (let bindAttempt = 1; bindAttempt <= MAX_RECOVERY_PORT_ATTEMPTS; bindAttempt++) {
          let nextPort = randomNumber()
          while (triedPorts.has(nextPort)) nextPort = randomNumber()
          triedPorts.add(nextPort)

          let nextServer: Server | undefined
          let nextQuery: OSCQueryService | undefined
          let nextDetach: (() => void) | undefined
          const nextTracker = createInboundTracker()

          try {
            log.info(
              `Retrying OSC listener on port ${nextPort} (${plan.ipMode}, ${interfacesLabel})`
            )

            nextServer = await oscServer(log, nextPort, signal)
            signal.throwIfAborted()
            if (isStopped || shouldCancel?.()) throw new Error('OSC recovery cancelled')

            nextDetach = attachServerListeners(nextServer, receiver, nextTracker)

            const started = await oscQuery(log, signal, nextPort, {
              httpPort: nextPort,
              ipMode: plan.ipMode,
              restrictedAddresses: plan.restrictedAddresses
            })

            nextQuery = started.service
            signal.throwIfAborted()

            const connectedOnOldServer =
              Boolean(shouldCancel?.()) &&
              nextTracker.rawDatagrams === 0 &&
              nextTracker.oscMessages === 0
            if (isStopped || connectedOnOldServer) throw new Error('OSC recovery cancelled')

            const oldServer = server
            const oldQuery = query
            const oldDetach = detachServer

            server = nextServer
            query = nextQuery
            detachServer = nextDetach
            tracker = nextTracker
            previousPort = nextPort

            oldDetach?.()
            await Promise.allSettled([
              Promise.resolve().then(() => oldQuery?.stop()),
              oldServer ? closeServer(oldServer) : Promise.resolve()
            ])

            log.info(`OSC listener moved to port ${nextPort} (${plan.ipMode}, ${interfacesLabel})`)
            return true
          } catch (error) {
            nextDetach?.()
            await Promise.allSettled([
              Promise.resolve().then(() => nextQuery?.stop()),
              nextServer ? closeServer(nextServer) : Promise.resolve()
            ])

            const connectedOnOldServer =
              Boolean(shouldCancel?.()) &&
              nextTracker.rawDatagrams === 0 &&
              nextTracker.oscMessages === 0
            if (signal.aborted || isStopped || connectedOnOldServer) {
              return false
            }

            if (isPortBindConflict(error) && bindAttempt < MAX_RECOVERY_PORT_ATTEMPTS) {
              log.warn(
                `Recovery port ${nextPort} unavailable (${(error as NodeJS.ErrnoException).code}), trying another port`
              )

              continue
            }

            log.error(`OSC listener recovery failed on port ${nextPort}:`, error)
            return false
          }
        }

        return false
      })().finally(() => {
        recovering = null
      })

      return recovering
    }

    const controls: OSCListenerControls = {
      recover: recoverListener,
      getDiagnostics: () => tracker.snapshot(),
      getReceivePort: () => (isStopped ? null : (server?.port ?? null))
    }

    try {
      report({ state: 'starting', attempt, message: 'Starting OSC listener...' })

      let port = configuredReceivePort ?? randomNumber()

      if (configuredReceivePort === null) {
        while (port === previousPort) port = randomNumber()
      }

      if (configuredReceivePort === null && attempt === 1 && process.argv[2]?.startsWith('port=')) {
        const cliPort = Number(process.argv[2].slice(5))

        if (isValidPortNumber(cliPort)) {
          port = cliPort
          log.info(`Using custom port from command line argument: ${port}`)
        }
      }

      previousPort = port
      log.info(`Setting up OSC on port ${port} (attempt ${attempt}, send ${sendPort})`)
      server = await oscServer(log, port, signal)
      signal.throwIfAborted()
      client = oscClient(log, sendPort)
      receiver = createReceiver(client, controls)
      detachServer = attachServerListeners(server, receiver, tracker)

      httpBindPort = port
      try {
        const started = await oscQuery(log, signal, port, { httpPort: port, ipMode: 'local' })
        query = started.service
      } catch (error) {
        if (configuredReceivePort !== null && isPortBindConflict(error) && !signal.aborted) {
          log.warn(
            `OSCQuery HTTP port ${port} busy (${(error as NodeJS.ErrnoException).code}), falling back to random HTTP port`
          )

          httpBindPort = 0
          const started = await oscQuery(log, signal, port, { httpPort: 0, ipMode: 'local' })
          query = started.service
        } else {
          throw error
        }
      }
      signal.throwIfAborted()

      await receiver.start()
      signal.throwIfAborted()

      log.info(`OSC setup complete (attempt ${attempt})`)

      const initialQuery = query
      const initialServer = server

      return {
        get query() {
          return query ?? initialQuery
        },
        get server() {
          return server ?? initialServer
        },
        get activeReceivePort() {
          return (server ?? initialServer).port
        },
        client,
        stop
      }
    } catch (error) {
      const hadServer = Boolean(server)
      await stop()

      if (signal.aborted) return null

      let operation = 'OSC startup'
      if (error instanceof Error && 'syscall' in error) {
        if (!hadServer && error.syscall === 'bind')
          operation = `OSC UDP bind on ${OSC_UDP_BIND_HOST}:${previousPort}`

        if (hadServer && error.syscall === 'listen')
          operation = `OSCQuery TCP bind on ${OSC_HTTP_BIND_HOST}:${httpBindPort ?? previousPort}`
      }

      log.error(`${operation} failed (attempt ${attempt}):`, error)
      const message =
        configuredReceivePort !== null
          ? `Could not start OSC on port ${configuredReceivePort}.\nRetrying in 5 seconds (attempt ${attempt}).`
          : `Could not start OSC.\nRetrying on a different port in 5 seconds (attempt ${attempt}).`
      log.info(message.replace('\n', ' '))

      report({ state: 'retrying', attempt, message })

      try {
        await delay(5000, undefined, { signal })
      } catch (waitError) {
        if (signal.aborted) return null
        throw waitError
      }
    }
  }

  return null
}
