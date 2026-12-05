/* Tile layouts for the outfit pane: pure geometry, no DOM.
 * layoutTiles(key, n, w, h, gap) -> n cells { points (convex, clockwise on screen), label rect }.
 *
 * Quality floor: the 1.6 area-ratio bar (largest tile / smallest) is a requirement for panes of at
 * least 200x200 px at gap 8. Between 80 px (MIN_SIDE) and 200 px the layout is only "never broken":
 * n cells, finite numbers, convex polygons with real area, labels inside their cell, no overlap. */

export type Point = [number, number]
export interface TileCell {
  points: Point[]
  label: { x: number; y: number; w: number; h: number }
}
export type LayoutKey = 'gem' | 'peaks' | 'shards' | 'rows'

export const LAYOUT_KEYS: readonly LayoutKey[] = ['gem', 'peaks', 'shards', 'rows']
export const LAYOUT_LABELS: Record<LayoutKey, string> = {
  gem: 'Gem',
  peaks: 'Peaks',
  shards: 'Shards',
  rows: 'Rows'
}

export function isLayoutKey(v: unknown): v is LayoutKey {
  return typeof v === 'string' && (LAYOUT_KEYS as readonly string[]).includes(v)
}

const EPS = 1e-9
const MIN_SIDE = 80
const MAX_TILES = 10

// ---------- geometry kernel (y down, clockwise on screen = positive area) ----------
function area(p: Point[]): number {
  let s = 0
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i]
    const b = p[(i + 1) % n]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

// keep the part where nx*x + ny*y <= c
function clip(p: Point[], nx: number, ny: number, c: number): Point[] {
  const out: Point[] = []
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i]
    const b = p[(i + 1) % n]
    const da = nx * a[0] + ny * a[1] - c
    const db = nx * b[0] + ny * b[1] - c
    if (da <= 0) out.push(a)
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db)
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}

// keep the right-hand side (inside, for a clockwise polygon) of the directed line a->b
function clipLine(p: Point[], a: Point, b: Point, inset?: number): Point[] {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  const nx = dy / len
  const ny = -dx / len // outward normal
  return clip(p, nx, ny, nx * a[0] + ny * a[1] - (inset || 0))
}

function clean(p: Point[], tol: number): Point[] {
  const q = p.filter((a, i) => {
    const b = p[(i + p.length - 1) % p.length]
    return Math.hypot(a[0] - b[0], a[1] - b[1]) > tol
  })
  for (let i = 0; i < q.length && q.length > 3; ) {
    const a = q[(i + q.length - 1) % q.length]
    const b = q[i]
    const c = q[(i + 1) % q.length]
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (Math.abs(cr) <= tol * Math.hypot(c[0] - a[0], c[1] - a[1])) {
      q.splice(i, 1)
      i = Math.max(0, i - 1)
    } else i++
  }
  return q
}

function scale(p: Point[], w: number, h: number): Point[] {
  return p.map((a): Point => [a[0] * w, a[1] * h])
}

// pull interior edges in by gap/2; edges lying on the pane boundary stay flush
function insetPane(p: Point[], w: number, h: number, gap: number): Point[] {
  if (!(gap > 0)) return p
  let out = p
  const e = 1e-6 * Math.max(w, h)
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    const outer =
      (Math.abs(a[0]) < e && Math.abs(b[0]) < e) ||
      (Math.abs(a[0] - w) < e && Math.abs(b[0] - w) < e) ||
      (Math.abs(a[1]) < e && Math.abs(b[1]) < e) ||
      (Math.abs(a[1] - h) < e && Math.abs(b[1] - h) < e)
    if (!outer) out = clipLine(out, a, b, gap / 2)
  }
  const cleaned = clean(out, 1e-7 * Math.max(w, h))
  // a gap too big for the cell empties it: keep the cell un-inset rather than lose it
  return cleaned.length < 3 || area(cleaned) <= EPS ? p : cleaned
}

// x-extent of a convex polygon at height y
function span(p: Point[], y: number): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i]
    const b = p[(i + 1) % n]
    const y0 = Math.min(a[1], b[1])
    const y1 = Math.max(a[1], b[1])
    if (y < y0 || y > y1) continue
    const xs = y1 - y0 < EPS ? [a[0], b[0]] : [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])]
    for (const x of xs) {
      if (x < lo) lo = x
      if (x > hi) hi = x
    }
  }
  return [lo, hi]
}

// Best label rect for a convex polygon: exact in x, scanned in y. Prefers rects that hold a name plus
// a button row (132x52), then usable area; width beyond 3.6:1 and height beyond 0.6 of the width earn nothing,
// and width past 220 px earns little, so big cells get a centred label instead of one jammed into a corner.
function soft(v: number): number {
  return v < 220 ? v : 220 + (v - 220) * 0.3
}
function labelRect(p: Point[]): TileCell['label'] {
  const ys = p.map((a) => a[1])
  const y0 = Math.min(...ys)
  const y1 = Math.max(...ys)
  const N = 72
  const S: [number, number, number][] = []
  let best: TileCell['label'] | null = null
  let bs = -1
  const A = area(p)
  let cy = 0 // area centroid
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    cy += ((a[1] + b[1]) * (a[0] * b[1] - b[0] * a[1])) / (6 * A)
  }
  for (let i = 0; i <= N; i++) {
    const y = Math.min(y0 + ((y1 - y0) * i) / N, y1)
    const s = span(p, y)
    S.push([y, s[0], s[1]])
  }
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j <= N; j++) {
      const x0 = Math.max(S[i][1], S[j][1])
      const x1 = Math.min(S[i][2], S[j][2])
      const w = x1 - x0
      const h = S[j][0] - S[i][0]
      if (!(w > 0)) continue
      let sc =
        Math.min(soft(w), 3.6 * h) *
        Math.min(h, 0.6 * soft(w)) *
        Math.min(1, w / 132) *
        Math.min(1, h / 52)
      sc *= 1 - (0.5 * Math.abs((S[i][0] + S[j][0]) / 2 - cy)) / (y1 - y0) // stay near the visual middle
      if (sc > bs) {
        bs = sc
        best = { x: x0, y: S[i][0], w, h }
      }
    }
  return best || { x: p[0][0], y: p[0][1], w: 0, h: 0 }
}

function finish(polys: Point[][], w: number, h: number, gap: number): TileCell[] {
  return polys.map((p) => {
    const q = insetPane(p, w, h, gap)
    return { points: q, label: labelRect(q) }
  })
}

function memo<T>(fn: (k: number) => T): (k: number) => T {
  const c: Record<number, T> = {}
  return (k) => c[k] || (c[k] = fn(k))
}

// ---------- unit-square radial helpers. s in [0,1) runs clockwise from top-centre ----------
// Swept area from the centre is proportional to perimeter length, so equal s = equal area, and it
// stays equal under the scale to w x h.
function perim(s: number): Point {
  s = ((s % 1) + 1) % 1
  const t = s * 4 + 0.5
  const side = Math.floor(t) % 4
  const f = t - Math.floor(t)
  return side === 0 ? [f, 0] : side === 1 ? [1, f] : side === 2 ? [1 - f, 1] : [0, 1 - f]
}
const CORNER = [0.125, 0.375, 0.625, 0.875]
function arc(s0: number, s1: number): Point[] {
  // boundary points from s0 to s1 (s1 > s0), corners included
  const mid: number[] = []
  for (let k = -2; k <= 2; k++)
    for (let i = 0; i < 4; i++) {
      const c = CORNER[i] + k
      if (c > s0 + 1e-9 && c < s1 - 1e-9) mid.push(c)
    }
  return [s0, ...mid.sort((a, b) => a - b), s1].map(perim)
}

interface Sector {
  s0: number
  s1: number
  p: Point[]
}
// rotate so the cell owning the top-left corner (s = 0.875, i.e. -0.125) comes first
function topLeftFirst(list: Sector[]): Point[][] {
  let k = 0
  list.forEach((c, i) => {
    for (let t = -2; t <= 2; t++) {
      const v = -0.125 + t + 1e-6
      if (v >= c.s0 && v < c.s1) k = i
    }
  })
  return list
    .slice(k)
    .concat(list.slice(0, k))
    .map((c) => c.p)
}

// ---------- wedge: pie clipped to the pane (used by gem for n < 7) ----------
// phase = position of the first ray; picked by eye (n=2 slash, n=3 Mercedes Y, n=4 X)
const WEDGE_PHASE: Record<number, number> = {
  2: 0.06,
  3: 0.5,
  4: 0.125,
  5: 0,
  6: 0,
  7: 0,
  8: 0.0625,
  9: 0,
  10: 0.05
}
const wedgeUnit = memo((n: number): Point[][] => {
  if (n === 1)
    return [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1]
      ]
    ]
  const ph = WEDGE_PHASE[n] || 0
  const list: Sector[] = []
  for (let i = 0; i < n; i++) {
    const a = ph + i / n
    const b = ph + (i + 1) / n
    list.push({ s0: a, s1: b, p: clean(arc(a, b).concat([[0.5, 0.5]]), 1e-9) })
  }
  return topLeftFirst(list)
})

// ---------- gem: wedges with a centre facet once the points get too thin ----------
// Centre polygon vertices sit at fraction t along each ray; ring cell = wedge minus its chord triangle
// (always convex). Ray positions s and t are pre-solved numerically so all n areas
// match; they live in unit space, so they hold for every pane size.
const GEM: Record<number, { t: number; s: number[] }> = {
  7: { t: 0.4114307949, s: [0, 0.1640165552, 0.3359834448, 0.5, 0.6640165552, 0.8359834448, 1] },
  8: {
    t: 0.3743348373,
    s: [0.5, 0.6425158213, 0.7878860534, 0.927314884, 1.072685116, 1.2121139466, 1.3574841787, 1.5]
  },
  9: { t: 1 / 3, s: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1] }, // rays through the corners
  10: {
    t: 0.3270112691,
    s: [
      0.5, 0.6119741042, 0.7227287612, 0.8347028654, 0.9440129479, 1.0559870521, 1.1652971346,
      1.2772712388, 1.3880258958, 1.5
    ]
  }
}
function chordCell(a: number, b: number, t: number): Point[] {
  const A = perim(a)
  const B = perim(b)
  const q = (P: Point): Point => [0.5 + (P[0] - 0.5) * t, 0.5 + (P[1] - 0.5) * t]
  return arc(a, b).concat([q(B), q(A)])
}
const gemUnit = memo((n: number): Point[][] => {
  const m = n - 1
  const r = GEM[n]
  const t = r.t
  const list: Sector[] = []
  const centre: Point[] = []
  for (let i = 0; i < m; i++) {
    list.push({ s0: r.s[i], s1: r.s[i + 1], p: clean(chordCell(r.s[i], r.s[i + 1], t), 1e-9) })
    const P = perim(r.s[i])
    centre.push([0.5 + (P[0] - 0.5) * t, 0.5 + (P[1] - 0.5) * t])
  }
  return topLeftFirst(list).concat([clean(centre, 1e-9)])
})

// ---------- row engine: rows of cells with tilted row lines and slanted dividers ----------
// Row counts by pane shape. Row heights are proportional to the count, so areas stay equal.
type RowTable = Record<number, number[]>
type Shape = 'wide' | 'mid' | 'sq' | 'tall'
const ROWS: Record<Shape, RowTable> = {
  wide: {
    1: [1],
    2: [2],
    3: [3],
    4: [2, 2],
    5: [2, 3],
    6: [3, 3],
    7: [3, 4],
    8: [4, 4],
    9: [4, 5],
    10: [5, 5]
  },
  mid: {
    1: [1],
    2: [2],
    3: [1, 2],
    4: [2, 2],
    5: [2, 3],
    6: [3, 3],
    7: [2, 3, 2],
    8: [3, 2, 3],
    9: [3, 3, 3],
    10: [3, 4, 3]
  },
  sq: {
    1: [1],
    2: [2],
    3: [1, 2],
    4: [2, 2],
    5: [2, 1, 2],
    6: [2, 2, 2],
    7: [2, 3, 2],
    8: [3, 2, 3],
    9: [2, 2, 3, 2],
    10: [3, 2, 2, 3]
  },
  tall: {
    1: [1],
    2: [1, 1],
    3: [1, 1, 1],
    4: [1, 2, 1],
    5: [2, 1, 2],
    6: [2, 2, 2],
    7: [2, 2, 1, 2],
    8: [2, 2, 2, 2],
    9: [2, 2, 1, 2, 2],
    10: [2, 2, 2, 2, 2]
  }
}
function shape(w: number, h: number): Shape {
  const a = w / h
  return a > 1.6 ? 'wide' : a >= 1.1 ? 'mid' : a >= 0.75 ? 'sq' : 'tall'
}
function cutRows(
  rows: number[],
  w: number,
  h: number,
  tiltOf: (r: number, rows: number[], h: number) => number,
  slantOf: (r: number, i: number, m: number, rows: number[]) => number
): Point[][] {
  const n = rows.reduce((a, b) => a + b, 0)
  let done = 0
  const out: Point[][] = []
  const pane: Point[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h]
  ]
  const lines = rows.map((c, r): [number, number] => {
    // lower line of each row as [yLeft, yRight]
    done += c
    const y = (h * done) / n
    const d = r === rows.length - 1 ? 0 : tiltOf(r, rows, h)
    return [y - d, y + d]
  })
  rows.forEach((m, r) => {
    let band = pane
    if (r > 0) band = clipLine(band, [0, lines[r - 1][0]], [w, lines[r - 1][1]])
    if (r < rows.length - 1) band = clipLine(band, [w, lines[r][1]], [0, lines[r][0]])
    const want = Math.abs(area(band)) / m
    let yT = h
    let yB = 0
    band.forEach((p) => {
      yT = Math.min(yT, p[1])
      yB = Math.max(yB, p[1])
    })
    const yM = (yT + yB) / 2
    let rest = band
    const hh = (h * m) / n
    for (let i = 0; i < m - 1; i++) {
      const d = (slantOf(r, i, m, rows) * w) / 2 // top goes +d, bottom -d over the nominal row height
      let lo = -w
      let hi = 2 * w
      let x = 0
      let cell: Point[] = []
      for (let k = 0; k < 60; k++) {
        x = (lo + hi) / 2
        cell = clipLine(rest, [x + d, yM - hh / 2], [x - d, yM + hh / 2])
        if (Math.abs(area(cell)) < want) lo = x
        else hi = x
      }
      rest = clipLine(rest, [x - d, yM + hh / 2], [x + d, yM - hh / 2])
      out.push(clean(cell, 1e-7 * w))
    }
    out.push(clean(rest, 1e-7 * w))
  })
  return out
}

// ---------- shards: tilted rows, leaning dividers ----------
function shardsLayout(n: number, w: number, h: number, gap: number): TileCell[] {
  const rows = ROWS[shape(w, h)][n]
  const polys = cutRows(
    rows,
    w,
    h,
    (r, rs, H) => ((r % 2 ? -1 : 1) * H * 0.16) / Math.max(2, rs.length),
    (r, i, m, rs) =>
      ((((r + i) % 2 ? -0.55 : 1) * (m === 2 ? 0.36 : 0.3)) / m) * (rs.length === 1 ? 1.5 : 1)
  )
  return finish(polys, w, h, gap)
}

// ---------- peaks: strips of alternating triangles, corners absorbed by the end cells ----------
// A divider offset of 1/m gives true triangles in an equal-area strip (n=3: one big triangle + 2 flanks).
const PEAKS: Record<Shape, RowTable> = {
  wide: {
    1: [1],
    2: [2],
    3: [3],
    4: [4],
    5: [5],
    6: [3, 3],
    7: [3, 4],
    8: [4, 4],
    9: [4, 5],
    10: [5, 5]
  },
  mid: {
    1: [1],
    2: [2],
    3: [3],
    4: [2, 2],
    5: [2, 3],
    6: [3, 3],
    7: [3, 4],
    8: [4, 4],
    9: [3, 3, 3],
    10: [3, 4, 3]
  },
  sq: {
    1: [1],
    2: [2],
    3: [3],
    4: [2, 2],
    5: [2, 3],
    6: [3, 3],
    7: [2, 3, 2],
    8: [3, 2, 3],
    9: [3, 3, 3],
    10: [2, 3, 3, 2]
  },
  tall: Object.assign({}, ROWS.tall, { 9: [2, 2, 3, 2] })
}
function peaksLayout(n: number, w: number, h: number, gap: number): TileCell[] {
  const rows = PEAKS[shape(w, h)][n]
  const f = n === 3 ? 1 : n === 2 ? 0.5 : 0.82
  const polys = cutRows(
    rows,
    w,
    h,
    () => 0,
    (r, i, m) => (((r + i) % 2 ? -1 : 1) * f) / m
  )
  return finish(polys, w, h, gap)
}

// ---------- rows: plain rectangles, the gap is applied by the layout itself ----------
function buildRows(counts: number[], w: number, h: number, gap: number): TileCell[] {
  const cells: TileCell[] = []
  const free = h - gap * (counts.length - 1)
  // rows with more tiles get a little more height (sqrt of the count) so tile areas stay close
  const heights = counts.map((c) => Math.sqrt(c))
  const sum = heights.reduce((a, b) => a + b, 0)
  let acc = 0
  counts.forEach((c, r) => {
    // round edges, never sizes, so rows always sum exactly to h
    const y0 = Math.round((free * acc) / sum) + r * gap
    acc += heights[r]
    const y1 = r === counts.length - 1 ? h : Math.round((free * acc) / sum) + r * gap
    const freeW = w - gap * (c - 1)
    for (let i = 0; i < c; i++) {
      const x0 = Math.round((freeW * i) / c) + i * gap
      const x1 = i === c - 1 ? w : Math.round((freeW * (i + 1)) / c) + i * gap
      const pad = Math.max(8, Math.min(22, Math.min(x1 - x0, y1 - y0) * 0.08))
      // never let the padding eat the whole cell: label w and h stay >= 0 and inside it
      const padX = Math.max(0, Math.min(pad, (x1 - x0) / 2))
      const padY = Math.max(0, Math.min(pad, (y1 - y0) / 2))
      cells.push({
        points: [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1]
        ],
        label: { x: x0 + padX, y: y0 + padY, w: x1 - x0 - 2 * padX, h: y1 - y0 - 2 * padY }
      })
    }
  })
  return cells
}

// n over r rows, as even as possible, the wider rows at the bottom
function split(n: number, r: number): number[] {
  const base = Math.floor(n / r)
  const extra = n % r
  const out: number[] = []
  for (let i = 0; i < r; i++) out.push(base + (i >= r - extra ? 1 : 0))
  return out
}

// slightly wide tiles hold text best
const TARGET = 1.5

function bestRows(n: number, w: number, h: number, gap: number): number[] {
  let best: { cost: number; counts: number[] } | null = null
  for (let r = 1; r <= n; r++) {
    const counts = split(n, r)
    const th = (h - gap * (r - 1)) / r
    let cost = 0
    counts.forEach((c) => {
      const tw = (w - gap * (c - 1)) / c
      cost += c * Math.abs(Math.log(tw / th / TARGET))
    })
    if (!best || cost < best.cost - 1e-9) best = { cost, counts }
  }
  return (best as { counts: number[] }).counts
}

function rowsLayout(n: number, w: number, h: number, gap: number): TileCell[] {
  return buildRows(bestRows(n, w, h, gap), w, h, gap)
}

// ---------- public entry ----------
export function layoutTiles(
  key: LayoutKey,
  n: number,
  w: number,
  h: number,
  gap: number
): TileCell[] {
  if (!isLayoutKey(key)) return []
  if (!Number.isFinite(n) || !Number.isFinite(w) || !Number.isFinite(h)) return []
  if (w < MIN_SIDE || h < MIN_SIDE) return []
  const count = Math.min(MAX_TILES, Math.round(n))
  if (count < 1) return []
  const g = Number.isFinite(gap) && gap > 0 ? gap : 0
  switch (key) {
    case 'gem':
      return finish(
        (count < 7 ? wedgeUnit(count) : gemUnit(count)).map((p) => scale(p, w, h)),
        w,
        h,
        g
      )
    case 'peaks':
      return peaksLayout(count, w, h, g)
    case 'shards':
      return shardsLayout(count, w, h, g)
    case 'rows':
      return rowsLayout(count, w, h, g)
  }
}

// ---------- drawing helpers ----------

// convex polygon moved inward by d, by half-plane clipping
export function insetPolygon(points: Point[], d: number): Point[] {
  const s = area(points) > 0 ? 1 : -1
  let out = points
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const L = Math.hypot(dx, dy)
    if (L < 0.01) continue
    const nx = (-dy / L) * s
    const ny = (dx / L) * s
    const f = (p: Point): number => (p[0] - a[0]) * nx + (p[1] - a[1]) * ny - d
    const res: Point[] = []
    for (let j = 0; j < out.length; j++) {
      const p = out[j]
      const q = out[(j + 1) % out.length]
      const fp = f(p)
      const fq = f(q)
      if (fp >= 0) res.push(p)
      if (fp >= 0 !== fq >= 0) {
        const t = fp / (fp - fq)
        res.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
      }
    }
    out = res
    if (out.length < 3) return [...points]
  }
  return out
}

function insidePolygon(p: Point[], x: number, y: number): boolean {
  const s = area(p) > 0 ? 1 : -1
  return p.every((a, i) => {
    const b = p[(i + 1) % p.length]
    return ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) * s >= -0.01
  })
}

// Layouts may return labels that touch the cell edge. Pull each offending corner in until the rectangle
// clears the applied ring (9 px), so badges and buttons are never cut by the clip or covered by the ring.
export function safeLabel(label: TileCell['label'], points: Point[]): TileCell['label'] {
  const Q = insetPolygon(points, 9)
  let x0 = label.x
  let y0 = label.y
  let x1 = label.x + label.w
  let y1 = label.y + label.h
  for (let i = 0; i < 400; i++) {
    const tl = !insidePolygon(Q, x0, y0)
    const tr = !insidePolygon(Q, x1, y0)
    const bl = !insidePolygon(Q, x0, y1)
    const br = !insidePolygon(Q, x1, y1)
    if (!(tl || tr || bl || br) || x1 - x0 < 10 || y1 - y0 < 10) break
    if (tl || bl) x0++
    if (tr || br) x1--
    if (tl || tr) y0 += 0.5
    if (bl || br) y1 -= 0.5
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function roundedPath(points: Point[], radius: number): string {
  let d = ''
  const n = points.length
  if (n === 0) return ''
  for (let i = 0; i < n; i++) {
    const p = points[i]
    const a = points[(i + n - 1) % n]
    const b = points[(i + 1) % n]
    const la = Math.hypot(a[0] - p[0], a[1] - p[1])
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1])
    if (la < 0.5 || lb < 0.5) {
      d += (d ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)
      continue
    }
    const ua = [(a[0] - p[0]) / la, (a[1] - p[1]) / la]
    const ub = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb]
    const th = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1])))
    const t = Math.min(radius / Math.tan(th / 2), la * 0.4, lb * 0.4)
    const f = (u: number[]): string =>
      (p[0] + u[0] * t).toFixed(2) + ' ' + (p[1] + u[1] * t).toFixed(2)
    d += (d ? 'L' : 'M') + f(ua) + 'Q' + p[0].toFixed(2) + ' ' + p[1].toFixed(2) + ' ' + f(ub)
  }
  return d + 'Z'
}
