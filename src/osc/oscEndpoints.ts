import os, { NetworkInterfaceInfo } from 'os'
import { OSCAdvertisedIpMode } from '../types/osc'

// Some wack ass shit here
// Bind to 0.0.0.0 so packets will be picked up
export const OSC_UDP_BIND_HOST = '0.0.0.0'
export const OSC_HTTP_BIND_HOST = '0.0.0.0'
export const OSC_LOOPBACK_HOST = '127.0.0.1'

const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/
const PRIMARY_ADAPTER_REGEX = /^(ethernet|wi-fi|wlan)/i

export interface OSCRecoveryAdvertisementPlan {
  ipMode: OSCAdvertisedIpMode
  restrictedAddresses?: string[]
}

export interface AdvertisableInterfaces {
  physical: string[]
  virtual: string[]
}

export function normalizeIPv4Address(address: string | undefined | null): string | null {
  if (!address) return null

  const trimmed = address.trim()
  if (trimmed === '::1') return OSC_LOOPBACK_HOST

  const candidate = trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed
  if (!IPV4_REGEX.test(candidate)) return null

  const octets = candidate.split('.').map(Number)
  if (octets.some((octet) => octet < 0 || octet > 255)) return null
  if (candidate === '0.0.0.0') return null

  return candidate
}

export function resolveAdvertisedOscIp(localAddress?: string | null): string {
  return normalizeIPv4Address(localAddress) ?? OSC_LOOPBACK_HOST
}

export function getAdvertisableIPv4Interfaces(
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined> = os.networkInterfaces()
): AdvertisableInterfaces {
  const physical: string[] = []
  const virtual: string[] = []
  const seen = new Set<string>()

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue

    const isPrimary = PRIMARY_ADAPTER_REGEX.test(name)

    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue

      const ip = normalizeIPv4Address(entry.address)

      if (!ip || ip.startsWith('169.254.') || seen.has(ip)) continue

      seen.add(ip)
      if (isPrimary) physical.push(ip)
      else virtual.push(ip)
    }
  }

  return {
    physical,
    virtual
  }
}

export function selectRecoveryAdvertisement(
  recoveryIndex: number,
  interfaces: AdvertisableInterfaces = getAdvertisableIPv4Interfaces()
): OSCRecoveryAdvertisementPlan {
  const { physical, virtual } = interfaces

  if (physical.length >= 2) {
    if (recoveryIndex === 0) {
      return {
        ipMode: 'local',
        restrictedAddresses: [physical[0]]
      }
    }
    if (recoveryIndex === 1) {
      return {
        ipMode: 'local',
        restrictedAddresses: [physical[1]]
      }
    }
    const target = physical[recoveryIndex % physical.length]
    return {
      ipMode: recoveryIndex % 2 === 0 ? 'loopback' : 'local',
      restrictedAddresses: [target]
    }
  }

  if (physical.length === 1) {
    if (virtual.length > 0) {
      if (recoveryIndex === 0) {
        return {
          ipMode: 'local',
          restrictedAddresses: [physical[0]]
        }
      }
      if (recoveryIndex === 1) {
        return {
          ipMode: 'local',
          restrictedAddresses: [virtual[0]]
        }
      }
      return {
        ipMode: 'loopback',
        restrictedAddresses: [physical[0]]
      }
    }

    if (recoveryIndex === 0) {
      return {
        ipMode: 'loopback',
        restrictedAddresses: [physical[0]]
      }
    }
    if (recoveryIndex === 1) {
      return {
        ipMode: 'local',
        restrictedAddresses: [physical[0]]
      }
    }
    return {
      ipMode: 'loopback'
    }
  }

  if (virtual.length > 0) {
    const target = virtual[recoveryIndex % virtual.length]

    return {
      ipMode: recoveryIndex % 2 === 0 ? 'loopback' : 'local',
      restrictedAddresses: [target]
    }
  }

  return {
    ipMode: recoveryIndex % 2 === 0 ? 'loopback' : 'local'
  }
}
