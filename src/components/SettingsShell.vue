<script setup lang="ts" generic="F extends object">
// The shell of both settings pages (this app's, and a viewer's on another device): a side list of sections, a row of
// tabs on top when narrow, swiped sideways on a phone; each section a title over a card of rows; a bar at the foot
// with 關閉. The pages give the tabs, the rows of each, and what else goes in the bar.
// With `form`, the content is a form whose submit is `submit`, and the tabs show only once there is one: each
// section's rows get it, not null.
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { ref } from 'vue'
import { t } from '@/lib/i18n'
import { useNarrow } from '@/lib/media'
import { useBack, useEscape } from '@/lib/nav'
import type { SettingsTab } from '@/lib/settingsTabs'
import { useTabSwipe } from '@/lib/tabSwipe'

const props = defineProps<{
  tabs: readonly SettingsTab[]
  /** The page's form, null until it is loaded. Left out: no form. */
  form?: F | null
  /** Said in place of the sections (still loading, or not allowed). */
  instead?: string
}>()
const emit = defineEmits<{ submit: [] }>()
const tab = defineModel<string>('tab', { required: true })
defineSlots<{
  /** A section's rows; `form`, on a page that has one, is it (not null). */
  default(p: { tab: SettingsTab; form: F }): unknown
  /** Under a section's title, over its rows. */
  intro?(p: { tab: SettingsTab }): unknown
  /** The foot bar, before 關閉. */
  footer?(): unknown
  /** The foot bar, after 關閉. */
  actions?(): unknown
  /** Beside the page: its dialogs. */
  extra?(): unknown
}>()

const back = useBack()
useEscape(back)
const narrow = useNarrow()
const root = ref<HTMLElement | null>(null)
// On a phone the tabs are a row on top: swipe sideways over the page to the next.
const pane = ref<HTMLElement | null>(null)
useTabSwipe(root, () => props.tabs.map((x) => x.key), tab, narrow, pane)
</script>

<template>
  <TabsRoot
    ref="root"
    v-model="tab"
    as="main"
    :orientation="narrow ? 'horizontal' : 'vertical'"
    class="page max-sm:flex-col"
    min-h-0
    flex
    overflow-hidden
  >
    <TabsList
      :aria-label="t('settings.general.sections')"
      shrink-0
      :class="narrow ? 'tab-bar bleed-app' : 'flex flex-col w-32 bg-panel border-r border-line overflow-y-auto'"
    >
      <TabsTrigger
        v-for="tb in tabs"
        :key="tb.key"
        :value="tb.key"
        class="tab-item sm:(justify-start shrink-0) aria-[selected=true]:!shadow-[inset_-2px_0_currentColor]"
      >
        {{ t(tb.text) }}
      </TabsTrigger>
    </TabsList>
    <component
      :is="form === undefined ? 'div' : 'form'"
      flex-1
      flex
      flex-col
      min-w-0
      min-h-0
      @submit.prevent="emit('submit')"
    >
      <div ref="pane" flex-1 min-h-0 overflow-auto px-6 py-4 max-sm:p-3>
        <p v-if="instead" class="empty">{{ instead }}</p>
        <template v-else-if="form !== null">
          <TabsContent v-for="tb in tabs" :key="tb.key" :value="tb.key" max-w-2xl outline-none>
            <h3 mb-3 text-base font-semibold>{{ t(tb.title) }}</h3>
            <slot name="intro" :tab="tb" />
            <div class="card" rounded-xl divide-y divide-line>
              <slot :tab="tb" :form="form as F" />
            </div>
          </TabsContent>
        </template>
      </div>
      <footer flex items-center justify-end gap-2 px-6 py-2 bg-panel border-t border-line max-sm:px-3>
        <slot name="footer" />
        <button type="button" class="btn" min-w-20 @click="back">{{ t('common.close') }}</button>
        <slot name="actions" />
      </footer>
    </component>
    <slot name="extra" />
  </TabsRoot>
</template>
