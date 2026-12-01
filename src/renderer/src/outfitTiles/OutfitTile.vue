<script setup lang="ts">
// One tile: the apply button, its label and the action buttons.
import { computed, ref, watch } from 'vue'
import TileIcon from './TileIcon.vue'
import type { TilePlan } from './tilePlan'
import type { ArmAction, TileAction } from './types'
import type { PressWatch } from './usePress'

const props = defineProps<{
  // id and uqid: a tile keeps its element when only the uqid changes
  pressKey: string
  press: PressWatch
  name: string
  nsfw: boolean
  plan: TilePlan
  skin: string
  // number key of this tile, '' when number keys are off
  digit: string
  applied: boolean
  busy: boolean
  deleting: boolean
  armed: ArmAction | null
  hovered: boolean
  // the one tile of the page that Tab reaches
  tabbable: boolean
  lowPerformance: boolean
}>()

const emit = defineEmits<{
  // pressed: whether the mouse button went down at a moment when this was allowed; null for a key
  apply: [pressed: boolean | null]
  action: [action: TileAction, from: HTMLElement, byKeyboard: boolean, pressedAt: number]
  menu: [x: number, y: number, from: HTMLElement, byKeyboard: boolean]
  hover: [on: boolean]
  focus: [on: boolean]
}>()

const GUARD = 250 // ms the action buttons ignore clicks after they appear

const TIPS: Record<TileAction | 'more', string> = {
  color: 'Tile color',
  copy: 'Copy share code',
  update: 'Update with current avatar settings',
  delete: 'Delete outfit',
  more: 'More actions'
}
const SURE: Record<ArmAction, string> = { update: 'Overwrite?', delete: 'Delete?' }
const ALL = ['color', 'copy', 'update', 'delete'] as const

const buttons = computed<readonly (TileAction | 'more')[]>(() =>
  props.plan.actions === 'all' ? ALL : props.plan.actions === 'menu' ? ['more'] : []
)

// ---------- when the buttons are up, and since when ----------
const keyboard = ref(false)
const shown = computed(
  () => props.hovered || keyboard.value || props.armed !== null || props.lowPerformance
)
let since = Infinity
let badPress = false
watch(
  // a tile that changes shape moves its buttons, and another outfit has other ones: both count as appearing
  [
    shown,
    () => props.plan.labelStyle + props.plan.boxStyle + props.plan.actions,
    () => props.pressKey
  ],
  () => {
    since = shown.value ? performance.now() : Infinity
  },
  { immediate: true, flush: 'sync' }
)
const ready = (): boolean => performance.now() - since >= GUARD

function setHover(on: boolean, e: MouseEvent): void {
  // with no button down, a press that ended out of sight is over
  if (!on && e.buttons === 0) props.press.drop()
  // entered twice with no leave in between: the buttons count as new again
  if (on && props.hovered) since = performance.now()
  emit('hover', on)
}

function onFocusIn(e: FocusEvent): void {
  const el = e.target as HTMLElement
  keyboard.value = el.matches(':focus-visible')
  emit('focus', keyboard.value && el.classList.contains('ot-tile__hit'))
}

function onFocusOut(e: FocusEvent): void {
  emit('focus', false)
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null))
    keyboard.value = false
}

// The pointer never takes the focus: a later Space or Enter must not apply the tile that was clicked
// last, and the arrow keys keep turning pages.
function keepFocusAway(e: MouseEvent): void {
  e.preventDefault()
  const el = document.activeElement
  if (el instanceof HTMLElement && el !== document.body) el.blur()
}

// ---------- apply ----------
function onHitClick(e: MouseEvent): void {
  const p = props.press.take(e)
  if (p) emit('apply', p.allowed)
}

// Enter and Space are handled here, not by the button itself, so a held key applies only once
function onHitKey(e: KeyboardEvent): void {
  if (e.key !== 'Enter' && e.key !== ' ') return
  e.preventDefault()
  if (e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
  emit('apply', null)
}

// ---------- actions ----------
function onActDown(e: MouseEvent): void {
  keepFocusAway(e)
  badPress = !ready()
}

function onAct(a: TileAction | 'more', e: MouseEvent): void {
  // a click aimed at the tile can land on a button that has just appeared: swallow it
  // (a click with no press, from a keyboard or a screen reader, has no bad press either)
  const bad = (badPress && e.detail > 0) || !ready()
  badPress = false
  const p = props.press.take(e)
  if (bad || !p) return
  const el = e.currentTarget as HTMLElement
  const byKeyboard = document.activeElement === el
  if (a === 'more') {
    const r = el.getBoundingClientRect()
    emit('menu', r.left, r.bottom + 4, el, byKeyboard)
  } else emit('action', a, el, byKeyboard, p.at)
}

const armedOn = (a: TileAction | 'more'): boolean => props.armed !== null && a === props.armed

// what the aria attributes say ("applied" is aria-pressed) is hidden in the visible label
const label = computed(() => 'Apply ' + props.name + (props.nsfw ? ', NSFW' : ''))
</script>

<template>
  <li
    class="ot-tile"
    :class="{
      'ot-tile--hover': hovered,
      'ot-tile--shown': shown,
      'ot-tile--busy': busy,
      'ot-tile--deleting': deleting
    }"
    :style="plan.boxStyle + skin"
    @mouseenter="setHover(true, $event)"
    @mouseleave="setHover(false, $event)"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <button
      type="button"
      class="ot-tile__hit"
      :data-press="'tile:' + pressKey"
      :tabindex="tabbable ? 0 : -1"
      :title="'Apply ' + name"
      :aria-label="label"
      :aria-pressed="applied"
      :aria-busy="busy"
      :aria-keyshortcuts="digit || undefined"
      @mousedown="keepFocusAway"
      @click="onHitClick"
      @keydown="onHitKey"
      @keyup.space.prevent
    >
      <span class="ot-tile__face" :style="plan.faceStyle" />
    </button>
    <div class="ot-tile__label" :class="plan.labelClass" :style="plan.labelStyle">
      <div class="ot-tile__meta">
        <span v-if="digit" class="ot-tile__key" aria-hidden="true">{{ digit }}</span>
        <span v-if="nsfw" class="ot-tile__nsfw" title="NSFW" aria-hidden="true"
          ><span class="ot-tile__word">NSFW</span></span
        >
        <span v-if="busy" class="ot-tile__state ot-tile__state--sending"
          >…<span class="ot-tile__word"> Sending</span></span
        >
        <span v-else-if="applied" class="ot-tile__state" aria-hidden="true"
          >✓<span class="ot-tile__word"> Applied</span></span
        >
      </div>
      <div class="ot-tile__namebox" aria-hidden="true">
        <span class="ot-tile__name" dir="auto" :style="plan.nameStyle">{{ name }}</span>
      </div>
      <div v-if="buttons.length" class="ot-tile__acts">
        <button
          v-for="a in buttons"
          :key="a"
          type="button"
          class="ot-tile__act"
          :class="{ 'ot-tile__act--armed': armedOn(a) }"
          :data-a="a"
          :data-press="'act:' + a + ':' + pressKey"
          :tabindex="tabbable ? 0 : -1"
          :title="armedOn(a) ? 'Click again to confirm' : TIPS[a]"
          :aria-label="(armedOn(a) ? 'Confirm: ' : '') + TIPS[a] + ', ' + name"
          :aria-haspopup="a === 'more' || a === 'color' ? 'dialog' : undefined"
          @mousedown="onActDown"
          @click.stop="onAct(a, $event)"
        >
          <TileIcon :name="armedOn(a) ? 'sure' : a" />
        </button>
        <!-- beside the buttons, not in them: an armed button must not grow over its neighbours -->
        <span
          v-if="armed && plan.actions === 'all'"
          class="ot-tile__sure"
          aria-hidden="true"
          @mousedown="keepFocusAway"
          >{{ SURE[armed] }}</span
        >
      </div>
    </div>
  </li>
</template>
