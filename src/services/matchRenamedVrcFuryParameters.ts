import type { Logger } from 'electron-log'
import { VF_PREFIX_REGEX } from '../helpers/excludedParameters.ts'
import type { OscParameter, ParameterMapping } from './resolveParameters.ts'

const HASH_PREFIX = /^(?:\/avatar\/parameters\/)?VF_[A-Za-z0-9]{8}_/

function splitVrcFuryName(name: string):
  | {
      path: string
      owner: string
      hashed: boolean
    }
  | undefined {
  let path = name
  let hashed = false

  while (path) {
    const hash = HASH_PREFIX.exec(path)
    const prefix = hash ?? VF_PREFIX_REGEX.exec(path)

    if (!prefix) break
    hashed ||= hash !== null
    path = path.slice(prefix[0].length)
  }

  if (!path || path === name) return undefined

  return {
    path,
    owner: name.slice(0, name.length - path.length),
    hashed
  }
}

export function matchRenamedVrcFuryParameters(
  entries: ParameterMapping['entry'][],
  targets: OscParameter[],
  legacyName: (name: string) => string,
  log: Pick<Logger, 'warn'>
): ParameterMapping[] {
  const candidates = targets.flatMap((target) => {
    const parts = splitVrcFuryName(target.name)

    return parts
      ? [
          {
            ...parts,
            legacyPath: legacyName(parts.path),
            target
          }
        ]
      : []
  })

  type Choice = { entry: ParameterMapping['entry']; owner: string }
  const choices = new Map<(typeof candidates)[number], Choice[]>()

  for (const entry of entries) {
    const parts = splitVrcFuryName(entry.name)
    const path = parts && (entry.nameFormat === 'exact' ? parts.path : legacyName(parts.path))
    const matches = parts
      ? candidates.filter(
          (candidate) =>
            (parts.hashed || candidate.hashed) &&
            (entry.nameFormat === 'exact' ? candidate.path : candidate.legacyPath) === path
        )
      : []

    if (!parts || matches.length === 0) {
      log.warn(`Missing parameter mapping: ${entry.name}. Skipping saved parameter.`)
      continue
    }

    if (matches.length > 1) {
      log.warn(`Ambiguous VRCFury targets for ${entry.name}. Skipping saved parameter.`)
      continue
    }

    const candidate = matches[0]
    const group = choices.get(candidate) ?? []

    group.push({ entry, owner: parts.owner })
    choices.set(candidate, group)
  }

  const owners = new Map<string, Set<string>>()
  for (const [candidate, group] of choices) {
    if (group.length !== 1) continue

    const source = group[0].owner
    const linked = owners.get(source) ?? new Set<string>()

    linked.add(candidate.owner)
    owners.set(source, linked)
  }

  const mappings: ParameterMapping[] = []
  for (const [candidate, group] of choices) {
    let choicesWithValues = group.filter(({ entry }) => entry.value !== undefined)

    if (choicesWithValues.length === 0) choicesWithValues = group

    const values = new Set(
      choicesWithValues.map(({ entry }) =>
        typeof entry.value === 'boolean' ? Number(entry.value) : entry.value
      )
    )

    if (values.size > 1) {
      choicesWithValues = choicesWithValues.filter(({ owner }) => {
        const linked = owners.get(owner)
        return linked?.size === 1 && linked.has(candidate.owner)
      })

      if (choicesWithValues.length !== 1) {
        log.warn(
          `Ambiguous saved VRCFury values for ${candidate.target.name}. Skipping saved parameters.`
        )
        continue
      }
    }

    mappings.push({ target: candidate.target, entry: choicesWithValues[0].entry })
  }

  return mappings
}
