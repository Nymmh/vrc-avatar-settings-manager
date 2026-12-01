<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PRESET_COLORS, isHexColor, tileSkin } from './contrast'
import type { PressWatch } from './usePress'

// `pick` is a decision; `preview` is the native picker being dragged, which fires on every move
const props = defineProps<{
  name: string
  color: string | null
  // left out in tests of the picker alone
  press?: PressWatch
}>()
const emit = defineEmits<{ pick: [color: string | null]; preview: [color: string] }>()

const PRESET_NAMES = [
  'Rose',
  'Coral',
  'Amber',
  'Yellow',
  'Lime',
  'Green',
  'Teal',
  'Sky',
  'Indigo',
  'Violet',
  'Orchid',
  'Brown',
  'Slate',
  'Black',
  'White'
]

const swatches = computed(() =>
  PRESET_COLORS.map((color, i) => {
    const skin = tileSkin(color)
    return {
      color,
      label: ((PRESET_NAMES[i] ?? '') + ' ' + color).trim(),
      style: `background:${skin.bg} ${color};color:${skin.ink};`,
      on: props.color?.toLowerCase() === color
    }
  })
)
// the swatch that takes the focus when the picker opens
const focusIndex = computed(() =>
  Math.max(
    0,
    swatches.value.findIndex((s) => s.on)
  )
)

// not for the second click of the double-click that opened the picker
function choose(color: string | null, e: MouseEvent): void {
  if (!props.press || props.press.take(e)) emit('pick', color)
}

function parse(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())
  if (!m) return null
  const hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1]
  return '#' + hex.toLowerCase()
}

const text = ref(props.color ?? '')
const bad = ref(false)

watch(
  () => props.color,
  (color) => {
    // do not rewrite what is being typed when it already says the same
    if (parse(text.value) !== color) text.value = color ?? ''
    bad.value = false
  }
)

function onType(e: Event): void {
  text.value = (e.target as HTMLInputElement).value
  const color = parse(text.value)
  bad.value = !color && text.value.trim() !== ''
  // three digits may be the start of six: those wait for Enter or blur
  if (color && text.value.trim().replace('#', '').length === 6) emit('pick', color)
}

function onDone(): void {
  const color = parse(text.value)
  if (color && color !== props.color?.toLowerCase()) emit('pick', color)
}

function onNative(e: Event, done: boolean): void {
  const color = (e.target as HTMLInputElement).value.toLowerCase()
  if (!isHexColor(color)) return
  if (done) emit('pick', color)
  else emit('preview', color)
}
</script>

<template>
  <div class="ot-color">
    <h3 class="ot-pop__title" dir="auto">Color: {{ name }}</h3>
    <div class="ot-color__swatches">
      <button
        v-for="(s, i) in swatches"
        :key="s.color"
        type="button"
        class="ot-color__swatch"
        :style="s.style"
        :aria-label="s.label"
        :aria-pressed="s.on"
        :title="s.label"
        :data-autofocus="i === focusIndex ? '' : undefined"
        :data-press="'swatch:' + s.color"
        @click="choose(s.color, $event)"
      >
        Aa
      </button>
    </div>
    <div class="ot-color__row">
      <input
        type="color"
        class="ot-color__native"
        aria-label="Custom color"
        :value="isHexColor(color) ? color : '#2f5a91'"
        @input="onNative($event, false)"
        @change="onNative($event, true)"
      />
      <input
        type="text"
        class="ot-color__hex"
        :class="{ 'ot-color__hex--bad': bad }"
        maxlength="7"
        spellcheck="false"
        autocomplete="off"
        placeholder="#rrggbb"
        aria-label="Hex color"
        :aria-invalid="bad"
        :value="text"
        @input="onType"
        @change="onDone"
        @keydown.enter="onDone"
      />
      <button
        type="button"
        class="ot-ctl ot-color__reset"
        data-press="swatch:"
        @click="choose(null, $event)"
      >
        Default
      </button>
    </div>
  </div>
</template>
