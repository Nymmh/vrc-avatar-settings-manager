// Which thing on screen the mouse button (or Enter, or Space) went down on, and whether it was allowed to do
// anything at that moment. A click only counts together with the press it ends: by the time of the release
// a menu may have closed, an apply may have finished or the list may have moved.
import { onBeforeUnmount, onMounted } from 'vue'

export interface Press {
  // value of the data-press attribute of the thing pressed
  owner: string
  at: number
  allowed: boolean
}

export interface PressWatch {
  // the press that ends in this click, or null when the click must not count
  take: (e: MouseEvent) => Press | null
  // forget a press that ended out of sight
  drop: () => void
  // the running series of clicks has done its work: what is left of it must not count
  spend: () => void
}

function ownerOf(target: EventTarget | null): string {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-press]') : null
  return el?.dataset.press ?? ''
}

// the longest double-click: a second press later than this is a click of its own, whatever the system counts
const SERIES = 500

export function usePress(allowed: (owner: string) => boolean): PressWatch {
  let press: Press | null = null
  let pressedKey: Press | null = null
  // where the running series of clicks (double-click, triple-click) began, and when its first click ended
  let series = ''
  let seriesAt = -Infinity
  let firstOfSeries = false

  function onDown(e: MouseEvent): void {
    const owner = ownerOf(e.target)
    const at = performance.now()
    firstOfSeries = e.detail <= 1 || at - seriesAt > SERIES
    if (firstOfSeries) {
      series = owner
      seriesAt = at
    }
    pressedKey = null
    press = owner && e.button === 0 ? { owner, at, allowed: allowed(owner) } : null
  }

  function onUp(e: MouseEvent): void {
    if (firstOfSeries) seriesAt = performance.now()
    firstOfSeries = false
    if (press && ownerOf(e.target) !== press.owner) press = null
  }

  function onKey(e: KeyboardEvent): void {
    if (e.repeat) return
    const owner = e.key === 'Enter' || e.key === ' ' ? ownerOf(e.target) : ''
    pressedKey = owner ? { owner, at: performance.now(), allowed: true } : null
  }

  function take(e: MouseEvent): Press | null {
    const owner = ownerOf(e.currentTarget)
    const p = e.detail > 0 ? press : pressedKey
    press = pressedKey = null
    if (e.detail === 0)
      // keyboard or screen reader; the latter presses nothing first
      return p?.owner === owner ? p : { owner, at: performance.now(), allowed: true }
    if (!p || p.owner !== owner) return null
    // the second click of a double-click that began on something else
    return e.detail > 1 && series !== owner ? null : p
  }

  onMounted(() => {
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('keydown', onKey, true)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('mousedown', onDown, true)
    window.removeEventListener('mouseup', onUp, true)
    window.removeEventListener('keydown', onKey, true)
  })

  return {
    take,
    drop: () => {
      press = null
    },
    spend: () => {
      series = ''
      seriesAt = performance.now()
    }
  }
}
