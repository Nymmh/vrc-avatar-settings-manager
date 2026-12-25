import { EventEmitter } from 'events'
import { Client } from 'node-osc'
import { Logger } from 'electron-log'
import { DEFAULT_OSC_SEND_PORT } from '../helpers/oscPorts'

export function oscClient(log: Logger, port: number = DEFAULT_OSC_SEND_PORT): Client {
  log.info('Creating OSC Client...')

  const OSC_CLIENT = new Client('127.0.0.1', port)
  ;(OSC_CLIENT as unknown as EventEmitter).on('error', (error: Error) => {
    log.error(`OSC client error on port ${port}:`, error)
  })

  log.info('Client listening on port:', port)
  return OSC_CLIENT
}
