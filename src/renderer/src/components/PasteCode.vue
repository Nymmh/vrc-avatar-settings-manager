<script lang="ts" setup>
import Button from './Button.vue'

const handleApplyCode = async (): Promise<void> => {
  const res = await window.avatarApi.applyCopiedCode()

  if (res.cancelled) {
    emit('notification', {
      type: 'info',
      title: 'Apply Cancelled',
      text: res.message
    })
    return
  }

  emit('notification', {
    type: res.success ? 'success' : 'error',
    title: res.success ? 'Apply Successful' : 'Apply Failed',
    text: res.message || ''
  })
}

const emit = defineEmits(['notification'])
</script>

<template>
  <div class="paste-code">
    <Button label="Apply Copied Code" @click="handleApplyCode" />
  </div>
</template>
