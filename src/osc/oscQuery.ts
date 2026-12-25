import { OSCQueryService, type OSCQueryServiceOptions } from './OSCQueryService'
import { Logger } from 'electron-log'
import { randomNumber } from '../helpers/randomNumber'

export interface OSCQueryOptions extends OSCQueryServiceOptions {
  httpPort?: number
}

export async function oscQuery(
  log: Logger,
  signal?: AbortSignal,
  oscPort: number = randomNumber(),
  options: OSCQueryOptions = {}
): Promise<{ port: number; service: OSCQueryService }> {
  signal?.throwIfAborted()
  const httpPort = options.httpPort ?? oscPort
  const ipMode = options.ipMode ?? 'local'
  const interfaces =
    options.restrictedAddresses && options.restrictedAddresses.length > 0
      ? options.restrictedAddresses.join(', ')
      : 'all interfaces'

  log.info(`Starting Query on port ${httpPort} (OSC ${oscPort}, ${ipMode}, ${interfaces})`)

  const service = new OSCQueryService(httpPort, log, {
    oscPort,
    ipMode,
    restrictedAddresses: options.restrictedAddresses
  })

  let onAbort: (() => void) | undefined
  try {
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal?.reason)
      signal?.addEventListener('abort', onAbort, { once: true })
    })

    await Promise.race([service.start(), cancelled])
    signal?.throwIfAborted()

    const activeInterfaces = service.restrictedAddresses?.join(', ') ?? 'all interfaces'
    log.info(
      `Query is listening on port ${service.port} (OSC ${service.oscPort}, ${service.ipMode}, ${activeInterfaces})`
    )
    return {
      port: service.port,
      service
    }
  } catch (error) {
    await service.stop().catch((cleanupError) => log.error('Failed to stop Query:', cleanupError))
    throw error
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}
