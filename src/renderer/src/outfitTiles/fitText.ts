// Picks the font size of a tile name. CSS does the containment (clamp, overflow, break anywhere); this
// only chooses a size and a line count that fit.

// width of a text in em, bold, letter-spacing 0
export type MeasureText = (text: string) => number

const MIN = 14
const MAX = 72
const LINE = 1.2

// rough widths on the wide side, for when no canvas can measure
export function estimateWidth(text: string): number {
  let w = 0
  for (const c of text) {
    if ((c.codePointAt(0) as number) > 0x2e7f) w += 1.1
    else if ('MWmw@%'.includes(c)) w += 0.95
    else if (" .,:;'|!ijlI".includes(c)) w += 0.34
    else w += 0.66
  }
  return w
}

let context: CanvasRenderingContext2D | null | undefined

export function canvasMeasure(family: string): MeasureText {
  if (context === undefined) {
    try {
      context = document.createElement('canvas').getContext('2d')
    } catch {
      context = null
    }
  }
  const ctx = context
  if (!ctx) return estimateWidth
  const known = new Map<string, number>()
  return (text) => {
    let w = known.get(text)
    if (w === undefined) {
      ctx.font = '700 100px ' + family
      w = ctx.measureText(text).width / 100
      known.set(text, w)
    }
    return w
  }
}

export function fitText(
  text: string,
  w: number,
  h: number,
  measure: MeasureText
): { size: number; lines: number } {
  const bw = Number.isFinite(w) ? Math.max(0, w) : 0
  const bh = Number.isFinite(h) ? Math.max(0, h) : 0
  const space = measure(' ')
  const words = text.trim().split(/\s+/).map(measure)
  const longest = Math.max(...words)
  const max = Math.round(Math.max(MIN, Math.min(MAX, bw * 0.17, bh * 0.5)))
  for (let size = max; size >= MIN; size--) {
    const room = (bw - 2) / size
    if (longest > room) continue
    let lines = 1
    let used = 0
    for (const word of words) {
      if (used && used + space + word > room) {
        lines++
        used = word
      } else used += (used ? space : 0) + word
    }
    if (lines > 4 || lines * size * LINE + size * 0.2 > bh) continue
    // one spare line where it fits, so a slightly wrong measurement does not cut the name
    return { size, lines: Math.max(lines, Math.min(lines + 1, Math.floor(bh / (size * LINE)))) }
  }
  // last resort: break anywhere, then an ellipsis
  return { size: MIN, lines: Math.max(1, Math.floor((bh - 3) / (MIN * LINE))) }
}

// spaces, control and format characters, and the blank-looking letters: a name of only these shows nothing
const BLANK = /[\s\p{Cc}\p{Cf}ᅟᅠ⠀ㅤﾠ]/gu

export function displayName(name: unknown): string {
  const s = typeof name === 'string' ? name : ''
  return s.replace(BLANK, '') ? s.trim() : 'Unnamed outfit'
}
