export interface OutfitTileSettings {
  layout: string
  perPage: number
  keys: boolean
  colors: Record<string, string>
}

/** The layouts main accepts. The renderer's LAYOUT_KEYS must list the same names. */
export const OUTFIT_TILE_LAYOUTS = ['gem', 'peaks', 'shards', 'rows'] as const

export const DEFAULT_OUTFIT_TILE_LAYOUT = 'gem'
export const DEFAULT_OUTFIT_TILES_PER_PAGE = 6
export const MIN_OUTFIT_TILES_PER_PAGE = 1
export const MAX_OUTFIT_TILES_PER_PAGE = 10
