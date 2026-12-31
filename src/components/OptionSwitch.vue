<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'

defineProps<{ size?: 'small' | 'medium'; disabled?: boolean }>()
const checked = defineModel<boolean>({ required: true })
</script>

<template>
  <SwitchRoot
    v-model="checked"
    :disabled="disabled"
    :class="size === 'small' ? 'ctl-switch-small' : size === 'medium' ? 'ctl-switch-medium' : 'ctl-switch'"
  >
    <SwitchThumb class="ctl-thumb" />
  </SwitchRoot>
</template>
