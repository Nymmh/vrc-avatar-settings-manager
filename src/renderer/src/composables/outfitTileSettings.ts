// How the outfit tiles look and behave, shared by the tiles and the Settings page. A change shows at once and
// is saved by main. A save that fails puts back what main last had, unless something newer was picked meanwhile.
import { ref, shallowRef, type Ref, type ShallowRef } from 'vue'
import { DEFAULT_OUTFIT_TILE_LAYOUT } from '../../../types/outfitTiles'
import {
  DEFAULT_PER_PAGE,
  clampPerPage,
  isHexColor,
  isLayoutKey,
  type LayoutKey
} from '../outfitTiles'

type Colors = Record<string, string>

interface OutfitTileSettingsStore {
  layout: Ref<LayoutKey>
  perPage: Ref<number>
  keys: Ref<boolean>
  // no prototype: a uqid like __proto__ is just a key
  colors: ShallowRef<Colors>
  // never rejects; read once, and tried again only after a failure
  load: () => Promise<void>
  // the colors again, after main has deleted outfits on its own; never rejects
  reloadColors: () => Promise<void>
  // false: it could not be saved and was put back. Also true when a newer change took its place.
  setLayout: (value: LayoutKey) => Promise<boolean>
  setPerPage: (value: number) => Promise<boolean>
  setKeys: (value: boolean) => Promise<boolean>
  setColor: (uqid: string, color: string | null) => Promise<boolean>
  // main has dropped the color itself, together with the outfit
  forgetColor: (uqid: string) => void
  // send a number per page that is still waiting, now
  flush: () => void
}

const PER_PAGE_DELAY = 300

/** Valid entries only, one by one. */
function copyColors(from: unknown): Colors {
  const colors: Colors = Object.create(null)
  if (typeof from !== 'object' || from === null || Array.isArray(from)) return colors
  for (const uqid of Object.keys(from)) {
    const color: unknown = (from as Record<string, unknown>)[uqid]
    if (isHexColor(color)) colors[uqid] = color
  }
  return colors
}

function withColor(from: Colors, uqid: string, color: string | null): Colors {
  const colors = copyColors(from)
  if (color === null) delete colors[uqid]
  else colors[uqid] = color
  return colors
}

const layout = ref<LayoutKey>(DEFAULT_OUTFIT_TILE_LAYOUT)
const perPage = ref(DEFAULT_PER_PAGE)
const keys = ref(true)
const colors = shallowRef<Colors>(copyColors(null))

// what main has, as far as we know: a failed save goes back to this
const saved = { layout: layout.value, perPage: perPage.value, keys: keys.value }
let savedColors = copyColors(null)

// number of the newest change of each thing: 'view', 'keys', or 'color:' and the uqid
let changes = 0
const newest = new Map<string, number>()
// fields with a change main has not answered yet, which a read leaves alone: 'layout', 'perPage', 'keys', 'color:...'
const unsaved = new Set<string>()

function change(what: string, field: string): void {
  newest.set(what, ++changes)
  unsaved.add(field)
}

const colorKey = (uqid: string): string => 'color:' + uqid

// ---------- load ----------
let loaded = false
let loading: Promise<void> | null = null

async function read(): Promise<void> {
  const since = changes
  try {
    const got: unknown = await window.appApi.getOutfitTileSettings()
    take(typeof got === 'object' && got !== null ? (got as Record<string, unknown>) : {}, since)
    loaded = true
  } catch {
    // the defaults, or what the user has picked, stay
  }
}

function take(got: Record<string, unknown>, since: number): void {
  saved.layout = isLayoutKey(got.layout) ? got.layout : DEFAULT_OUTFIT_TILE_LAYOUT
  saved.perPage = clampPerPage(got.perPage)
  saved.keys = typeof got.keys === 'boolean' ? got.keys : true
  if (!unsaved.has('layout')) layout.value = saved.layout
  if (!unsaved.has('perPage')) perPage.value = saved.perPage
  if (!unsaved.has('keys')) keys.value = saved.keys
  takeColors(got.colors, since)
}

// since: the newest change when main was asked. What was changed later is newer than the answer.
function takeColors(got: unknown, since: number): void {
  let shown = copyColors(got)
  let known = shown
  for (const [what, at] of newest) {
    if (!what.startsWith(colorKey(''))) continue
    const uqid = what.slice(colorKey('').length)
    const own = unsaved.has(what)
    if (own || at > since) shown = withColor(shown, uqid, colors.value[uqid] ?? null)
    if (!own && at > since) known = withColor(known, uqid, savedColors[uqid] ?? null)
  }
  savedColors = known
  colors.value = shown
}

function load(): Promise<void> {
  if (loaded) return Promise.resolve()
  loading ??= read().finally(() => {
    loading = null
  })
  return loading
}

// only the colors: main answers with the defaults when it cannot read, and those must not replace the rest
async function reloadColors(): Promise<void> {
  if (!loaded) return load()
  const since = changes
  try {
    const got: unknown = (await window.appApi.getOutfitTileSettings())?.colors
    if (typeof got === 'object' && got !== null && !Array.isArray(got)) takeColors(got, since)
  } catch {
    // the colors we have stay
  }
}

// ---------- save ----------
async function save(
  what: string,
  fields: string[],
  send: () => Promise<boolean>,
  keep: () => void,
  revert: () => void
): Promise<boolean> {
  const mine = newest.get(what)
  if (!loaded && loading) await loading
  // layout and number are stored together: the one that was not changed has to be known
  if (!loaded && what === 'view') await load()
  let ok = false
  try {
    ok = (await send()) === true
  } catch {
    ok = false
  }
  if (ok) keep()
  if (newest.get(what) !== mine) return true // a newer change answers for it
  for (const f of fields) unsaved.delete(f)
  if (!ok) revert()
  return ok
}

function saveView(): Promise<boolean> {
  const sent = { layout: layout.value, perPage: perPage.value }
  return save(
    'view',
    ['layout', 'perPage'],
    () => {
      sent.layout = layout.value
      sent.perPage = perPage.value
      return window.appApi.setOutfitTileView(sent.layout, sent.perPage)
    },
    () => Object.assign(saved, sent),
    () => {
      layout.value = saved.layout
      perPage.value = saved.perPage
    }
  )
}

function setLayout(value: LayoutKey): Promise<boolean> {
  if (!isLayoutKey(value)) return Promise.resolve(false)
  layout.value = value
  change('view', 'layout')
  dropWaiting() // this save takes the number along
  return saveView()
}

// the number per page is turned with a wheel, so it waits for the last one
let waiting: { timer: ReturnType<typeof setTimeout>; done: (ok: boolean) => void } | null = null

function takeWaiting(): typeof waiting {
  const w = waiting
  if (w) clearTimeout(w.timer)
  waiting = null
  return w
}

function dropWaiting(): void {
  takeWaiting()?.done(true)
}

function flush(): void {
  const w = takeWaiting()
  if (w) void saveView().then(w.done)
}

function setPerPage(value: number): Promise<boolean> {
  perPage.value = clampPerPage(value)
  change('view', 'perPage')
  dropWaiting()
  return new Promise((done) => {
    waiting = { timer: setTimeout(flush, PER_PAGE_DELAY), done }
  })
}

function setKeys(value: boolean): Promise<boolean> {
  keys.value = value
  change('keys', 'keys')
  return save(
    'keys',
    ['keys'],
    () => window.appApi.setOutfitTileKeys(value),
    () => {
      saved.keys = value
    },
    () => {
      keys.value = saved.keys
    }
  )
}

function setColor(uqid: string, value: string | null): Promise<boolean> {
  if (value !== null && !isHexColor(value)) return Promise.resolve(false)
  const color = value && value.toLowerCase() // as main stores it
  const what = colorKey(uqid)
  colors.value = withColor(colors.value, uqid, color)
  change(what, what)
  return save(
    what,
    [what],
    () => window.appApi.setOutfitTileColor(uqid, color),
    () => {
      savedColors = withColor(savedColors, uqid, color)
    },
    () => {
      colors.value = withColor(colors.value, uqid, savedColors[uqid] ?? null)
    }
  )
}

function forgetColor(uqid: string): void {
  colors.value = withColor(colors.value, uqid, null)
  savedColors = withColor(savedColors, uqid, null)
  change(colorKey(uqid), colorKey(uqid))
  unsaved.delete(colorKey(uqid)) // nothing to send
}

const store: OutfitTileSettingsStore = {
  layout,
  perPage,
  keys,
  colors,
  load,
  reloadColors,
  setLayout,
  setPerPage,
  setKeys,
  setColor,
  forgetColor,
  flush
}

export function outfitTileSettings(): OutfitTileSettingsStore {
  return store
}
