// Color maths for tile skins: pick an ink that reads on a tile's color, WCAG contrast (4.5:1).

export const PRESET_COLORS: readonly string[] = [
  '#d6336c',
  '#ff6b5e',
  '#f2a93b',
  '#f4e04d',
  '#8bc34a',
  '#18a558',
  '#1aa6a6',
  '#56b4f5',
  '#4c5fd7',
  '#8e5bd9',
  '#d67be0',
  '#8a4b2d',
  '#5c6b7d',
  '#15171a',
  '#f1f3f5'
]

const HEX = /^#[0-9a-fA-F]{6}$/

export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && HEX.test(v)
}

type Rgb = [number, number, number]

function rgb(h: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
}
function hex(c: number[]): string {
  return (
    '#' +
    c
      .map((v) =>
        Math.round(Math.max(0, Math.min(255, v)))
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}
function mix(c: Rgb, to: Rgb, t: number): Rgb {
  return c.map((v, i) => v + (to[i] - v) * t) as Rgb
}
function lum(c: Rgb): number {
  return c
    .map((v) => {
      v /= 255
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
}
function cr(a: Rgb, b: Rgb): number {
  const x = lum(a)
  const y = lum(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export function contrastRatio(a: string, b: string): number {
  return cr(rgb(a), rgb(b))
}

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

export interface TileSkin {
  bg: string
  flat: string
  ink: '#ffffff' | '#000000'
  shade: string
}

// Shades the chosen color into a soft gradient, then shrinks that gradient until one ink reads >= 4.5:1 on
// both ends. A flat fill always passes (black or white is >= 4.58 on any color), so this cannot fail.
export function tileSkin(color: string | null): TileSkin {
  if (!isHexColor(color)) {
    return { bg: 'var(--color--gradient-button)', flat: '#2f5a91', ink: '#ffffff', shade: '#000' }
  }
  const c = rgb(color)
  const build = (spread: number): { skin: TileSkin; ok: boolean } => {
    const a = rgb(hex(mix(c, WHITE, spread * 0.7)))
    const b = rgb(hex(mix(c, BLACK, spread)))
    const w = Math.min(cr(a, WHITE), cr(b, WHITE))
    const k = Math.min(cr(a, BLACK), cr(b, BLACK))
    const ink = w >= 4.5 && w > k * 0.55 ? '#ffffff' : k >= w ? '#000000' : '#ffffff'
    const final = cr(c, rgb(ink)) >= 4.5 ? ink : cr(c, WHITE) > cr(c, BLACK) ? '#ffffff' : '#000000'
    return {
      ok: Math.max(w, k) >= 4.5,
      skin: {
        bg: 'linear-gradient(135deg,' + hex(a) + ',' + hex(b) + ')',
        flat: color,
        ink: final as TileSkin['ink'],
        shade: ink === '#ffffff' ? '#000' : '#fff'
      }
    }
  }
  for (const spread of [0.2, 0.13, 0.07]) {
    const r = build(spread)
    if (r.ok) return r.skin
  }
  return build(0).skin // flat fill: always readable
}
