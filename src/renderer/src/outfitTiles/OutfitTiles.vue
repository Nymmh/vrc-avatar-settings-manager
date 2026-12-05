<script setup lang="ts">
// Saved outfits as tiles that fill the pane. Props in, events out: the parent owns the settings and knows
// what is in flight. Nothing here may put an outfit on by accident.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import OutfitTile from './OutfitTile.vue'
import TileColorPicker from './TileColorPicker.vue'
import TileEmpty from './TileEmpty.vue'
import TileHeader from './TileHeader.vue'
import TileLayoutPicker from './TileLayoutPicker.vue'
import TileMenu from './TileMenu.vue'
import TilePager from './TilePager.vue'
import TilePopover from './TilePopover.vue'
import TileRings from './TileRings.vue'
import { canvasMeasure, displayName, estimateWidth } from './fitText'
import { isLayoutKey, layoutTiles, type LayoutKey } from './layouts'
import { clampPage, clampPerPage, pageCount, pageOf, pageRange } from './paging'
import { isPlainKey, tileKeyAction } from './tileKeys'
import { TILE_GAP, colorOf, neighbour, planTile, skinStyle } from './tilePlan'
import { useArmed } from './useArmed'
import { usePaneSize } from './usePaneSize'
import { usePress } from './usePress'
import { createWheelGate, wheelPixels } from './wheelGate'
import type { ArmAction, TileAction, TileOutfit } from './types'

const props = defineProps<{
  outfits: TileOutfit[]
  appliedId: number | null
  applyingId: number | null
  deletingId: number | null
  layout: LayoutKey
  perPage: number
  colors: Record<string, string>
  // false: no number and no arrow keys (pane hidden, dialog in flight)
  keysActive: boolean
  // false: only the number keys are off
  numberKeys: boolean
  lowPerformance: boolean
  // size of the tile area; measured when left out
  paneSize?: { w: number; h: number }
}>()

const emit = defineEmits<{
  apply: [outfit: TileOutfit]
  copy: [outfit: TileOutfit]
  update: [outfit: TileOutfit]
  delete: [outfit: TileOutfit]
  color: [outfit: TileOutfit, color: string | null]
  'update:layout': [layout: LayoutKey]
  'update:perPage': [perPage: number]
}>()

const root = ref<HTMLElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const header = ref<InstanceType<typeof TileHeader> | null>(null)

// ---------- list and pages ----------
const search = ref('')
const page = ref(0)
const layoutKey = computed<LayoutKey>(() => (isLayoutKey(props.layout) ? props.layout : 'gem'))
const per = computed(() => clampPerPage(props.perPage))
const query = computed(() => search.value.trim().toLowerCase())
const matches = computed(() =>
  query.value
    ? props.outfits.filter((o) => displayName(o.name).toLowerCase().includes(query.value))
    : props.outfits
)
const total = computed(() => matches.value.length)
const pages = computed(() => pageCount(total.value, per.value))
// always a page that exists, also in the render right after the list shrank
const current = computed(() => clampPage(page.value, total.value, per.value))
const items = computed(() => {
  const r = pageRange(current.value, total.value, per.value)
  return matches.value.slice(r.start, r.end)
})

watch([per, layoutKey], () => rest()) // moves the tiles, also when they stay the same ones

watch([per, total], ([nowPer, nowTotal], [oldPer]) => {
  // another number per page keeps the first visible outfit on screen
  if (nowPer !== oldPer)
    page.value = pageOf(pageRange(page.value, nowTotal, oldPer).start, nowTotal, nowPer)
  page.value = clampPage(page.value, nowTotal, nowPer)
})

const appliedPage = computed(() => {
  const i = matches.value.findIndex((o) => o.id === props.appliedId)
  return i < 0 ? -1 : pageOf(i, total.value, per.value)
})
const count = computed(() =>
  query.value ? `${total.value} of ${props.outfits.length}` : String(props.outfits.length)
)
const range = computed(() => {
  const r = pageRange(current.value, total.value, per.value)
  return (r.end - r.start === 1 ? r.end : r.start + 1 + '–' + r.end) + ' of ' + String(total.value)
})

// ---------- tiles ----------
const { size, visible, tooSmall } = usePaneSize(stage, () => props.paneSize)
const measure = shallowRef(estimateWidth)

const plans = computed(() => {
  const s = size.value
  if (!s || tooSmall.value) return []
  const cells = layoutTiles(layoutKey.value, items.value.length, s.w, s.h, TILE_GAP)
  return items.value.slice(0, cells.length).map((outfit, i) => {
    const name = displayName(outfit.name)
    const plan = planTile(cells[i], name, !!outfit.nsfw, measure.value)
    return { id: outfit.id, outfit, name, plan, digit: String((i + 1) % 10) }
  })
})

// a color being dragged in the native picker: shown on its tile, not decided yet
const preview = shallowRef<{ uqid: string; color: string } | null>(null)

function colorFor(o: TileOutfit): string | null {
  return preview.value?.uqid === o.uqid ? preview.value.color : colorOf(props.colors, o.uqid)
}

const hoverId = ref<number | null>(null)
const focusId = ref<number | null>(null)
const rovingId = ref<number | null>(null)
const tabbableId = computed(() =>
  plans.value.some((p) => p.id === rovingId.value) ? rovingId.value : plans.value[0]?.id
)

function onTileFocus(id: number, on: boolean): void {
  rovingId.value = id
  focusId.value = on ? id : null
}

async function focusTile(id: number | undefined): Promise<void> {
  if (id === undefined) return
  rovingId.value = id
  await nextTick()
  root.value?.querySelector<HTMLElement>(`.ot-tile[data-id="${id}"] .ot-tile__hit`)?.focus()
}

// ---------- applying ----------
const { armed, confirm, disarm } = useArmed()

function apply(o: TileOutfit): void {
  // one at a time, nothing is queued; an open popover swallows everything
  if (props.applyingId != null || pop.value || o.id === props.deletingId) return
  disarm()
  emit('apply', o)
}

// Clicks rest a moment after anything uncovered or changed the tiles: a double-click on a menu entry, beside
// a menu or on a page button ends on the tile that was under it, and a list pushed by the app puts another
// outfit under the pointer. Keys rest only for what the user did not do (a pushed list, the pane coming back).
const REST = 300
let restUntil = -Infinity
let keysRestUntil = -Infinity
function rest(keysToo = false): void {
  restUntil = performance.now() + REST
  if (keysToo) keysRestUntil = restUntil
}
const clicksRest = (): boolean => performance.now() < restUntil
const keysRest = (): boolean => performance.now() < keysRestUntil

const keyOf = (o: TileOutfit): string => o.id + ':' + o.uqid
const press = usePress((owner) => {
  const a = armed.value
  // a press begun while its tile asks "Delete?" never applies, also when the question is gone by the release
  if (a && owner === `tile:${a.id}:${a.uqid}`) return false
  return !clicksRest() && !pop.value && props.applyingId == null
})

// pressed: was it allowed when the button went down; null for Enter or Space
function tileApply(o: TileOutfit, pressed: boolean | null): void {
  if (pressed !== null && armedOn(o)) {
    // a click on an armed tile takes the question back, and a double-click does no more than that
    disarm()
    press.spend()
  } else if (pressed === null ? !keysRest() : pressed && !clicksRest()) apply(o)
}

// the words beside the buttons go away: what they covered must not take the click meant for them
watch(
  armed,
  (now, old) => {
    if (old && (now?.id !== old.id || now.uqid !== old.uqid)) rest()
  },
  { flush: 'sync' }
)

// page turns, searches and pushed lists all end here; the same outfits pushed again are no change
watch(
  [() => items.value.map(keyOf).join('\n'), () => props.outfits.map(keyOf).join('\n')],
  ([shown, list], [oldShown, oldList]) => {
    if (shown !== oldShown) rest(list !== oldList)
  }
)
watch(visible, (on) => {
  if (on) rest(true)
})
watch(tooSmall, (on) => {
  if (!on) return
  dismiss()
  hoverId.value = focusId.value = null
})

function armedOn(o: TileOutfit): ArmAction | null {
  const a = armed.value
  return a && a.id === o.id && a.uqid === o.uqid ? a.action : null
}

function act(
  action: TileAction,
  o: TileOutfit,
  from: HTMLElement,
  back: HTMLElement | null,
  pressedAt: number
): void {
  if (action === 'color') openColor(o, from, back)
  else if (action === 'copy') {
    disarm()
    closePop()
    emit('copy', o)
  } else if (props.deletingId == null && o.id !== props.applyingId) {
    if (!confirm(o, action, pressedAt)) return
    closePop()
    if (action === 'update') emit('update', o)
    else emit('delete', o)
  }
}

// ---------- popovers ----------
interface Pop {
  kind: 'menu' | 'color' | 'layouts'
  // the outfit it is about; unused by the layout picker
  id: number
  uqid: string
  x: number
  y: number
  // where the keyboard goes back to; null when it was opened with the mouse
  back: HTMLElement | null
}
const pop = shallowRef<Pop | null>(null)
const popOutfit = computed(() => {
  const p = pop.value
  return (p && items.value.find((o) => o.id === p.id && o.uqid === p.uqid)) || null
})

function popAt(p: Omit<Pop, 'x' | 'y'>, x: number, y: number): void {
  const r = root.value?.getBoundingClientRect()
  pop.value = { ...p, x: x - (r?.left ?? 0), y: y - (r?.top ?? 0) }
}

function openMenu(o: TileOutfit, x: number, y: number, back: HTMLElement | null): void {
  disarm()
  popAt({ kind: 'menu', id: o.id, uqid: o.uqid, back }, x, y)
}

function openColor(o: TileOutfit, from: HTMLElement, back: HTMLElement | null): void {
  const pane = root.value?.getBoundingClientRect()
  const tile = from.closest('.ot-tile')?.getBoundingClientRect()
  const r = from.getBoundingClientRect()
  if (!pane || !tile) return
  // beside the tile when there is room, so the color is judged on the tile itself
  let x = r.left - 120
  let y = r.top - 262 > pane.top ? r.top - 262 : r.bottom + 6
  if (tile.right + 290 < pane.right) x = tile.right + 6
  else if (tile.left - 290 > pane.left) x = tile.left - 284
  if (x !== r.left - 120) y = r.top - 200
  popAt({ kind: 'color', id: o.id, uqid: o.uqid, back }, x, y)
}

function openLayouts(from: HTMLElement): void {
  if (tooSmall.value) return
  const r = from.getBoundingClientRect()
  popAt({ kind: 'layouts', id: -1, uqid: '', back: from }, r.right - 242, r.bottom + 6)
}

async function closePop(): Promise<void> {
  const p = pop.value
  if (!p) return
  commitPreview()
  rest()
  const inside = root.value?.querySelector('.ot-pop')?.contains(document.activeElement)
  pop.value = null
  await nextTick()
  if (inside && p.back?.isConnected) p.back.focus({ preventScroll: true })
}

function dismiss(): void {
  disarm()
  closePop()
}

function menuAction(action: TileAction, e: MouseEvent): void {
  const p = press.take(e)
  if (!p) return
  const o = popOutfit.value
  const tile = o && root.value?.querySelector<HTMLElement>(`.ot-tile[data-id="${o.id}"]`)
  if (o && tile) act(action, o, tile, pop.value?.back ?? null, p.at)
}

function pickColor(color: string | null): void {
  preview.value = null
  if (popOutfit.value) emit('color', popOutfit.value, color)
}

function previewColor(color: string): void {
  if (popOutfit.value) preview.value = { uqid: popOutfit.value.uqid, color }
}

function commitPreview(): void {
  const p = preview.value
  if (!p) return
  preview.value = null
  const o = props.outfits.find((x) => x.uqid === p.uqid)
  if (o) emit('color', o, p.color)
}

function pickLayout(key: LayoutKey): void {
  closePop()
  emit('update:layout', key)
}

// what a popover or a confirm is about must still be there
watch([items, pop], () => {
  if (pop.value && pop.value.kind !== 'layouts' && !popOutfit.value) dismiss()
  if (armed.value && !items.value.some((o) => armedOn(o))) disarm()
  const gone = (id: number | null): boolean => !items.value.some((o) => o.id === id)
  if (gone(hoverId.value)) hoverId.value = null
  if (gone(focusId.value)) focusId.value = null
})
watch(
  () => props.keysActive,
  (on) => {
    if (on) rest(true)
    else dismiss()
  }
)

// ---------- paging ----------
const live = ref('')
const turn = ref({ from: '0px', n: 0 })
const turning = ref(false)

function go(to: number, focus?: 'first' | 'last'): void {
  const p = clampPage(to, total.value, per.value)
  if (p === current.value) return
  turn.value = { from: p > current.value ? '14px' : '-14px', n: turn.value.n + 1 }
  turning.value = true
  page.value = p
  hoverId.value = focusId.value = null
  disarm()
  live.value = `Page ${p + 1} of ${pages.value}`
  if (focus) focusTile((focus === 'first' ? items.value[0] : items.value.at(-1))?.id)
}

function setSearch(text: string): void {
  if (text === search.value) return
  search.value = text
  page.value = 0
}

function clearSearch(): void {
  setSearch('')
  header.value?.focusSearch()
}

// Enter in the search field applies, but only when there is exactly one outfit it can mean
function searchEnter(): void {
  if (!props.keysActive || !visible.value || keysRest()) return
  if (query.value && matches.value.length === 1) apply(matches.value[0])
}

function setPerPage(v: number): void {
  const n = clampPerPage(v)
  if (n !== per.value) emit('update:perPage', n)
}

const pageGate = createWheelGate()
const stepGate = createWheelGate(60, 60)

function onWheel(e: WheelEvent): void {
  if (pop.value || tooSmall.value || pages.value < 2 || e.ctrlKey) return
  e.preventDefault()
  go(current.value + pageGate(wheelPixels(e), performance.now()))
}

function onStepWheel(e: WheelEvent): void {
  if (pop.value || e.ctrlKey) return
  e.preventDefault()
  e.stopPropagation()
  setPerPage(per.value - stepGate(wheelPixels(e), performance.now()))
}

// ---------- keys ----------
// a held Enter or Space must not press a button over and over: two presses would confirm a delete
function onHeldKey(e: KeyboardEvent): void {
  if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return
  if (e.target instanceof Element && e.target.closest('button')) e.preventDefault()
}

function onTilesKey(e: KeyboardEvent): void {
  if (pop.value || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
  const target = e.target as HTMLElement
  const li = target.closest<HTMLElement>('.ot-tile')
  const tile = plans.value.find((p) => String(p.id) === li?.dataset.id)
  if (!li || !tile) return
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    e.preventDefault()
    if (e.repeat) return
    const r = li.querySelector('.ot-tile__label')?.getBoundingClientRect()
    openMenu(tile.outfit, r?.left ?? 0, r?.top ?? 0, li.querySelector('.ot-tile__hit'))
    return
  }
  const kx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  const ky = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if ((!kx && !ky) || e.shiftKey || !props.keysActive || !visible.value) return
  if (!target.classList.contains('ot-tile__hit')) return
  e.preventDefault() // also tells the window listener that this key is taken
  const next = neighbour(plans.value, tile.id, kx, ky)
  if (next !== null) focusTile(next)
  else if (kx && !e.repeat) go(current.value + kx, kx > 0 ? 'first' : 'last')
}

function onRootKey(e: KeyboardEvent): void {
  if (pop.value || !props.keysActive || !visible.value || !isPlainKey(e)) return
  const d = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0
  if (!d) return
  e.preventDefault()
  go(current.value + d, (e.target as HTMLElement).closest('.ot-tile') ? 'first' : undefined)
}

function onWindowKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && !e.isComposing) {
    if (pop.value) e.preventDefault()
    dismiss()
    return
  }
  const active = props.keysActive && visible.value
  const menuOpen = pop.value !== null
  const a = tileKeyAction(e, { active, numberKeys: props.numberKeys, menuOpen })
  if (a?.type === 'apply') {
    const tile = plans.value[a.index]
    if (!tile) return
    e.preventDefault()
    if (!keysRest()) apply(tile.outfit)
  } else if (a?.type === 'page') {
    if (pages.value < 2) return
    e.preventDefault()
    go(current.value + a.delta)
  } else if (e.key === '/' && active && !menuOpen && isPlainKey(e)) {
    e.preventDefault()
    header.value?.focusSearch()
  }
}

// ---------- life ----------
let alive = true
function useRealFont(): void {
  if (alive && root.value) measure.value = canvasMeasure(getComputedStyle(root.value).fontFamily)
}
onMounted(() => {
  window.addEventListener('keydown', onWindowKey)
  useRealFont()
  // measured again once a web font has arrived
  if ('fonts' in document) void document.fonts.ready.then(useRealFont)
})
onBeforeUnmount(() => {
  alive = false
  commitPreview()
  window.removeEventListener('keydown', onWindowKey)
})
</script>

<template>
  <section
    ref="root"
    class="ot"
    :class="{ 'ot--low': lowPerformance }"
    aria-label="Saved outfits"
    @wheel="onWheel"
    @mouseleave="hoverId = null"
    @keydown.capture="onHeldKey"
    @keydown="onRootKey"
  >
    <TileHeader
      ref="header"
      :inert="pop !== null"
      :count="count"
      :search="search"
      :per-page="per"
      :layout="layoutKey"
      :thumb-count="items.length || per"
      :pane-w="size?.w ?? 720"
      :pane-h="size?.h ?? 560"
      :picker-open="pop?.kind === 'layouts'"
      @update:search="setSearch"
      @enter="searchEnter"
      @escape="disarm"
      @down="focusTile(plans[0]?.id)"
      @per-page="setPerPage"
      @step-wheel="onStepWheel"
      @layouts="openLayouts"
    />

    <div
      ref="stage"
      class="ot-stage"
      :class="turning && (turn.n % 2 ? 'ot-stage--turn-a' : 'ot-stage--turn-b')"
      :style="{ '--ot-from': turn.from }"
      :inert="pop !== null"
    >
      <ul
        class="ot-tiles"
        :class="{ 'ot-tiles--locked': applyingId != null }"
        @keydown="onTilesKey"
        @animationend.self="turning = false"
      >
        <OutfitTile
          v-for="t in plans"
          :key="t.id"
          :data-id="t.id"
          :press-key="keyOf(t.outfit)"
          :press="press"
          :name="t.name"
          :nsfw="!!t.outfit.nsfw"
          :plan="t.plan"
          :skin="skinStyle(colorFor(t.outfit))"
          :digit="numberKeys ? t.digit : ''"
          :applied="t.id === appliedId"
          :busy="t.id === applyingId"
          :deleting="t.id === deletingId"
          :armed="armedOn(t.outfit)"
          :hovered="t.id === hoverId"
          :tabbable="t.id === tabbableId"
          :low-performance="lowPerformance"
          @apply="(pressed) => tileApply(t.outfit, pressed)"
          @action="(a, from, kb, at) => act(a, t.outfit, from, kb ? from : null, at)"
          @menu="(x, y, from, kb) => openMenu(t.outfit, x, y, kb ? from : null)"
          @contextmenu.prevent="openMenu(t.outfit, $event.clientX, $event.clientY, null)"
          @hover="(on) => (hoverId = on ? t.id : hoverId === t.id ? null : hoverId)"
          @focus="(on) => onTileFocus(t.id, on)"
        />
      </ul>
      <TileRings
        :tiles="plans"
        :hover-id="hoverId"
        :focus-id="focusId"
        :applied-id="appliedId"
        :applying-id="applyingId"
      />
      <TileEmpty
        v-if="!items.length && !tooSmall"
        :total="outfits.length"
        :search="search.trim()"
        @clear="clearSearch"
      />
    </div>

    <!-- without buttons its room stays, or the stage would grow and bring them back -->
    <div v-if="pages > 1 && tooSmall" class="ot-pager" />
    <TilePager
      v-else-if="pages > 1"
      :inert="pop !== null"
      :page="current"
      :pages="pages"
      :applied-page="appliedPage"
      :range="range"
      @go="(p) => go(p)"
    />

    <p v-if="tooSmall" class="ot-small">Make the window bigger</p>

    <!-- stays for the whole press, so a click outside only closes and never reaches a tile -->
    <div v-if="pop" class="ot-scrim" @click="dismiss" @mousedown.prevent @contextmenu.prevent />
    <TilePopover
      v-if="pop"
      :key="pop.kind + pop.id"
      :x="pop.x"
      :y="pop.y"
      :label="
        pop.kind === 'layouts' ? 'Tile arrangement' : popOutfit ? displayName(popOutfit.name) : ''
      "
      :pane-w="size?.w ?? 0"
      :pane-h="size?.h ?? 0"
    >
      <TileMenu
        v-if="pop.kind === 'menu' && popOutfit"
        :name="displayName(popOutfit.name)"
        :press-key="keyOf(popOutfit)"
        :armed="armedOn(popOutfit)"
        @action="menuAction"
      />
      <TileColorPicker
        v-else-if="pop.kind === 'color' && popOutfit"
        :name="displayName(popOutfit.name)"
        :color="colorFor(popOutfit)"
        :press="press"
        @pick="pickColor"
        @preview="previewColor"
      />
      <TileLayoutPicker
        v-else-if="pop.kind === 'layouts'"
        :layout="layoutKey"
        :count="items.length || per"
        :pane-w="size?.w ?? 720"
        :pane-h="size?.h ?? 560"
        @pick="pickLayout"
      />
    </TilePopover>

    <span class="ot-sr" aria-live="polite">{{ live }}</span>
  </section>
</template>

<style lang="scss" src="./outfitTiles.scss"></style>
