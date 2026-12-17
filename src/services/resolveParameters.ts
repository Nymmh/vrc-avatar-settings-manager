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

interface NestedParameterPair {
  inner: string
  outer: string
  path: string
  depth: number
}

interface PreparedSavedEntry {
  entry: ParameterMapping['entry']
  fullTarget: OscParameter | undefined
}

interface ResolvedMapping extends ParameterMapping {
  isDirectMatch: boolean
}

interface ResolvedEntry {
  sourceName: string
  parameter: valuedParamsInterface
}

const WRITABLE_INPUT_TYPES = new Set(['Float', 'Int', 'Bool'])

function normalizeLegacyName(name: string): string {
  return name.replace(/ +/g, '_').replace(/_+/g, '_')
}

function normalizeForMatch(name: string, isExact: boolean): string {
  return isExact ? name : normalizeLegacyName(name)
}

function stripVfPrefixes(name: string): string {
  let stripped = name
  while (VF_PREFIX_REGEX.test(stripped)) {
    stripped = stripped.replace(VF_PREFIX_REGEX, '')
  }
  return stripped
}

function countVfPrefixes(name: string): number {
  let depth = 0
  let remaining = name
  while (VF_PREFIX_REGEX.test(remaining)) {
    remaining = remaining.replace(VF_PREFIX_REGEX, '')
    depth++
  }
  return depth
}

export function isWritableInput(
  input: OscParameter['input']
): input is NonNullable<OscParameter['input']> {
  if (!input || typeof input.address !== 'string' || !input.address.startsWith('/')) {
    return false
  }
  return WRITABLE_INPUT_TYPES.has(input.type)
}

function selectBestTarget(
  savedName: string,
  candidates: OscParameter[],
  log: Pick<Logger, 'warn'>
): OscParameter {
  if (candidates.length === 1) return candidates[0]

  const target =
    candidates.find((param) => param.name === savedName) ??
    candidates.find((param) => isWritableInput(param.input)) ??
    candidates[0]

  log.warn(
    `Ambiguous parameter mapping: ${savedName}. Candidates: ${JSON.stringify(candidates.map((param) => param.name))}. ` +
      `Using ${JSON.stringify(target.name)}.`
  )
  return target
}

function buildLegacySpellingMap(names: Set<string>): Map<string, string[]> {
  const grouped = new Map<string, string[]>()
  for (const name of names) {
    const legacyKey = normalizeLegacyName(name)
    const existing = grouped.get(legacyKey)
    if (existing) {
      existing.push(name)
    } else {
      grouped.set(legacyKey, [name])
    }
  }
  return grouped
}

function findNestedParameterPairs(
  names: string[],
  legacyNames?: Set<string>
): NestedParameterPair[] {
  const uniqueNames = new Set(names)
  const hasLegacyNames = Boolean(legacyNames && legacyNames.size > 0)
  const legacySpellings = hasLegacyNames ? buildLegacySpellingMap(uniqueNames) : undefined
  const pairs: NestedParameterPair[] = []

  for (const outer of uniqueNames) {
    let inner = outer.replace(VF_PREFIX_REGEX, '')
    if (inner === outer || !VF_PREFIX_REGEX.test(inner)) continue

    if (!uniqueNames.has(inner)) {
      if (!legacySpellings || !legacyNames) continue

      const matchingSpellings = legacySpellings.get(normalizeLegacyName(inner))
      if (!matchingSpellings) continue

      const allowedMatches: string[] = []
      for (const candidateName of matchingSpellings) {
        if (legacyNames.has(outer) || legacyNames.has(candidateName)) {
          allowedMatches.push(candidateName)
        }
      }

      if (allowedMatches.length !== 1) continue
      inner = allowedMatches[0]
    }

    pairs.push({
      inner,
      outer,
      path: stripVfPrefixes(inner),
      depth: countVfPrefixes(inner)
    })
  }

  return pairs
}

function findSoloCopyTarget(
  entryName: string,
  targetPairs: NestedParameterPair[],
  candidates: OscParameter[],
  availableNames: Set<string>
): OscParameter | undefined {
  const wrapperPrefix = VF_PREFIX_REGEX.exec(entryName)?.[0]
  const depth = countVfPrefixes(entryName)
  if (!wrapperPrefix || depth < 2) return undefined

  const matchingCopies: NestedParameterPair[] = []
  for (const pair of targetPairs) {
    if (
      pair.depth + 1 === depth &&
      pair.outer === wrapperPrefix + pair.inner &&
      availableNames.has(pair.outer)
    ) {
      matchingCopies.push(pair)
    }
  }

  if (matchingCopies.length !== 1) return undefined
  return candidates.find((param) => param.name === matchingCopies[0].outer)
}

function findUniqueRoleDestination(
  entry: ParameterMapping['entry'],
  relatedPairs: NestedParameterPair[],
  sourcePairs: NestedParameterPair[],
  targetPairs: NestedParameterPair[],
  availableNames: Set<string>,
  fullTargetsByName: Map<string, OscParameter>,
  role: 'inner' | 'outer'
): string | undefined {
  const sourcePair = relatedPairs.find((pair) => pair[role] === entry.name)
  if (!sourcePair) return undefined

  const isExact = entry.nameFormat === 'exact'
  const sourcePathKey = normalizeForMatch(sourcePair.path, isExact)
  let peerCount = 0
  for (const pair of sourcePairs) {
    if (
      pair.depth === sourcePair.depth &&
      normalizeForMatch(pair.path, isExact) === sourcePathKey
    ) {
      peerCount++
    }
  }
  if (peerCount !== 1) return undefined

  const companionRole = role === 'inner' ? 'outer' : 'inner'
  const companionTarget = fullTargetsByName.get(sourcePair[companionRole])
  const anchoredCompanionName =
    companionTarget && isWritableInput(companionTarget.input) ? companionTarget.name : undefined

  const destinations: NestedParameterPair[] = []
  for (const pair of targetPairs) {
    if (pair.depth !== sourcePair.depth) continue
    if (!availableNames.has(pair[role])) continue

    const companionMatches = anchoredCompanionName
      ? pair[companionRole] === anchoredCompanionName
      : availableNames.has(pair[companionRole])
    if (companionMatches) {
      destinations.push(pair)
    }
  }

  if (destinations.length !== 1) return undefined
  return destinations[0][role]
}

function findPairedTarget(
  entry: ParameterMapping['entry'],
  sourcePairs: NestedParameterPair[],
  targetPairs: NestedParameterPair[],
  candidates: OscParameter[],
  fullTargetsByName: Map<string, OscParameter>
): OscParameter | undefined {
  const availableNames = new Set(candidates.map((param) => param.name))
  const relatedPairs = sourcePairs.filter(
    (pair) => pair.inner === entry.name || pair.outer === entry.name
  )

  if (relatedPairs.length === 0) {
    return findSoloCopyTarget(entry.name, targetPairs, candidates, availableNames)
  }

  const matchedNames = new Set<string>()
  for (const role of ['inner', 'outer'] as const) {
    const matched = findUniqueRoleDestination(
      entry,
      relatedPairs,
      sourcePairs,
      targetPairs,
      availableNames,
      fullTargetsByName,
      role
    )
    if (matched) matchedNames.add(matched)
  }

  if (matchedNames.size !== 1) return undefined
  return candidates.find((param) => matchedNames.has(param.name))
}

function hasMenuCopyRelationship(
  singleSameDepthName: string,
  availableCandidates: OscParameter[],
  targetPairs: NestedParameterPair[]
): boolean {
  for (const pair of targetPairs) {
    if (pair.inner === singleSameDepthName || pair.outer === singleSameDepthName) {
      return true
    }
  }

  for (const candidate of availableCandidates) {
    if (!VF_PREFIX_REGEX.test(candidate.name)) return false
    const sharesSuffixEdge =
      candidate.name.endsWith(singleSameDepthName) || singleSameDepthName.endsWith(candidate.name)
    if (!sharesSuffixEdge) return false
  }

  return true
}

function narrowVrcFuryCandidates(
  entry: ParameterMapping['entry'],
  candidates: OscParameter[],
  allWritableMatches: OscParameter[],
  sourcePairs: NestedParameterPair[],
  fullTargetsByName: Map<string, OscParameter>
): OscParameter[] {
  const available = candidates.filter((param) => isWritableInput(param.input))
  const depth = countVfPrefixes(entry.name)
  const sameDepth = available.filter((param) => countVfPrefixes(param.name) === depth)
  const targetPairs = findNestedParameterPairs(allWritableMatches.map((param) => param.name))

  const paired = findPairedTarget(entry, sourcePairs, targetPairs, available, fullTargetsByName)
  if (paired) return [paired]

  if (
    sameDepth.length === 1 &&
    hasMenuCopyRelationship(sameDepth[0].name, available, targetPairs)
  ) {
    return sameDepth
  }

  if (available.length > 0) return available
  return candidates
}

export function resolveParameters(
  saved: valuedParamsInterface[],
  config: OscConfig,
  log: Pick<Logger, 'warn'> = console
): valuedParamsInterface[] {
  if (!Array.isArray(saved) || !Array.isArray(config.parameters)) {
    throw new Error('Invalid parameter configuration')
  }

  const targets = config.parameters.filter((param) => !isExcluded(param.name, true))
  const preparedEntries: PreparedSavedEntry[] = []
  const fullTargetsByName = new Map<string, OscParameter>()
  const claimedAddresses = new Set<string>()
  const legacySourceNames = new Set<string>()

  for (let i = 0; i < saved.length; i++) {
    const rawEntry = saved[i]
    if (!rawEntry || typeof rawEntry.name !== 'string') {
      log.warn(`Invalid saved parameter at idx ${i}. Skipping saved parameter.`)
      continue
    }

    if (isExcluded(rawEntry.name, true)) continue

    const name = rawEntry.name
    const value = rawEntry.value ?? undefined
    const isExact = rawEntry.nameFormat === 'exact'
    const normalizedEntry: ParameterMapping['entry'] = { ...rawEntry, name, value }
    if (!isExact) legacySourceNames.add(name)

    const matchKey = normalizeForMatch(name, isExact)
    const directMatches = targets.filter(
      (param) => normalizeForMatch(param.name, isExact) === matchKey
    )
    const fullTarget =
      directMatches.length > 0 ? selectBestTarget(name, directMatches, log) : undefined

    preparedEntries.push({ entry: normalizedEntry, fullTarget })

    if (!fullTarget) continue

    if (!fullTargetsByName.has(name) || fullTarget.name === name) {
      fullTargetsByName.set(name, fullTarget)
    }
    if (value !== undefined && isWritableInput(fullTarget.input)) {
      claimedAddresses.add(fullTarget.input.address)
    }
  }

  const sourcePairs = findNestedParameterPairs(
    preparedEntries.map((item) => item.entry.name),
    legacySourceNames
  )
  const mappings: ResolvedMapping[] = []
  const missingEntries: ParameterMapping['entry'][] = []

  for (const { entry, fullTarget } of preparedEntries) {
    if (fullTarget) {
      mappings.push({ entry, target: fullTarget, isDirectMatch: true })
      continue
    }

    const name = entry.name
    const isExact = entry.nameFormat === 'exact'
    const sourcePathKey = normalizeForMatch(stripVfPrefixes(name), isExact)

    let matches = targets.filter((param) => {
      const targetPathKey = normalizeForMatch(stripVfPrefixes(param.name), isExact)
      return targetPathKey === sourcePathKey
    })

    if (matches.length === 0) {
      missingEntries.push(entry)
      continue
    }

    const allWritableMatches = matches.filter((param) => isWritableInput(param.input))
    matches = matches.filter((param) => !param.input || !claimedAddresses.has(param.input.address))
    if (matches.length === 0) continue

    if (matches.length > 1 && VF_PREFIX_REGEX.test(name)) {
      matches = narrowVrcFuryCandidates(
        entry,
        matches,
        allWritableMatches,
        sourcePairs,
        fullTargetsByName
      )
    }

    mappings.push({ entry, target: selectBestTarget(name, matches, log), isDirectMatch: false })
  }

  const valuedTargetsByName = new Map<string, OscParameter>()
  for (const mapping of mappings) {
    if (mapping.entry.value === undefined || !isWritableInput(mapping.target.input)) continue

    claimedAddresses.add(mapping.target.input.address)
    if (!valuedTargetsByName.has(mapping.target.name) || mapping.isDirectMatch) {
      valuedTargetsByName.set(mapping.target.name, mapping.target)
    }
  }

  if (missingEntries.length > 0) {
    const writableTargets = targets.filter((param) => isWritableInput(param.input))
    const renamedMatches = matchRenamedVrcFuryParameters(
      missingEntries,
      writableTargets,
      normalizeLegacyName,
      log
    )

    for (const mapping of renamedMatches) {
      const address = mapping.target.input?.address
      if (!address || claimedAddresses.has(address)) continue

      mappings.push({ ...mapping, isDirectMatch: false })
      if (mapping.entry.value !== undefined) {
        claimedAddresses.add(address)
      }
    }
  }

  const resolved: valuedParamsInterface[] = []
  const resolvedByName = new Map<string, ResolvedEntry>()
  const resolvedByAddress = new Map<string, ResolvedEntry>()

  for (const { entry, target } of mappings) {
    const name = entry.name
    const hasValue = entry.value !== undefined
    const input = target.input

    if (!isWritableInput(input)) {
      log.warn(`Parameter is not writable: ${target.name}. Skipping saved parameter.`)
      continue
    }

    if (!hasValue && claimedAddresses.has(input.address)) continue

    const preferredTarget = valuedTargetsByName.get(target.name)
    if (preferredTarget && preferredTarget !== target) continue

    const value = typeof entry.value === 'boolean' ? Number(entry.value) : entry.value
    const previous = resolvedByName.get(target.name)

    if (previous) {
      const shouldReplace =
        hasValue &&
        (previous.parameter.value === undefined ||
          (name === target.name && previous.sourceName !== target.name))
      if (shouldReplace) {
        previous.parameter.value = value
        previous.sourceName = name
      }
      continue
    }

    const addressMatch = resolvedByAddress.get(input.address)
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
    const resolvedEntry: ResolvedEntry = { sourceName: name, parameter }
    resolvedByName.set(target.name, resolvedEntry)
    resolvedByAddress.set(input.address, resolvedEntry)
    resolved.push(parameter)
  }

  return resolved
}
