<script setup lang="ts">
import { computed } from 'vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  label: string
  count: number
  goal: number | null
  status?: string
  member?: string
}>()
const amount = computed(() => (props.goal ? Math.min(1, props.count / props.goal) : 0))
const value = computed(() => props.count + '/' + (props.goal ?? '?'))
</script>

<template>
  <div
    class="ring relative rounded-full grid place-items-center tabular-nums"
    role="progressbar"
    :aria-label="label"
    :aria-valuemax="goal || undefined"
    :aria-valuenow="goal ? Math.min(goal, count) : undefined"
    :aria-valuetext="[value, status, member].filter(Boolean).join(' · ')"
    :style="{ '--amount': amount * 100 + '%' }"
  >
    <div class="value text-center leading-none" :class="{ split: (goal ?? 0) >= 100 || value.length > 5 }">
      <b>{{ count }}</b><small>/{{ goal ?? '?' }}</small>
    </div>
    <span
      v-if="member"
      class="member absolute grid place-items-center bg-chest text-on-accent"
      data-membership
      :title="member"
    >
      <UiIcon name="member" class="size-full! stroke-3!" />
    </span>
  </div>
</template>

<style scoped>
.ring {
  --size: var(--ring-size, 3rem);
  width: var(--size);
  height: var(--size);
  background: conic-gradient(var(--ring-color, var(--colors-accent)) var(--amount), var(--colors-line-strong) 0);
  box-shadow: 0 0 0 0.22em var(--colors-panel);
}
.ring::before {
  content: '';
  position: absolute;
  inset: 6%;
  border-radius: inherit;
  background: var(--colors-panel);
}
.value {
  @apply relative;
  font-size: max(0.625rem, calc(var(--size) * 0.29));
}
b {
  color: var(--ring-color, var(--colors-accent));
}
small {
  font-size: max(0.625rem, 0.85em);
}
.split {
  font-size: max(0.625rem, calc(var(--size) * 0.26));
  line-height: 1.27;
}
.split small {
  @apply block;
}
.member {
  @apply rounded-[.2em];
  width: 32%;
  height: 32%;
  right: -5%;
  bottom: -5%;
  box-shadow: 0 0 0 2px var(--colors-panel);
}
.split + .member {
  right: min(-0.5rem, -13%);
}
</style>
