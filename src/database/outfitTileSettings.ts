import Database from 'better-sqlite3'
import { Logger } from 'electron-log'
import {
  DEFAULT_OUTFIT_TILE_LAYOUT,
  DEFAULT_OUTFIT_TILES_PER_PAGE,
  MAX_OUTFIT_TILES_PER_PAGE,
  MIN_OUTFIT_TILES_PER_PAGE,
  OUTFIT_TILE_LAYOUTS,
  OutfitTileSettings
} from '../types/outfitTiles'

const VIEW_KEY = 'outfitTiles'
const COLORS_KEY = 'outfitTileColors'
const KEYS_KEY = 'outfitTileKeys'
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

type ColorMap = Record<string, string>

function isLayout(value: unknown): value is string {
  return typeof value === 'string' && (OUTFIT_TILE_LAYOUTS as readonly string[]).includes(value)
}

function isPerPage(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_OUTFIT_TILES_PER_PAGE &&
    value <= MAX_OUTFIT_TILES_PER_PAGE
  )
}

function readSetting(db: Database, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value
}

function writeSetting(db: Database, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value)
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Valid entries only, in an object without a prototype so a uqid like __proto__ is just a key. */
function parseColors(text: string | undefined): ColorMap {
  const colors: ColorMap = Object.create(null)
  const parsed = parseJson(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return colors
  for (const [uqid, color] of Object.entries(parsed)) {
    if (typeof color === 'string' && HEX_COLOR.test(color)) colors[uqid] = color.toLowerCase()
  }
  return colors
}

export function getOutfitTileSettings(db: Database, log: Logger): OutfitTileSettings {
  const settings: OutfitTileSettings = {
    layout: DEFAULT_OUTFIT_TILE_LAYOUT,
    perPage: DEFAULT_OUTFIT_TILES_PER_PAGE,
    keys: true,
    colors: Object.create(null)
  }
  try {
    const view = parseJson(readSetting(db, VIEW_KEY))
    if (typeof view === 'object' && view !== null) {
      const { layout, perPage } = view as Record<string, unknown>
      if (isLayout(layout)) settings.layout = layout
      if (isPerPage(perPage)) settings.perPage = perPage
    }
    settings.keys = readSetting(db, KEYS_KEY) !== 'false'
    settings.colors = parseColors(readSetting(db, COLORS_KEY))
  } catch (e) {
    log.error('Error getting outfit tile settings', e)
  }
  return settings
}

export function setOutfitTileView(
  db: Database,
  layout: string,
  perPage: number,
  log: Logger
): boolean {
  if (!isLayout(layout) || !isPerPage(perPage)) return false
  try {
    writeSetting(db, VIEW_KEY, JSON.stringify({ layout, perPage }))
    return true
  } catch (e) {
    log.error('Error setting outfit tile view', e)
    return false
  }
}

export function setOutfitTileKeys(db: Database, value: boolean, log: Logger): boolean {
  if (typeof value !== 'boolean') return false
  try {
    writeSetting(db, KEYS_KEY, value ? 'true' : 'false')
    return true
  } catch (e) {
    log.error('Error setting outfit tile keys', e)
    return false
  }
}

/** Sets one outfit's color, or clears it when color is null. Other outfits' colors are kept. */
export function setOutfitTileColor(
  db: Database,
  uqid: string,
  color: string | null,
  log: Logger
): boolean {
  if (typeof uqid !== 'string' || uqid === '') return false
  if (color !== null && (typeof color !== 'string' || !HEX_COLOR.test(color))) return false
  try {
    return db.transaction(() => {
      if (color !== null && !db.prepare('SELECT 1 FROM avatars WHERE uqid = ?').get(uqid)) {
        return false
      }
      const colors = parseColors(readSetting(db, COLORS_KEY))
      if (color === null) delete colors[uqid]
      else colors[uqid] = color.toLowerCase()
      writeSetting(db, COLORS_KEY, JSON.stringify(colors))
      return true
    })() as boolean
  } catch (e) {
    log.error('Error setting outfit tile color', e)
    return false
  }
}

/** Forgets the colors of deleted outfits. Has no transaction of its own so a delete can include it. */
export function removeOutfitTileColors(db: Database, uqids: string[]): void {
  const text = readSetting(db, COLORS_KEY)
  if (text === undefined || uqids.length === 0) return
  const colors = parseColors(text)
  let changed = false
  for (const uqid of uqids) {
    if (uqid in colors) {
      delete colors[uqid]
      changed = true
    }
  }
  if (changed) writeSetting(db, COLORS_KEY, JSON.stringify(colors))
}
