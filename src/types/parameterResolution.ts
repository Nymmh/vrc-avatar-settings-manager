export interface NamedParameter extends valuedParamsInterface {
  name: string
}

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
  entry: NamedParameter
  target: OscParameter
}

export interface NestedParameterPair {
  inner: string
  outer: string
  path: string
  depth: number
}

export interface PreparedSavedEntry {
  entry: NamedParameter
  fullTarget: OscParameter | undefined
}

export interface ResolvedMapping extends ParameterMapping {
  isDirectMatch: boolean
}

export interface ResolvedEntry {
  sourceName: string
  parameter: valuedParamsInterface
}

export interface VrcFuryNameParts {
  path: string
  owner: string
  depth: number
  hashed: boolean
}

export interface VrcFuryCandidateTarget extends VrcFuryNameParts {
  legacyPath: string
  target: OscParameter
}

export interface VrcFurySavedChoice {
  entry: NamedParameter
  owner: string
  depth: number
}
