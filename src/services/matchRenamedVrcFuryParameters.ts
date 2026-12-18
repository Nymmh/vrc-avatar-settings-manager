import type { Logger } from 'electron-log'
import { VF_PREFIX_REGEX } from '../helpers/excludedParameters.ts'
import type {
  OscParameter,
  ParameterMapping,
  VrcFuryCandidateTarget,
  VrcFuryNameParts,
  VrcFurySavedChoice
} from '../types/parameterResolution.ts'

const HASH_PREFIX = /^(?:\/avatar\/parameters\/)?VF_[A-Za-z0-9]{8}_/

function splitVrcFuryName(name: string): VrcFuryNameParts | undefined {
  let path = name
  let depth = 0
  let hashed = false

  while (path) {
    const hash = HASH_PREFIX.exec(path)
    const prefix = hash ?? VF_PREFIX_REGEX.exec(path)

    if (!prefix) break
    hashed ||= hash !== null
    path = path.slice(prefix[0].length)
    depth++
  }

  if (!path || path === name) return undefined

  return {
    path,
    owner: name.slice(0, name.length - path.length),
    depth,
    hashed
  }
}

function selectMenuCopyChoice(
  choices: VrcFurySavedChoice[],
  targetDepth: number
): VrcFurySavedChoice | undefined {
  if (choices.length < 2) return undefined

  let minDepth = Infinity
  for (const choice of choices) {
    if (choice.depth < minDepth) minDepth = choice.depth
  }

  const shallowest = choices.filter((choice) => choice.depth === minDepth)
  if (shallowest.length !== 1) return undefined

  const menuChoice = shallowest[0]
  for (const choice of choices) {
    if (choice === menuChoice) continue
    if (choice.depth <= menuChoice.depth || !choice.owner.endsWith(menuChoice.owner)) {
      return undefined
    }
  }

  if (targetDepth <= menuChoice.depth) return menuChoice

  const depthMatches = choices.filter((choice) => choice.depth === targetDepth)
  return depthMatches.length === 1 ? depthMatches[0] : undefined
}

export function matchRenamedVrcFuryParameters(
  entries: ParameterMapping['entry'][],
  targets: OscParameter[],
  legacyName: (name: string) => string,
  log: Pick<Logger, 'warn'>
): ParameterMapping[] {
  const candidates: VrcFuryCandidateTarget[] = []
  for (const target of targets) {
    const parts = splitVrcFuryName(target.name)
    if (!parts) continue

    candidates.push({
      ...parts,
      legacyPath: legacyName(parts.path),
      target
    })
  }

  const choices = new Map<VrcFuryCandidateTarget, VrcFurySavedChoice[]>()

  for (const entry of entries) {
    const parts = splitVrcFuryName(entry.name)
    if (!parts) {
      log.warn(`Missing parameter mapping: ${entry.name}. Skipping saved parameter.`)
      continue
    }

    const isExact = entry.nameFormat === 'exact'
    const entryPath = isExact ? parts.path : legacyName(parts.path)
    const matches = candidates.filter(
      (candidate) =>
        (parts.hashed || candidate.hashed) &&
        (isExact ? candidate.path : candidate.legacyPath) === entryPath
    )

    if (matches.length === 0) {
      log.warn(`Missing parameter mapping: ${entry.name}. Skipping saved parameter.`)
      continue
    }

    if (matches.length > 1) {
      log.warn(`Ambiguous VRCFury targets for ${entry.name}. Skipping saved parameter.`)
      continue
    }

    const candidate = matches[0]
    const group = choices.get(candidate) ?? []

    group.push({ entry, owner: parts.owner, depth: parts.depth })
    choices.set(candidate, group)
  }

  const linkedOwners = new Map<string, Set<string>>()
  for (const [candidate, group] of choices) {
    if (group.length !== 1) continue

    const sourceOwner = group[0].owner
    const linked = linkedOwners.get(sourceOwner) ?? new Set<string>()

    linked.add(candidate.owner)
    linkedOwners.set(sourceOwner, linked)
  }

  const mappings: ParameterMapping[] = []
  for (const [candidate, group] of choices) {
    let choicesWithValues = group.filter(({ entry }) => entry.value !== undefined)
    if (choicesWithValues.length === 0) choicesWithValues = group

    const distinctValues = new Set(
      choicesWithValues.map(({ entry }) =>
        typeof entry.value === 'boolean' ? Number(entry.value) : entry.value
      )
    )

    let selectedChoice = choicesWithValues[0]

    if (distinctValues.size > 1) {
      const ownerMatched = choicesWithValues.filter(({ owner }) => {
        const linked = linkedOwners.get(owner)
        return linked?.size === 1 && linked.has(candidate.owner)
      })

      if (ownerMatched.length === 1) {
        selectedChoice = ownerMatched[0]
      } else {
        const disambiguationPool = ownerMatched.length > 1 ? ownerMatched : choicesWithValues
        const menuChoice = selectMenuCopyChoice(disambiguationPool, candidate.depth)
        if (!menuChoice) {
          log.warn(
            `Ambiguous saved VRCFury values for ${candidate.target.name}. Skipping saved parameters.`
          )
          continue
        }
        selectedChoice = menuChoice
      }
    }

    mappings.push({ target: candidate.target, entry: selectedChoice.entry })
  }

  return mappings
}
