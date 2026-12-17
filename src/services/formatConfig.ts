import Database from 'better-sqlite3'
import { Logger } from 'electron-log'
import { getSaveFaceTrackingSetting } from '../database/getSaveFaceTrackingSetting'
import { FT_EXCLUDED, FT_REGEX, isExcluded } from '../helpers/excludedParameters'
import { isWritableInput, resolveParameters, type OscConfig } from './resolveParameters'

export interface DesktopParameter extends valuedParamsInterface {
  name: string
}

function isFaceTrackingParameter(name: string): boolean {
  return FT_EXCLUDED.has(name) || FT_REGEX.test(name)
}

function normalizeParameterValue(value: unknown): string | number | undefined {
  if (value === 'waiting') return 0
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') return value
  return undefined
}

export function resolveDesktopParameters(
  db: Database,
  saved: valuedParamsInterface[],
  oscConfig: OscConfig,
  log: Logger
): DesktopParameter[] {
  const saveFaceTracking = getSaveFaceTrackingSetting(db, log)
  const resolved = resolveParameters(saved, oscConfig, log)
  const result: DesktopParameter[] = []

  for (const parameter of resolved) {
    const name = parameter.name
    if (!name) continue
    if (!saveFaceTracking && isFaceTrackingParameter(name)) continue

    const value = normalizeParameterValue(parameter.value)
    if (value === undefined) continue

    result.push({ ...parameter, name, value })
  }

  return result
}

export function formatConfig(
  db: Database,
  aviData: string,
  aviCache: string,
  pendingChanges: Map<string, unknown>,
  log: Logger
): avatarDBInterface {
  log.info('Formatting config data')
  const parsedConfig = JSON.parse(aviData)
  const parsedCache = JSON.parse(aviCache)
  const valuedParams: valuedParamsInterface[] = []
  const formattedData: avatarDBInterface = {
    avatarId: parsedConfig.id || '',
    name: parsedConfig.name || '',
    valuedParams
  }

  if (!Array.isArray(parsedCache.animationParameters) || !Array.isArray(parsedConfig.parameters)) {
    return formattedData
  }

  const cacheValueMap = new Map<string, unknown>()
  for (const cached of parsedCache.animationParameters) {
    if (!cached || typeof cached.name !== 'string') continue
    cacheValueMap.set(cached.name, cached.value)
  }

  const saveFaceTracking = getSaveFaceTrackingSetting(db, log)

  for (const parameter of parsedConfig.parameters) {
    if (!parameter || typeof parameter.name !== 'string') continue

    const { name, input } = parameter
    if (!isWritableInput(input) || isExcluded(name, true)) continue
    if (!saveFaceTracking && isFaceTrackingParameter(name)) continue

    const rawValue = pendingChanges.get(name) ?? cacheValueMap.get(name) ?? parameter.value
    const value = normalizeParameterValue(rawValue)
    if (value === undefined) continue

    valuedParams.push({
      name,
      nameFormat: 'exact',
      address: input.address,
      type: input.type === 'Float' ? 'f' : 'i',
      value
    })
  }

  log.info('Finished formatting config data')
  return formattedData
}
