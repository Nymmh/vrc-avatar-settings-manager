// Everything a tile needs to draw itself, worked out from its cell. Pure: numbers and style strings in pane
// pixels, no DOM. No user text ends up in a style string.
import { insetPolygon, roundedPath, safeLabel, type Point, type TileCell } from './layouts'
import { isHexColor, tileSkin } from './contrast'
import { fitText, type MeasureText } from './fitText'

export const TILE_GAP = 8
const RADIUS = 9

// tall: badges / name / buttons. mid: buttons share the badge line. slim: all on one line. tiny: name only
export type TileTier = 'tall' | 'mid' | 'slim' | 'tiny'

export interface TilePlan {
  // middle of the tile, for moving the focus with the arrow keys
  x: number
  y: number
  tier: TileTier
  boxStyle: string
  faceStyle: string
  labelStyle: string
  labelClass: string[]
  nameStyle: string
  // which actions have room on the tile: none (right-click only), one menu button, or all four
  actions: 'none' | 'menu' | 'all'
  // outlines, in pane pixels
  rings: { hover: string; applied: string; focus: string }
}

const KEY = 28
const NSFW = 56
const STATE = 88
const BUTTONS = 4 * 39

const px = (v: number): string => Math.round(v * 100) / 100 + 'px'

function tierOf(w: number, h: number): TileTier {
  if (w < 92 || h < 40) return 'tiny'
  if (h >= 138) return 'tall'
  if (h < 72 && w < 220) return 'tiny'
  return h >= 72 ? 'mid' : 'slim'
}

export function planTile(
  cell: TileCell,
  name: string,
  nsfw: boolean,
  measure: MeasureText
): TilePlan {
  const P = cell.points
  const xs = P.map((p) => p[0])
  const ys = P.map((p) => p[1])
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  const x1 = Math.max(...xs)
  const y1 = Math.max(...ys)
  const local = P.map((p): Point => [p[0] - x0, p[1] - y0])

  const L = safeLabel(cell.label, P)
  const tier = tierOf(L.w, L.h)
  const badges = nsfw ? NSFW : 0
  const compact =
    tier === 'tall' ? L.w < 200 : tier === 'mid' ? L.w < KEY + badges + STATE + BUTTONS : L.w < 560
  const labelClass = ['ot-tile__label--' + tier]
  // badges lose their words when there is no room for them
  if (L.w < KEY + badges + STATE + (tier === 'tall' ? 0 : 44) || (tier === 'slim' && L.w < 420))
    labelClass.push('ot-tile__label--short')
  if (tier === 'mid' && nsfw && L.w < 160) labelClass.push('ot-tile__label--nokey')

  if (tier === 'tiny' && nsfw) labelClass.push('ot-tile__label--nsfw')

  let nw = L.w - 4
  let nh = L.h
  if (tier === 'tall') nh -= 24 + 34
  else if (tier === 'mid') nh -= 30
  else if (tier === 'slim')
    nw -= 30 + (nsfw ? 48 : 0) + (L.w < 420 ? 34 : 92) + (compact ? 48 : BUTTONS + 10)
  // a tiny tile writes its 18+ mark in front of the name
  const fit = fitText(tier === 'tiny' && nsfw ? '18+ ' + name : name, nw, nh, measure)
  const ring = roundedPath(insetPolygon(P, 4.5), RADIUS - 4.5)

  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    tier,
    // the tile is clipped to the exact polygon (that is the hit area); only the painted face is rounded
    boxStyle:
      `left:${px(x0)};top:${px(y0)};width:${px(x1 - x0)};height:${px(y1 - y0)};` +
      `clip-path:polygon(${local.map((p) => px(p[0]) + ' ' + px(p[1])).join(',')});`,
    faceStyle: `clip-path:path("${roundedPath(local, RADIUS)}");`,
    labelStyle: `left:${px(L.x - x0)};top:${px(L.y - y0)};width:${px(L.w)};height:${px(L.h)};`,
    labelClass,
    nameStyle: `font-size:${fit.size}px;-webkit-line-clamp:${fit.lines};`,
    actions: tier === 'tiny' ? 'none' : compact ? 'menu' : 'all',
    rings: {
      hover: roundedPath(insetPolygon(P, 1), RADIUS - 1),
      applied: ring,
      focus: roundedPath(insetPolygon(P, 11), 3)
    }
  }
}

// custom properties for a tile in this color; nothing for the default skin, so the style sheet's
// own fallbacks apply
export function skinStyle(color: string | null): string {
  if (!color) return ''
  const s = tileSkin(color)
  return `--ot-bg:${s.bg};--ot-flat:${s.flat};--ot-ink:${s.ink};--ot-shade:${s.shade};`
}

// the stored colors come from a file: own keys only, nothing but #rrggbb
export function colorOf(colors: Record<string, string>, uqid: string): string | null {
  const v: unknown = colors[uqid] // read first: Object.hasOwn alone is invisible to Vue's tracking
  return Object.hasOwn(colors, uqid) && isHexColor(v) ? v : null
}

// nearest tile in a direction, or null at the edge
export function neighbour(
  plans: readonly { id: number; plan: Pick<TilePlan, 'x' | 'y'> }[],
  id: number,
  kx: number,
  ky: number
): number | null {
  const me = plans.find((p) => p.id === id)
  if (!me) return null
  let best: { id: number; score: number } | null = null
  for (const p of plans) {
    if (p.id === id) continue
    const dx = p.plan.x - me.plan.x
    const dy = p.plan.y - me.plan.y
    const along = dx * kx + dy * ky
    const across = Math.abs(dx * ky) + Math.abs(dy * kx)
    if (along < 4 || (kx && across > along * 2)) continue
    const score = along + across * 2
    if (!best || score < best.score) best = { id: p.id, score }
  }
  return best && best.id
}
