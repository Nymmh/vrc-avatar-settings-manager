<script lang="ts" setup>
import { useDebounceFn } from '@vueuse/core'
import { computed } from 'vue'
import { appStorage } from '../composables/appStorage'

const appStore = appStorage()
const lowPerformanceMode = computed(() => appStore.value.lowPerformanceMode)

const props = defineProps({
  placeholder: {
    type: String,
    default: ''
  },
  modelValue: {
    type: String,
    default: ''
  },
  id: {
    type: String,
    required: true
  },
  label: {
    type: String,
    default: ''
  },
  minSize: {
    type: Number,
    default: 0
  },
  error: {
    type: String,
    default: ''
  },
  instant: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['update:modelValue'])

const emitValue = (event: Event): void => {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', {
    id: target.id,
    value: target.value
  })
}

const debouncedInput = useDebounceFn(emitValue, 150)

const handleInput = (event: Event): void => {
  if (props.instant) {
    emitValue(event)
  } else {
    debouncedInput(event)
  }
}
</script>

<template>
  <div class="input-text__wrapper">
    <div class="input-text__group">
      <label v-if="label" :for="id" class="input-text__label">{{ label }}</label>
      <input
        :id="id"
        :class="[
          'input-text',
          { 'input-text--failed': error, 'input-text--low-performance': lowPerformanceMode }
        ]"
        :placeholder="placeholder"
        :minlength="minSize"
        :value="modelValue"
        @input="handleInput"
      />
    </div>
    <p v-if="error" class="input-text__error failed">{{ error }}</p>
  </div>
</template>

<style lang="scss" scoped>
@use 'sass:color';
@use '../styles/scss/color.scss' as colors;

.input-text {
  background-color: transparent;
  border: none;
  border-bottom: 2px solid var(--color--primary-a4);
  border-radius: 0;
  display: inline;
  font-weight: 700;
  padding: 6px 12px;
  transition: all 1s ease-in-out;
  width: 100%;

  &--error {
    border-bottom-color: var(--color--failed);
  }

  &--low-performance {
    transition: none !important;

    &:hover,
    &:focus,
    &:focus-visible {
      border-bottom: 2px solid var(--color--primary-a4) !important;
      border-image: none !important;
    }
  }

  &:hover,
  &:focus,
  &:focus-visible {
    border-bottom: 2px solid transparent;
    border-image: linear-gradient(135deg, #5a7b99 0%, #4a7fb8 100%) 1;
    border-image-slice: 1;
  }

  &__label {
    font-weight: 500;
  }

  &__wrapper {
    display: flex;
    flex-flow: column;
    gap: 8px;
    justify-content: center;
    width: 100%;
  }

  &__group {
    align-items: center;
    display: flex;
    flex-flow: row nowrap;
    gap: 4px;
    width: 100%;
  }

  &__error {
    flex-basis: 100%;
    text-align: center;
  }
}
</style>
