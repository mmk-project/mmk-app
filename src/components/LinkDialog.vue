<script setup lang="ts">
import DialogPanel from './DialogPanel.vue'
import DialogHeader from './DialogHeader.vue'
import TabStrip from './TabStrip.vue'
import RadioOption from './RadioOption.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { encode } from 'uqr'
import { api, readOnly } from '@/lib/backend'
import type { SettingsOperations } from './settingsOperations'
import { DialogRoot, RadioGroupRoot, TabsContent, TabsRoot } from 'reka-ui'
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
const modes = ['view', 'admin'] as const
const mode = ref<(typeof modes)[number]>('view')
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
watch([mode, index], () => {
  attempt++
  copied.value = undefined
})
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && emit('close')">
    <DialogPanel variant="qr" class="link-dialog">
      <DialogHeader
        icon="qr"
        :title="l['common.openPhone']"
        :close-label="l['common.close']"
        close-test-id="qr-close"
      />
      <TabsRoot v-if="network?.view" v-model="mode" class="flex flex-col min-h-0">
        <TabStrip
          :tabs="modes"
          :aria-label="t.connectionMode"
          class="shrink-0 shadow-[inset_0_-1px_0_var(--colors-line)]"
          button-class="flex-1"
          v-slot="{ item }"
        >
          {{ l[item === 'view' ? 'settings.remote.view' : 'settings.remote.admin'] }}
        </TabStrip>
        <TabsContent v-for="id in modes" :key="id" :value="id" class="ui-focus min-h-0 flex flex-col">
          <p v-if="!url" class="ui-empty-list" role="status">{{ t.adminUnavailable }}</p>
          <div v-else class="content flex flex-col min-h-0 px-4 pb-4">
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
                  v-model="index"
                  :aria-label="t.network"
                  orientation="vertical"
                >
                  <RadioOption
                    v-for="(entry, i) in networks"
                    :key="entry.ip"
                    :value="i"
                    :label="entry.name + ' ' + entry.ip"
                    row
                  >
                    <span class="network min-w-0 flex-1">
                      <span class="block font-medium truncate" :title="entry.name">{{ entry.name }}</span>
                      <span class="block shrink-0 text-xs font-mono text-muted">{{ entry.ip }}</span>
                    </span>
                  </RadioOption>
                </RadioGroupRoot>
              </div>
            </div>
            <div class="copy flex items-center gap-3 border-t border-line pt-3">
              <span
                class="min-w-0 flex-1 wrap-anywhere text-balance font-mono text-xs text-chip select-text"
                data-testid="qr-url"
                >{{ url }}</span
              >
              <button class="ctl-primary ctl-standard min-w-24" data-testid="qr-copy" aria-live="polite" @click="copy(url)">
                {{ copied ? l['webAccess.copied'] : t.copyLink }}
              </button>
            </div>
            <span v-if="copied === false" class="text-xs text-bad" role="alert">{{ t.copyError }}</span>
          </div>
        </TabsContent>
      </TabsRoot>
      <p v-else-if="waiting" class="p-4" role="status">{{ t.waiting }}</p>
      <div v-else class="p-4 flex gap-2 items-center">
        <span class="flex-1" role="alert">{{ failed ? t.readError : l['webAccess.noAddress'] }}</span>
        <button data-testid="qr-retry" class="ctl-button ctl-standard" @click="load">{{ t.retry }}</button>
      </div>
    </DialogPanel>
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
