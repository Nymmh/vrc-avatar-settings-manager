<script setup lang="ts">
import { ref } from 'vue'
import TileThumb from './TileThumb.vue'
import { LAYOUT_LABELS, type LayoutKey } from './layouts'

const props = defineProps<{
  count: string
  search: string
  perPage: number
  layout: LayoutKey
  // what the layout picture shows
  thumbCount: number
  paneW: number
  paneH: number
  pickerOpen: boolean
}>()

const emit = defineEmits<{
  'update:search': [text: string]
  enter: []
  escape: []
  down: []
  perPage: [value: number]
  stepWheel: [e: WheelEvent]
  layouts: [from: HTMLElement]
}>()

const field = ref<HTMLInputElement | null>(null)
const layoutButton = ref<HTMLElement | null>(null)

function focusSearch(): void {
  field.value?.focus()
}

function clear(): void {
  emit('update:search', '')
  focusSearch()
}

function onKey(e: KeyboardEvent): void {
  if (e.isComposing) return // Enter and Escape belong to the input method
  if (e.key === 'Escape') {
    emit('update:search', '')
    emit('escape')
    field.value?.blur()
  } else if (e.key === 'Enter') {
    if (!e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) emit('enter')
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    emit('down')
  } else return
  e.stopPropagation()
}

defineExpose({ focusSearch })
</script>

<template>
  <div class="ot-header">
    <h2 class="ot-header__title">Outfits</h2>
    <span class="ot-header__count">{{ count }}</span>
    <div class="ot-header__searchbox">
      <input
        ref="field"
        class="ot-header__search"
        type="text"
        placeholder="Search…"
        spellcheck="false"
        autocomplete="off"
        aria-label="Search outfits"
        :value="search"
        @input="emit('update:search', ($event.target as HTMLInputElement).value)"
        @keydown="onKey"
      />
      <button
        v-if="search"
        type="button"
        class="ot-header__clear"
        aria-label="Clear search"
        @click="clear"
      >
        ×
      </button>
    </div>
    <div
      class="ot-header__step"
      role="group"
      aria-label="Outfits per page"
      @wheel="emit('stepWheel', $event)"
    >
      <button
        type="button"
        class="ot-ctl ot-header__minus"
        aria-label="Fewer per page"
        :disabled="perPage <= 1"
        @click="emit('perPage', props.perPage - 1)"
      >
        −
      </button>
      <output class="ot-header__per">{{ perPage }}<small>per page</small></output>
      <button
        type="button"
        class="ot-ctl ot-header__plus"
        aria-label="More per page"
        :disabled="perPage >= 10"
        @click="emit('perPage', props.perPage + 1)"
      >
        +
      </button>
    </div>
    <button
      ref="layoutButton"
      type="button"
      class="ot-ctl ot-header__layout"
      aria-haspopup="dialog"
      :aria-expanded="pickerOpen"
      :aria-label="'Tile arrangement: ' + LAYOUT_LABELS[layout]"
      title="Tile arrangement"
      @click="layoutButton && emit('layouts', layoutButton)"
    >
      <TileThumb :layout="layout" :count="thumbCount" :w="paneW" :h="paneH" />
      <b>{{ LAYOUT_LABELS[layout] }}</b>
      <span aria-hidden="true">▾</span>
    </button>
  </div>
</template>
