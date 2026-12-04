import type { Logger } from 'electron-log'
import { isExcluded, VF_PREFIX_REGEX } from '../helpers/excludedParameters.ts'
import { matchRenamedVrcFuryParameters } from './matchRenamedVrcFuryParameters.ts'

export interface OscParameter {
  name: string
  input?: { address: string; type: string }
  output?: { address: string; type: string }
}

export interface OscConfig {
  id?: string
  parameters: OscParameter[]
}

export interface ParameterMapping {
  entry: valuedParamsInterface & { name: string }
  target: OscParameter
}

const legacyName = (name: string): string => name.replace(/ +/g, '_').replace(/_+/g, '_')
const suffix = (name: string): string => {
  while (VF_PREFIX_REGEX.test(name)) {
    name = name.replace(VF_PREFIX_REGEX, '')
  }
  return name
}

function prefixDepth(name: string): number {
  let depth = 0
  while (VF_PREFIX_REGEX.test(name)) {
    name = name.replace(VF_PREFIX_REGEX, '')
    depth++
  }
  return depth
}

function isWritableInput(
  input: OscParameter['input']
): input is NonNullable<OscParameter['input']> {
  return !!input?.address?.startsWith('/') && ['Float', 'Int', 'Bool'].includes(input.type)
}

export function resolveParameters(
  saved: valuedParamsInterface[],
  config: OscConfig,
  log: Pick<Logger, 'warn'> = console
): valuedParamsInterface[] {
  if (!Array.isArray(saved) || !Array.isArray(config.parameters)) {
    throw new Error('Invalid parameter configuration')
  }

  const targets = config.parameters.filter((p) => !isExcluded(p.name, true))
  type ResolvedEntry = { sourceName: string; parameter: valuedParamsInterface }
  const used = new Map<string, ResolvedEntry>()
  const addresses = new Map<string, ResolvedEntry>()
  const resolved: valuedParamsInterface[] = []
  const mappings: ParameterMapping[] = []
  const missing: ParameterMapping['entry'][] = []

  for (const [idx, entry] of saved.entries()) {
    if (!entry || typeof entry.name !== 'string') {
      log.warn(`Invalid saved parameter at idx ${idx}. Skipping saved parameter.`)
      continue
    }
    if (isExcluded(entry.name, true)) continue
    const name = entry.name
    const exact = entry.nameFormat === 'exact'
    let matches = exact ? targets.filter((p) => p.name === name) : []
    if (matches.length === 0) {
      matches = targets.filter((p) =>
        exact ? suffix(p.name) === suffix(name) : legacyName(p.name) === legacyName(name)
      )
    }
    if (!exact && matches.length === 0) {
      matches = targets.filter((p) => legacyName(suffix(p.name)) === legacyName(suffix(name)))
    }
    if (matches.length === 0) {
      missing.push({ ...entry, name })
      continue
    }
    let target = matches[0]
    if (matches.length > 1) {
      // VRCFury lists internal copies (VF57_VF159_X) before the menu parameter (VF159_X), and both
      // share a suffix. Prefer the candidate nested as deeply as the saved name.
      const depth = prefixDepth(name)
      target =
        matches.find((p) => p.name === name) ??
        matches.find((p) => prefixDepth(p.name) === depth && isWritableInput(p.input)) ??
        matches.find((p) => isWritableInput(p.input)) ??
        target
      log.warn(
        `Ambiguous parameter mapping: ${name}. Candidates: ${JSON.stringify(matches.map((p) => p.name))}. ` +
          `Using ${JSON.stringify(target.name)}.`
      )
    }
    mappings.push({ entry: { ...entry, name }, target })
  }

  if (missing.length > 0) {
    const reserved = new Set(mappings.map(({ target }) => target.input?.address))
    const writable = targets.filter((p) => isWritableInput(p.input))

    for (const mapping of matchRenamedVrcFuryParameters(missing, writable, legacyName, log)) {
      if (!reserved.has(mapping.target.input?.address)) mappings.push(mapping)
    }
  }

  for (const { entry, target } of mappings) {
    const name = entry.name
    const hasValue = entry.value !== undefined
    const input = target.input
    if (!isWritableInput(input)) {
      log.warn(`Parameter is not writable: ${target.name}. Skipping saved parameter.`)
      continue
    }
    const value = typeof entry.value === 'boolean' ? Number(entry.value) : entry.value
    const previous = used.get(target.name)
    if (previous) {
      if (
        hasValue &&
        (previous.parameter.value === undefined ||
          (name === target.name && previous.sourceName !== target.name))
      ) {
        previous.parameter.value = value
        previous.sourceName = name
      }
      continue
    }
    const addressMatch = addresses.get(input.address)
    if (addressMatch) {
      log.warn(
        `Multiple saved parameters resolve to: ${target.name} (${input.address}): ` +
          `${JSON.stringify(addressMatch.sourceName)}=${JSON.stringify(addressMatch.parameter.value)} and ` +
          `${JSON.stringify(name)}=${JSON.stringify(value)}. Keeping the first mapping.`
      )
      continue
    }
    const parameter: valuedParamsInterface = {
      name: target.name,
      nameFormat: 'exact',
      value,
      type: input.type === 'Float' ? 'f' : 'i',
      address: input.address
    }
    const source = { sourceName: name, parameter }
    used.set(target.name, source)
    addresses.set(input.address, source)
    resolved.push(parameter)
  }
  return resolved
}
