import dgram from 'dgram'
import { Logger } from 'electron-log'
import { VRChatOscDiagnostics } from '../file/getVRChatLog'
import { OSCPortSettings, OSCPortTestResult } from '../types/oscPorts'
import { OSC_UDP_BIND_HOST } from './oscEndpoints'

const PROBE_TIMEOUT_MS = 2500

export interface TestOSCConnectionOptions {
  settings: OSCPortSettings
  activeReceivePort: number | null
  isOSCConnected: boolean
  isVRChatRunning: () => Promise<boolean>
  getVRChatDiagnostics: () => Promise<VRChatOscDiagnostics | null>
  log: Logger
}

function isOscPacket(buf: Buffer): boolean {
  return buf.length > 0 && (buf[0] === 0x2f || buf.subarray(0, 7).toString('ascii') === '#bundle')
}

async function openUdpSocket(port: number): Promise<{ socket?: dgram.Socket; code?: string }> {
  const socket = dgram.createSocket('udp4')
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(port, OSC_UDP_BIND_HOST, () => {
        socket.off('error', reject)
        resolve()
      })
    })

    return {
      socket
    }
  } catch (error) {
    try {
      socket.close()
    } catch {
      return {
        code: (error as NodeJS.ErrnoException | null)?.code ?? 'BIND_FAILED'
      }
    }
    return {
      code: (error as NodeJS.ErrnoException | null)?.code ?? 'BIND_FAILED'
    }
  }
}

function closeUdpSocket(socket: dgram.Socket): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      socket.close(() => resolve())
    } catch {
      resolve()
    }
  })
}

export async function canBindUdpPort(port: number): Promise<{ ok: boolean; code?: string }> {
  const { socket, code } = await openUdpSocket(port)

  if (!socket)
    return {
      ok: false,
      code
    }

  await closeUdpSocket(socket)
  return {
    ok: true
  }
}

async function waitForOscPacket(
  port: number
): Promise<{ ok: boolean; bindError?: string; received: boolean }> {
  const { socket, code } = await openUdpSocket(port)
  if (!socket) return { ok: false, bindError: code, received: false }

  try {
    const received = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        socket.off('message', onMessage)
        resolve(false)
      }, PROBE_TIMEOUT_MS)

      const onMessage = (msg: Buffer): void => {
        if (!isOscPacket(msg)) return
        clearTimeout(timer)
        socket.off('message', onMessage)
        resolve(true)
      }
      socket.on('message', onMessage)
    })

    return {
      ok: true,
      received
    }
  } finally {
    await closeUdpSocket(socket)
  }
}

function checkSendPort(
  receivePort: number | null,
  sendPort: number,
  vrcOscPort: number | null,
  log: Logger
): OSCPortTestResult {
  if (vrcOscPort !== null && vrcOscPort !== sendPort) {
    log.warn(`OSC test failed: VRC listening on ${vrcOscPort} instead of ${sendPort}`)

    return {
      success: false,
      message: `Receiving OSC on port ${receivePort}, but VRChat is listening on port ${vrcOscPort} instead of ${sendPort}.`
    }
  }

  if (vrcOscPort === null) {
    log.info(`OSC test passed on port ${receivePort} (send port ${sendPort} unverified)`)

    return {
      success: true,
      message: `Receiving OSC on port ${receivePort}. Send port ${sendPort} could not be verified from VRChat OSCQuery.`
    }
  }

  log.info(`OSC test passed: receive ${receivePort}, send ${sendPort}`)

  return {
    success: true,
    message: `Connected. Receiving OSC on port ${receivePort} and sending to VRChat on port ${sendPort}.`
  }
}

export async function testOSCConnection(
  options: TestOSCConnectionOptions
): Promise<OSCPortTestResult> {
  const { sendPort, receivePort } = options.settings
  const vrcRunning = await options.isVRChatRunning().catch(() => false)
  const vrcDiag = vrcRunning ? await options.getVRChatDiagnostics().catch(() => null) : null
  const vrcOscPort = vrcDiag?.hostInfoPort ?? vrcDiag?.oscPort ?? null
  const sendMismatch = vrcOscPort !== null && vrcOscPort !== sendPort

  options.log.info(
    `Testing OSC connection (send ${sendPort}, receive ${receivePort ?? 'auto'}, VRC running: ${vrcRunning})`
  )

  if (receivePort !== null && receivePort !== options.activeReceivePort) {
    if (!vrcRunning) {
      const bind = await canBindUdpPort(receivePort)

      if (!bind.ok) {
        options.log.warn(`OSC test failed: port ${receivePort} bind error ${bind.code}`)
        return {
          success: false,
          message: `Receive port ${receivePort} is already in use or blocked (${bind.code}).`
        }
      }

      return {
        success: false,
        message: `Receive port ${receivePort} is available, but VRChat is not running.`
      }
    }

    const probe = await waitForOscPacket(receivePort)
    if (!probe.ok) {
      options.log.warn(`OSC test failed: port ${receivePort} bind error ${probe.bindError}`)

      return {
        success: false,
        message: `Receive port ${receivePort} is already in use or blocked (${probe.bindError}).`
      }
    }

    if (probe.received) {
      return checkSendPort(receivePort, sendPort, vrcOscPort, options.log)
    }

    options.log.warn(`OSC test failed: no packets arrived on port ${receivePort}`)
    return {
      success: false,
      message: sendMismatch
        ? `Port ${receivePort} is free, but no OSC packets arrived and VRChat is listening on port ${vrcOscPort} instead of ${sendPort}.`
        : `Port ${receivePort} is free, but no OSC packets arrived from VRChat. Make sure VRChat uses --osc=${sendPort}:127.0.0.1:${receivePort} and OSC is enabled.`
    }
  }

  if (!vrcRunning) {
    return {
      success: false,
      message: 'VRChat is not running. Start VRChat with OSC enabled to test the connection.'
    }
  }

  if (vrcDiag?.hostInfoError) {
    options.log.warn('OSC test failed: VRC OSC disabled or unreachable')
    return {
      success: false,
      message:
        'VRChat is running, but OSC looks disabled or unreachable. Enable OSC in VRChat under Options > OSC.'
    }
  }

  if (options.isOSCConnected) {
    return checkSendPort(options.activeReceivePort, sendPort, vrcOscPort, options.log)
  }

  if (!vrcDiag?.oscQueryPort) {
    options.log.warn('OSC test failed: VRC OSC disabled or unreachable')
    return {
      success: false,
      message:
        'VRChat is running, but OSC looks disabled or unreachable. Enable OSC in VRChat under Options > OSC.'
    }
  }

  if (sendMismatch) {
    options.log.warn(`OSC test failed: VRC listening on ${vrcOscPort} instead of ${sendPort}`)
    return {
      success: false,
      message: `VRChat is listening for OSC on port ${vrcOscPort} instead of ${sendPort}, and ASM is not receiving OSC packets yet.`
    }
  }

  options.log.warn(`OSC test failed: no packets on port ${options.activeReceivePort ?? 'pending'}`)
  return {
    success: false,
    message: `VRChat OSCQuery is active (VRChat OSC port ${vrcOscPort ?? 'unknown'}), but ASM is not receiving OSC packets on port ${options.activeReceivePort ?? 'pending'} yet.`
  }
}
