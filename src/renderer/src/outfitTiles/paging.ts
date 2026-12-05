// Paging for the outfit tiles. Pages are as even as possible (21 at 10 per page is 7/7/7),
// so the last page is never a lonely tile.

export const DEFAULT_PER_PAGE = 6

export function clampPerPage(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) return DEFAULT_PER_PAGE
  return Math.min(10, Math.max(1, v))
}

function safeTotal(total: number): number {
  return Number.isFinite(total) && total > 0 ? Math.floor(total) : 0
}

export function pageCount(total: number, perPage: number): number {
  return Math.max(1, Math.ceil(safeTotal(total) / clampPerPage(perPage)))
}

export function clampPage(page: number, total: number, perPage: number): number {
  if (!Number.isFinite(page)) return 0
  return Math.min(pageCount(total, perPage) - 1, Math.max(0, Math.floor(page)))
}

function startOf(p: number, total: number, count: number): number {
  const base = Math.floor(total / count)
  return p * base + Math.min(p, total % count)
}

export function pageRange(
  page: number,
  total: number,
  perPage: number
): { start: number; end: number } {
  const t = safeTotal(total)
  const count = pageCount(t, perPage)
  const p = clampPage(page, t, perPage)
  return { start: startOf(p, t, count), end: startOf(p + 1, t, count) }
}

export function pageOf(index: number, total: number, perPage: number): number {
  const t = safeTotal(total)
  if (!Number.isFinite(index) || t === 0) return 0
  const i = Math.min(t - 1, Math.max(0, Math.floor(index)))
  const count = pageCount(t, perPage)
  let p = count - 1
  while (p > 0 && startOf(p, t, count) > i) p--
  return p
}
