<script setup lang="ts">
// Small picture of a layout, drawn for the real pane shape and tile count.
import { computed } from 'vue'
import { layoutTiles, type LayoutKey } from './layouts'

const props = defineProps<{ layout: LayoutKey; count: number; w: number; h: number }>()

const paths = computed(() =>
  layoutTiles(props.layout, props.count, props.w, props.h, 30).map(
    (c) => 'M' + c.points.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z'
  )
)
</script>

<template>
  <svg class="ot-thumb" aria-hidden="true" :viewBox="`0 0 ${w} ${h}`" preserveAspectRatio="none">
    <path v-for="(d, i) in paths" :key="i" :d="d" />
  </svg>
</template>
