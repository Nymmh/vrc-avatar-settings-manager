<script setup lang="ts">
defineProps<{ total: number; search: string }>()
const emit = defineEmits<{ clear: [] }>()
</script>

<template>
  <div class="ot-empty">
    <template v-if="!total">
      <strong>No outfits saved yet</strong>
      <p>
        Dress the avatar in game, then give it a name and press Save Config on the right. It shows
        up here as a tile.
      </p>
    </template>
    <template v-else>
      <strong>No match for “{{ search }}”</strong>
      <p>{{ total }} saved outfit{{ total === 1 ? '' : 's' }} hidden by the search.</p>
      <button type="button" class="ot-ctl" @click="emit('clear')">Clear search</button>
    </template>
  </div>
</template>
