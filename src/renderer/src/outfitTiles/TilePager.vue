<script setup lang="ts">
import { computed } from 'vue'
import TileIcon from './TileIcon.vue'

const props = defineProps<{
  page: number
  pages: number
  // page that holds the applied outfit, -1 for none
  appliedPage: number
  range: string
}>()

const emit = defineEmits<{ go: [page: number] }>()

// many pages: show 11 of them, and put the applied dot on the arrow that leads to it
const first = computed(() =>
  props.pages > 12 ? Math.max(0, Math.min(props.page - 5, props.pages - 11)) : 0
)
const last = computed(() => (props.pages > 12 ? first.value + 10 : props.pages - 1))
const shown = computed(() =>
  Array.from({ length: last.value - first.value + 1 }, (_, i) => first.value + i)
)
const before = computed(() => props.appliedPage >= 0 && props.appliedPage < first.value)
const after = computed(() => props.appliedPage > last.value)
const HAS = ', has the applied outfit'
</script>

<template>
  <nav class="ot-pager" aria-label="Outfit pages">
    <button
      type="button"
      class="ot-ctl ot-pager__prev"
      :class="{ 'ot-pager--has': before }"
      :aria-label="'Previous page' + (before ? HAS : '')"
      :disabled="page <= 0"
      @click="emit('go', page - 1)"
    >
      <TileIcon name="prev" />
    </button>
    <div class="ot-pager__pages">
      <button
        v-for="i in shown"
        :key="i"
        type="button"
        class="ot-ctl ot-pager__page"
        :class="{ 'ot-pager--has': i === appliedPage }"
        :aria-label="'Page ' + (i + 1) + (i === appliedPage ? HAS : '')"
        :aria-current="i === page ? 'page' : undefined"
        @click="emit('go', i)"
      >
        {{ i + 1 }}
      </button>
    </div>
    <span class="ot-pager__range">{{ range }}</span>
    <button
      type="button"
      class="ot-ctl ot-pager__next"
      :class="{ 'ot-pager--has': after }"
      :aria-label="'Next page' + (after ? HAS : '')"
      :disabled="page >= pages - 1"
      @click="emit('go', page + 1)"
    >
      <TileIcon name="next" />
    </button>
  </nav>
</template>
