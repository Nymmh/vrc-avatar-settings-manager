import { once } from 'node:events'
import { parentPort, workerData } from 'node:worker_threads'
import { getResponder, type ServiceOptions } from '@homebridge/ciao'

async function advertise(): Promise<void> {
  if (!parentPort) throw new Error('OSCQuery discovery requires a worker')

  const stop = once(parentPort, 'message')
  const responder = getResponder()
  const service = responder.createService(workerData as ServiceOptions)

  await service.advertise()

  parentPort.postMessage('ready')

  await stop

  try {
    await service.destroy()
  } finally {
    await responder.shutdown()
    parentPort.close()
  }
}

void advertise()
