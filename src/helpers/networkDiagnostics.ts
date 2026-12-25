import os from 'os'
import { Logger } from 'electron-log'
import { getAdvertisableIPv4Interfaces } from '../osc/oscEndpoints'

export function logLocalNetworkSummary(log: Logger): void {
  const interfaces = os.networkInterfaces()
  const { physical, virtual } = getAdvertisableIPv4Interfaces(interfaces)
  const ipv4Entries: string[] = []

  for (const [name, addresses] of Object.entries(interfaces)) {
    if (!addresses) continue

    for (const info of addresses) {
      if (info.family === 'IPv4' && !info.internal) {
        ipv4Entries.push(`${name}: ${info.address}`)
      }
    }
  }

  const list = ipv4Entries.length > 0 ? ipv4Entries.join(', ') : 'none'
  const physicalList = physical.length > 0 ? physical.join(', ') : 'none'
  const virtualList = virtual.length > 0 ? virtual.join(', ') : 'none'

  log.info(`Local IPv4 adapters: ${list} (physical: ${physicalList}, virtual: ${virtualList})`)
}
