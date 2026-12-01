<script setup lang="ts">
import TileThumb from './TileThumb.vue'
import { LAYOUT_KEYS, LAYOUT_LABELS, type LayoutKey } from './layouts'

defineProps<{ layout: LayoutKey; count: number; paneW: number; paneH: number }>()
const emit = defineEmits<{ pick: [layout: LayoutKey] }>()
</script>

<template>
  <div class="ot-layouts" role="group" aria-label="Tile arrangement">
    <button
      v-for="k in LAYOUT_KEYS"
      :key="k"
      type="button"
      class="ot-layouts__item"
      :aria-pressed="k === layout"
      :data-autofocus="k === layout ? '' : undefined"
      @click="emit('pick', k)"
    >
      <TileThumb :layout="k" :count="count" :w="paneW" :h="paneH" />
      <span>{{ LAYOUT_LABELS[k] }}</span>
    </button>
  </div>
</template>
