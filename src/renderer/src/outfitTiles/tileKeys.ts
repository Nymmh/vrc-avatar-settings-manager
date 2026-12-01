// Which key presses mean something to the tiles. Everything doubtful is null: a digit meant for a text
// field must never put an outfit on.

export type TileKeyAction =
  | { type: 'apply'; index: number }
  | { type: 'page'; delta: 1 | -1 }
  | null

const TYPING =
  'input, textarea, select, [contenteditable], [role=textbox], [role=listbox], [role=combobox], ' +
  '[role=spinbutton], [role=menu], [role=dialog]'

// true for a fresh, plain key press that is not going into a field, menu or dialog
export function isPlainKey(e: KeyboardEvent): boolean {
  if (e.repeat || e.isComposing || e.defaultPrevented) return false
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false
  // the target can also be the window or the document, which have no closest()
  return !(e.target instanceof Element && e.target.closest(TYPING))
}

export function tileKeyAction(
  e: KeyboardEvent,
  opts: { active: boolean; numberKeys: boolean; menuOpen: boolean }
): TileKeyAction {
  if (!opts.active || opts.menuOpen || !isPlainKey(e)) return null
  if (e.key === 'ArrowRight') return { type: 'page', delta: 1 }
  if (e.key === 'ArrowLeft') return { type: 'page', delta: -1 }
  if (opts.numberKeys && /^[0-9]$/.test(e.key))
    return { type: 'apply', index: e.key === '0' ? 9 : Number(e.key) - 1 }
  return null
}
