<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { encode } from 'uqr'
import { api, readOnly } from '@/lib/backend'
import type { SettingsOperations } from './settingsOperations'
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogClose,
  ToggleGroupRoot,
  ToggleGroupItem,
  RadioGroupRoot,
  RadioGroupItem,
  RadioGroupIndicator,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import Icon from './Icon.vue'
import { TABLES, type Lang } from '@/lib/localeText'
import { settingsText } from './settingsText'

type Network = { name: string; ip: string; view: string; admin?: string }
const props = defineProps<{
  locale: Lang
  operations: SettingsOperations
}>()
const emit = defineEmits<{ close: [] }>()
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const waiting = ref(false)
const failed = ref(false)
const networks = ref<Network[]>([])
const index = ref(0)
const network = computed(() => networks.value[index.value])
const mode = ref<'admin' | 'view'>('view')
const url = computed(() => network.value?.[mode.value])
// Inline SVG needs no data: or blob: exception in the host's image policy.
const image = computed(() => {
  if (!url.value) return
  const { data, size } = encode(url.value, { ecc: 'M', border: 4, boostEcc: false })
  const path = data
    .map((row, y) => row.map((black, x) => (black ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')).join(''))
    .join('')
  return { path, size }
})
const copied = ref<boolean>()
let attempt = 0
async function copy(value: string) {
  const id = ++attempt
  let ok = false
  try {
    await navigator.clipboard.writeText(value)
    ok = true
  } catch {
    // Leave the displayed URL selectable for manual copying.
  }
  if (id === attempt && url.value === value) copied.value = ok
}
async function activeLinks(): Promise<Network[]> {
  if (readOnly()) return []
  for (const kind of ['viewKey', 'adminKey'] as const) {
    if (props.operations.commands.unknown[kind] && (await props.operations.query(kind)) === 'unknown')
      throw new Error('unresolved')
  }
  const access = await api.webAccess()
  if (access.error) throw new Error('unavailable')
  if (!access.running || readOnly()) return []
  return access.urls.map((item) => ({
    name: item.name,
    ip: new URL(item.url).hostname,
    view: item.url,
    admin: item.adminUrl ?? undefined,
  }))
}
async function load() {
  if (waiting.value) return
  waiting.value = true
  failed.value = false
  try {
    networks.value = await activeLinks()
  } catch {
    failed.value = true
  } finally {
    waiting.value = false
  }
}
onMounted(load)
function select(i: number, admin: boolean) {
  attempt++
  index.value = i
  mode.value = admin && network.value?.admin ? 'admin' : 'view'
  copied.value = undefined
}
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && emit('close')">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-60 bg-black/45" />
      <DialogContent
        :aria-describedby="undefined"
        class="link-dialog fixed z-60 inset-0 m-auto w-[29rem] max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] h-fit ui-panel shadow-xl text-sm text-strong flex flex-col"
      >
        <header class="shrink-0 flex gap-2 px-4 py-2.5 items-center border-b border-line">
          <Icon name="qr" :size="20" class="text-accent" />
          <DialogTitle class="flex-1 font-semibold text-base">{{ l['common.openPhone'] }}</DialogTitle>
          <DialogClose
            class="ctl-focus ctl-icon-compact grid place-items-center cursor-pointer text-muted hover:text-strong"
            :aria-label="l['common.close']"
            data-testid="qr-close"
          >
            <UiIcon name="close" :size="16" />
          </DialogClose>
        </header>
        <div v-if="url" class="content flex flex-col min-h-0 px-4 pb-4 pt-3">
          <ToggleGroupRoot
            v-if="network?.admin"
            type="single"
            orientation="horizontal"
            :aria-label="t.connectionMode"
            class="ctl-segments ctl-standard shrink-0 shadow-sm"
            :model-value="mode"
            @update:model-value="$event && select(index, $event === 'admin')"
          >
            <ToggleGroupItem value="view" class="ctl-segment flex-1" data-testid="qr-view">{{
              l['settings.remote.view']
            }}</ToggleGroupItem>
            <ToggleGroupItem value="admin" class="ctl-segment flex-1" data-testid="qr-admin">{{
              l['settings.remote.admin']
            }}</ToggleGroupItem>
          </ToggleGroupRoot>
          <p class="text-xs mt-2" :class="mode === 'admin' ? 'text-warn font-medium' : 'text-muted'">
            {{ mode === 'admin' ? t.privateLink : t.viewLink }}
          </p>
          <div class="qr-grid grid min-h-0 gap-5 my-4">
            <svg
              v-if="image"
              data-testid="qr-code"
              role="img"
              aria-label="QR Code"
              class="code place-self-center rounded-lg bg-white aspect-square max-h-full"
              shape-rendering="crispEdges"
              :viewBox="'0 0 ' + image.size + ' ' + image.size"
            >
              <path fill="black" :d="image.path" />
            </svg>
            <div class="min-h-0 min-w-0 flex flex-col">
              <h3 class="text-muted text-xs font-medium mb-1">
                {{ t.network }} <span v-if="networks.length > 3" class="tabular-nums">({{ networks.length }})</span>
              </h3>
              <RadioGroupRoot
                class="ui-scroll divide-y divide-line"
                :model-value="index"
                :aria-label="t.network"
                orientation="vertical"
                @update:model-value="select(Number($event), mode === 'admin')"
              >
                <label
                  v-for="(entry, i) in networks"
                  :key="entry.ip"
                  class="ctl-option cursor-pointer flex items-center gap-2.5 px-0.75 py-1.25 focus-within:(outline-2 -outline-offset-2 outline-[var(--colors-focus)])"
                >
                  <RadioGroupItem
                    :value="i"
                    :aria-label="entry.name + ' ' + entry.ip"
                    class="outline-none ctl-check shrink-0 grid place-items-center rounded-full border border-muted aria-checked:border-accent cursor-pointer"
                  >
                    <RadioGroupIndicator class="bg-accent rounded-full size-2.5" />
                  </RadioGroupItem>
                  <span class="network min-w-0 flex-1">
                    <span class="block font-medium truncate" :title="entry.name">{{ entry.name }}</span>
                    <span class="block shrink-0 text-xs font-mono text-muted">{{ entry.ip }}</span>
                  </span>
                </label>
              </RadioGroupRoot>
            </div>
          </div>
          <div class="copy flex items-center gap-3 border-t border-line pt-3">
            <span
              class="min-w-0 flex-1 wrap-anywhere text-balance font-mono text-xs text-chip select-text"
              data-testid="qr-url"
              >{{ url }}</span
            >
            <button
              class="ctl-primary ctl-standard min-w-24"
              data-testid="qr-copy"
              aria-live="polite"
              @click="copy(url)"
            >
              {{ copied ? l['webAccess.copied'] : t.copyLink }}
            </button>
          </div>
          <span v-if="copied === false" class="text-xs text-bad" role="alert">{{ t.copyError }}</span>
        </div>
        <p v-else-if="waiting" class="p-4" role="status">{{ t.waiting }}</p>
        <div v-else class="p-4 flex gap-2 items-center">
          <span class="flex-1" role="alert">{{ failed ? t.readError : l['webAccess.noAddress'] }}</span>
          <button data-testid="qr-retry" class="ctl-button ctl-standard" @click="load">{{ t.retry }}</button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
<style scoped>
.qr-grid {
  grid-template-columns: 11.75rem minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
.code {
  width: 11.75rem;
}
@media (max-width: 440px), (max-height: 450px) {
  .network {
    @apply flex items-center justify-between gap-2;
  }
  .qr-grid {
    @apply my-2;
  }
  .copy {
    @apply pt-1.5;
  }
}
@media (max-width: 440px) {
  .qr-grid {
    grid-template-columns: minmax(0, 1fr);
    /* Keep at least one network accessible below the title on short phones. */
    grid-template-rows: minmax(0, auto) minmax(4rem, 1fr);
    @apply gap-1.5;
  }
  .code {
    width: min(11.75rem, 48vw, 32dvh);
  }
}
@media (max-height: 450px) {
  header {
    @apply py-0.75;
  }
  .content {
    @apply py-1.5 px-3;
  }
  .qr-grid {
    @apply my-1;
  }
}
@media (min-width: 441px) and (max-height: 450px) {
  .qr-grid {
    grid-template-columns: 7.25rem minmax(0, 1fr);
    @apply gap-3;
  }
  .code {
    width: 7.25rem;
  }
}
</style>
