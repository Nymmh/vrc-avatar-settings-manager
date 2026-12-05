<script setup lang="ts">
import { ref } from 'vue'
import TileIcon from './TileIcon.vue'
import type { ArmAction, TileAction } from './types'

const props = defineProps<{
  name: string
  // names the outfit in data-press
  pressKey: string
  armed: ArmAction | null
}>()
const emit = defineEmits<{ action: [action: TileAction, e: MouseEvent] }>()

const ITEMS: { action: TileAction; label: string; sure?: string }[] = [
  { action: 'color', label: 'Tile color…' },
  { action: 'copy', label: 'Copy share code' },
  { action: 'update', label: 'Update', sure: 'Click again to overwrite' },
  { action: 'delete', label: 'Delete', sure: 'Click again to delete' }
]

const list = ref<HTMLElement | null>(null)

function text(item: (typeof ITEMS)[number]): string {
  return props.armed === item.action && item.sure ? item.sure : item.label
}

function onKey(e: KeyboardEvent): void {
  const items = [...(list.value?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
  const at = items.indexOf(document.activeElement as HTMLElement)
  const to =
    e.key === 'ArrowDown'
      ? (at + 1) % items.length
      : e.key === 'ArrowUp'
        ? (at - 1 + items.length) % items.length
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? items.length - 1
            : -1
  if (to < 0) return
  e.preventDefault()
  items[to].focus()
}
</script>

<template>
  <div class="ot-menu">
    <h3 class="ot-pop__title" dir="auto">{{ name }}</h3>
    <div ref="list" role="menu" :aria-label="'Actions for ' + name" @keydown="onKey">
      <button
        v-for="(item, i) in ITEMS"
        :key="item.action"
        type="button"
        role="menuitem"
        class="ot-menu__item"
        :class="{ 'ot-menu__item--armed': armed === item.action }"
        :data-a="item.action"
        :data-press="'menu:' + item.action + ':' + pressKey"
        :aria-haspopup="item.action === 'color' ? 'dialog' : undefined"
        :data-autofocus="i === 0 ? '' : undefined"
        @click="emit('action', item.action, $event)"
      >
        <TileIcon :name="item.action" />
        <span>{{ text(item) }}</span>
      </button>
    </div>
  </div>
</template>
