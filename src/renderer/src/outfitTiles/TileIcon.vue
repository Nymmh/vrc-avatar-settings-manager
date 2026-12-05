<script setup lang="ts">
export type TileIconName =
  | 'color'
  | 'copy'
  | 'update'
  | 'delete'
  | 'more'
  | 'sure'
  | 'prev'
  | 'next'

defineProps<{ name: TileIconName }>()

const PATHS: Record<TileIconName, string> = {
  color: 'M12 3s6.5 6.6 6.5 11a6.5 6.5 0 0 1-13 0C5.5 9.6 12 3 12 3z',
  copy: 'M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM5 15V6a2 2 0 0 1 2-2h8',
  update: 'M20 11a8 8 0 0 0-14.5-4L3 9.5M4 13a8 8 0 0 0 14.5 4l2.5-2.5M3 4.5v5h5M21 19.5v-5h-5',
  delete: 'M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  sure: 'M5 12.5l5 5L19.5 7',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7'
}
</script>

<template>
  <svg class="ot-icon" :class="`ot-icon--${name}`" viewBox="0 0 24 24" aria-hidden="true">
    <path :d="PATHS[name]" />
  </svg>
</template>
