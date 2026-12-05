<script setup lang="ts">
// The outfit tiles of the Main view, connected to the app: every call to main and everything that is in
// flight is here. A click changes the outfit live in game, so whatever is doubtful does nothing.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { appStorage } from '../composables/appStorage'
import { outfitTileSettings } from '../composables/outfitTileSettings'
import { OutfitTiles, type LayoutKey, type TileOutfit } from '../outfitTiles'
import { savedNamesType } from '../types/savedNamesInterface'
import { NotificationInterface } from '../types/notificationInterface'
import type { avatarConfigType } from '../../../types/avatarConfigType'

const props = defineProps<{
  configs: savedNamesType[]
  appliedId: number | null
  avatarConfig: avatarConfigType | null
  // the Main view is showing and OSC is ready
  keysActive: boolean
}>()

// Main sends `savedNames` again after an update or delete, so the list refreshes itself.
const emit = defineEmits<{
  // an apply or a delete begins
  start: []
  applied: [config: savedNamesType]
  notification: [data: NotificationInterface]
}>()

const appStore = appStorage()
const { layout, perPage, keys, colors, ...settings } = outfitTileSettings()

const outfits = computed<TileOutfit[]>(() =>
  props.configs.map((c) => ({ id: c.id, uqid: c.uqid, name: c.name, nsfw: !!c.nsfw }))
)

// what is in flight; one of each at most, the rest is ignored and never queued
const applyingId = ref<number | null>(null)
const updatingId = ref<number | null>(null)
const deletingId = ref<number | null>(null)
// main is asking Yes or No
const dialogOpen = computed(() => updatingId.value !== null || deletingId.value !== null)

const notify = (data: NotificationInterface): void => emit('notification', data)

// SQLite can reuse an id, so an outfit is only the same one with the same uqid too
const find = (o: { id: number; uqid: string }): savedNamesType | undefined =>
  props.configs.find((c) => c.id === o.id && c.uqid === o.uqid)

// a click on a tile = instant in-game switch (OSC apply of the saved config)
const onApply = async (outfit: TileOutfit): Promise<void> => {
  if (applyingId.value !== null || dialogOpen.value || !find(outfit)) return
  applyingId.value = outfit.id
  emit('start')
  const avatarId = props.avatarConfig?.avatarId
  try {
    const res = await window.avatarApi.applyConfig(outfit.id)
    notify({
      type: res?.success ? 'success' : 'error',
      title: res?.success ? 'Apply Successful' : 'Apply Failed',
      text: res?.success ? outfit.name : res?.message || ''
    })
    // after an avatar change it must not count for the new avatar (and Vue drops it after unmounting);
    // an avatar id that is not known, before or after, says nothing
    const config = find(outfit)
    const now = props.avatarConfig?.avatarId
    const changed = avatarId && now && avatarId !== now
    if (res?.success && config && !changed) emit('applied', config)
  } catch (e) {
    notify({ type: 'error', title: 'Apply Failed', text: String(e) })
  } finally {
    applyingId.value = null
  }
}

const onCopy = async (outfit: TileOutfit): Promise<void> => {
  if (!find(outfit)) return
  try {
    const res = await window.avatarApi.copyConfigCode(outfit.id)
    notify({
      type: res?.success ? 'success' : 'error',
      title: res?.success ? 'Copy Successful' : 'Copy Failed',
      text: res?.message || ''
    })
  } catch (e) {
    notify({ type: 'error', title: 'Copy Failed', text: String(e) })
  }
}

// not while an apply runs either: it would store a half-changed outfit
const onUpdate = async (outfit: TileOutfit): Promise<void> => {
  if (applyingId.value !== null || dialogOpen.value || !find(outfit)) return
  if (!props.avatarConfig) {
    notify({ type: 'error', title: 'Update Failed', text: 'No avatar config found' })
    return
  }
  updatingId.value = outfit.id
  try {
    const res = await window.avatarApi.updateConfig(
      outfit.id,
      props.avatarConfig.avatarId || 'Unknown',
      props.avatarConfig.name || 'Unknown',
      outfit.name
    )
    notify({
      type: res?.success ? 'success' : 'error',
      title: res?.success ? 'Update Successful' : 'Update Failed',
      text: res?.message || ''
    })
  } catch (e) {
    notify({ type: 'error', title: 'Update Failed', text: String(e) })
  } finally {
    updatingId.value = null
  }
}

const onDelete = async (outfit: TileOutfit): Promise<void> => {
  if (dialogOpen.value || applyingId.value === outfit.id || !find(outfit)) return
  deletingId.value = outfit.id
  emit('start')
  try {
    const res = await window.avatarApi.deleteConfig(outfit.id)
    if (res?.success) settings.forgetColor(outfit.uqid)
    notify({
      type: res?.success ? 'success' : 'error',
      title: res?.success ? 'Delete Successful' : 'Delete Failed',
      text: res?.message || ''
    })
  } catch (e) {
    notify({ type: 'error', title: 'Delete Failed', text: String(e) })
  } finally {
    deletingId.value = null
  }
}

const onColor = async (outfit: TileOutfit, color: string | null): Promise<void> => {
  if (!(await settings.setColor(outfit.uqid, color)))
    notify({ type: 'error', title: 'Color Not Saved' })
}

const onSetting = async (saved: Promise<boolean>): Promise<void> => {
  if (!(await saved)) notify({ type: 'error', title: 'Tile Setting Not Saved' })
}
const onLayout = (value: LayoutKey): Promise<void> => onSetting(settings.setLayout(value))
const onPerPage = (value: number): Promise<void> => onSetting(settings.setPerPage(value))

onMounted(() => {
  void settings.load()
  window.addEventListener('pagehide', settings.flush)
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', settings.flush)
  settings.flush()
})
</script>

<template>
  <OutfitTiles
    :outfits="outfits"
    :applied-id="appliedId"
    :applying-id="applyingId"
    :deleting-id="deletingId"
    :layout="layout"
    :per-page="perPage"
    :colors="colors"
    :keys-active="keysActive && !dialogOpen"
    :number-keys="keys"
    :low-performance="appStore.lowPerformanceMode"
    @apply="onApply"
    @copy="onCopy"
    @update="onUpdate"
    @delete="onDelete"
    @color="onColor"
    @update:layout="onLayout"
    @update:per-page="onPerPage"
  />
</template>
