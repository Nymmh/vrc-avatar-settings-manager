<script setup lang="ts">
// Outlines, drawn on top of all tiles: a tile's own clipping would cut them.
import type { TilePlan } from './tilePlan'

defineProps<{
  tiles: readonly { id: number; plan: Pick<TilePlan, 'rings'> }[]
  hoverId: number | null
  focusId: number | null
  appliedId: number | null
  applyingId: number | null
}>()
</script>

<template>
  <svg class="ot-rings" aria-hidden="true">
    <g v-for="t in tiles" :key="t.id">
      <path v-if="t.id === hoverId" class="ot-rings__hover" :d="t.plan.rings.hover" />
      <g v-if="t.id === applyingId" class="ot-rings__tile--busy">
        <path class="ot-rings__under" :d="t.plan.rings.applied" />
        <path class="ot-rings__busy" :d="t.plan.rings.applied" />
      </g>
      <g v-else-if="t.id === appliedId" class="ot-rings__tile--applied">
        <path class="ot-rings__under" :d="t.plan.rings.applied" />
        <path class="ot-rings__applied" :d="t.plan.rings.applied" />
      </g>
      <g v-if="t.id === focusId">
        <path class="ot-rings__under ot-rings__under--thin" :d="t.plan.rings.focus" />
        <path class="ot-rings__focus" :d="t.plan.rings.focus" />
      </g>
    </g>
  </svg>
</template>
