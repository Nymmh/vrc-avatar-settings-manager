// Size of the tile area. The pane stays mounted while hidden and then measures 0x0: the last good size is
// kept, so the tiles are still right when it comes back. A pane that can be seen but is too small is not
// that: its last good tiles would lie where nobody expects them.
import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue'

export interface PaneSize {
  w: number
  h: number
}

// layoutTiles draws nothing below this
const MIN = 80

export function usePaneSize(
  el: Ref<HTMLElement | null>,
  given: () => PaneSize | undefined
): { size: ShallowRef<PaneSize | null>; visible: Ref<boolean>; tooSmall: Ref<boolean> } {
  const size = shallowRef<PaneSize | null>(null)
  const visible = ref(false)
  const tooSmall = ref(false)
  let observer: ResizeObserver | null = null

  function take(s: PaneSize | undefined): void {
    const sane = s && Number.isFinite(s.w) && Number.isFinite(s.h) ? s : null
    const good = !!sane && sane.w >= MIN && sane.h >= MIN
    if (good && (sane.w !== size.value?.w || sane.h !== size.value?.h))
      size.value = { w: sane.w, h: sane.h }
    // hidden: what was known stays, whatever it measures
    if (good) tooSmall.value = false
    else if (sane && el.value?.checkVisibility()) tooSmall.value = true
    visible.value = good
  }

  watch(given, take, { immediate: true, flush: 'sync' })

  function read(): void {
    if (el.value) take({ w: el.value.clientWidth, h: el.value.clientHeight })
  }

  onMounted(() => {
    take(given()) // now there is something to see
    if (given() || !el.value) return
    read()
    observer = new ResizeObserver(read)
    observer.observe(el.value)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
  })

  return { size, visible, tooSmall }
}
