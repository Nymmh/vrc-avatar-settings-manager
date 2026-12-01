<script setup lang="ts">
// A box over the pane: kept inside it, takes the focus when it opens and keeps Tab inside.
import { nextTick, onMounted, ref, watch } from 'vue'

const props = defineProps<{
  x: number
  y: number
  label: string
  // pane size, to move back inside when it changes
  paneW: number
  paneH: number
}>()

const el = ref<HTMLElement | null>(null)
const left = ref(props.x)
const top = ref(props.y)

function place(): void {
  const box = el.value
  const pane = box?.parentElement
  if (!box || !pane) return
  const fit = (want: number, room: number, size: number): number =>
    Math.round(Math.max(8, Math.min(want, room - size - 8)))
  left.value = fit(props.x, pane.clientWidth, box.offsetWidth)
  top.value = fit(props.y, pane.clientHeight, box.offsetHeight)
}

onMounted(() => {
  place()
  el.value?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
})
watch([() => props.x, () => props.y, () => props.paneW, () => props.paneH], () => nextTick(place))

function onTab(e: KeyboardEvent): void {
  const list = [...(el.value?.querySelectorAll<HTMLElement>('button, input') ?? [])]
  const first = list[0]
  const last = list[list.length - 1]
  const at = document.activeElement
  // the box itself has the focus after a click on its title
  if (at === el.value || at === (e.shiftKey ? first : last)) {
    e.preventDefault()
    ;(e.shiftKey ? last : first)?.focus()
  }
}
</script>

<template>
  <div
    ref="el"
    class="ot-pop"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    :aria-label="label"
    :style="{ left: left + 'px', top: top + 'px' }"
    @keydown.tab="onTab"
    @contextmenu.prevent
  >
    <slot />
  </div>
</template>
