<script setup lang="ts">
import DialogPanel from './DialogPanel.vue'
import DialogHeader from './DialogHeader.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import GroupCheckbox from './GroupCheckbox.vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import {
  DialogRoot,
  DialogTitle,
  DialogClose,
  CheckboxGroupRoot,
  ToastViewport,
  useToastManager,
} from 'reka-ui'
import AppToast, { trimToasts } from './AppToast.vue'
import UiIcon from './UiIcon.vue'
import { api } from '@/lib/backend'
import { host, lang, t } from '@/lib/i18n'
import { compact, dur, when } from '@/lib/format'
import type { FightSummary } from '@/types'

type Row = FightSummary & { name: string }
const props = defineProps<{
  rows: Row[]
  viewing: number
  viewer: boolean
  scope: string
}>()
const selected = defineModel<number[]>('selected', { required: true })
const emit = defineEmits<{ view: [id: number]; removed: [ids: number[]] }>()
const copy = computed(
  () =>
    ({
      'zh-TW': {
        warning: '警告',
        live: '進行中',
        viewing: '查看中',
        remove: '刪除已選紀錄',
        folder: '紀錄資料夾',
        viewer: '檢視端只能查看與回放。',
        info: '資訊',
        removeTitle: (n: number) => '永久刪除 ' + n + ' 場戰鬥紀錄？',
        confirm: '刪除後無法復原。請確認以下場次。',
        sending: '匯出戰鬥紀錄',
        busy: '正在建立 JSON 檔案…',
        failed: '匯出失敗',
        retry: '重試',
      },
      en: {
        warning: 'Warning',
        live: 'In progress',
        viewing: 'Viewing',
        remove: 'Delete selected fights',
        folder: 'Records folder',
        viewer: 'View and replay only.',
        info: 'Information',
        removeTitle: (n: number) => 'Permanently delete ' + n + (n === 1 ? ' battle record?' : ' battle records?'),
        confirm: 'Deletion is permanent. Check the fights below.',
        sending: 'Export fight',
        busy: 'Creating JSON file…',
        failed: 'Export failed',
        retry: 'Retry',
      },
      ja: {
        warning: '警告',
        live: '進行中',
        viewing: '表示中',
        remove: '選択した記録を削除',
        folder: '記録フォルダー',
        viewer: '閲覧と再生のみ可能です。',
        info: '情報',
        removeTitle: (n: number) => '戦闘記録 ' + n + ' 件を完全に削除しますか？',
        confirm: '削除後は復元できません。以下の戦闘を確認してください。',
        sending: '戦闘記録の出力',
        busy: 'JSON ファイルを作成中…',
        failed: '出力に失敗しました',
        retry: '再試行',
      },
    })[lang.value],
)
const saved = computed(() => props.rows.filter((r) => !r.current).map((r) => r.id))
const list = ref<HTMLElement>()
const removeButton = ref<HTMLButtonElement>()
const { add, close, toasts } = useToastManager()
function notify(title: string) {
  add({ title })
  trimToasts(toasts.value, close, 3)
}
const pending = shallowRef<Row[]>([])
let confirmedScope = ''
const attempt = shallowRef<Row>()
const exportError = ref('')
const retryIndex = ref('')
watch(
  () => [props.scope, props.viewer] as const,
  ([scope, viewer]) => {
    if (!scope && !viewer) return
    pending.value = []
    attempt.value = undefined
    selected.value = []
    retryIndex.value = ''
  },
)
const busy = ref(false)
const dismissExport = ref<HTMLButtonElement>()
let exportButton: HTMLElement | undefined
function label(row: Row) {
  return row.name || t('character.unknownZone')
}
function key(row: Row) {
  return label(row) + ' · ' + when(row.start)
}
function focusView() {
  const rows = list.value
  const target =
    rows?.querySelector<HTMLElement>('[aria-current=true]') ?? rows?.querySelector<HTMLElement>('[data-view]')
  target?.focus()
}
async function openFolder() {
  if (props.viewer || busy.value) return
  busy.value = true
  try {
    await api.openRecordsDir()
  } catch (e) {
    notify(t('history.openFolderFailed', { e: host(e) }))
  } finally {
    busy.value = false
  }
}
function ask() {
  if (props.viewer || busy.value) return
  confirmedScope = props.scope
  pending.value = props.rows.filter((r) => !r.current && selected.value.includes(r.id)).map((r) => ({ ...r }))
}
function matches(row: Row) {
  return props.rows.some((r) => r.id === row.id && r.start === row.start && r.current === row.current)
}
async function erase(indexOnly = false) {
  if (props.viewer || busy.value) return
  const scope = indexOnly ? retryIndex.value : confirmedScope
  const rows = indexOnly ? [] : pending.value
  if (!scope || (!indexOnly && !rows.length)) return
  if (
    !indexOnly &&
    (scope !== props.scope ||
      rows.length !== selected.value.length ||
      !rows.every((r) => matches(r) && selected.value.includes(r.id)))
  ) {
    pending.value = []
    notify(t('history.changed'))
    return
  }
  busy.value = true
  try {
    const keys = rows.map(({ id, start }) => ({ id, start }))
    const { removed, failed, indexSaved } = await api.deleteFights(scope, keys)
    if (props.viewer || (props.scope && scope !== props.scope)) return
    retryIndex.value = indexSaved ? '' : scope
    if (removed.length) {
      selected.value = selected.value.filter((id) => !removed.includes(id))
      emit('removed', removed)
    }
    const n = removed.length
    if (failed.length) notify(t('history.deletePartial', { n, failed: failed.length }))
    else if (!indexOnly) notify(t('history.deletedN', { n }))
    else if (indexSaved) notify(t('history.indexSaved'))
    if (!indexSaved) notify(t('history.indexFailed'))
  } catch (e) {
    if (!props.scope || scope === props.scope) notify(t('history.deleteFailed', { e: host(e) }))
  } finally {
    busy.value = false
    pending.value = []
  }
}
async function send(row: Row, event?: MouseEvent) {
  if (props.viewer || busy.value) return
  if (!matches(row)) {
    attempt.value = undefined
    notify(t('history.changed'))
    return
  }
  if (event) exportButton = event.currentTarget as HTMLElement
  const scope = props.scope
  attempt.value = { ...row }
  busy.value = true
  try {
    const message = t('history.exported', { path: await api.exportFight(scope, row) })
    if (props.viewer || scope !== props.scope) return
    attempt.value = undefined
    notify(message + ' ' + key(row))
  } catch (e) {
    exportError.value = host(e)
  } finally {
    busy.value = false
  }
  await nextTick()
  dismissExport.value?.focus()
}
</script>
<template>
  <DialogPanel variant="history" @open-auto-focus.prevent="focusView" @interact-outside.prevent>
    <DialogHeader :title="t('common.fightHistory')" :close-label="t('common.close')" />
    <CheckboxGroupRoot
      v-model="selected"
      :all-values="saved"
      :roving-focus="false"
      :disabled="viewer || busy"
      class="flex flex-col min-h-0"
    >
      <div
        v-if="!viewer"
        class="flex items-center justify-between bg-raised border-y border-line-strong py-1 px-2 sm:px-3"
      >
        <label class="ctl-option flex items-center gap-2 px-2 cursor-pointer">
          <GroupCheckbox parent data-testid="all" :aria-label="t('history.selectAll')" :disabled="!saved.length" />{{
            t('history.selectAll')
          }}
        </label>
        <button
          class="remove ctl-focus ctl-icon grid place-items-center rounded-lg cursor-pointer disabled:cursor-default"
          ref="removeButton"
          data-testid="remove"
          :title="copy.remove"
          :aria-label="copy.remove"
          :disabled="!selected.length || busy"
          @click="ask"
        >
          <UiIcon name="trash" :size="16" />
        </button>
      </div>
      <div ref="list" class="ui-scroll">
        <div
          v-for="row in rows"
          :key="row.id"
          class="relative flex items-center px-2 gap-1.5 sm:(px-3 gap-2) border-b border-line"
          :class="[selected.includes(row.id) ? 'bg-accent/15' : 'hover:bg-raised', { showing: viewing === row.id }]"
        >
          <label
            v-if="!viewer"
            class="relative z-1 ctl-option flex items-center px-2"
            :class="row.current ? 'cursor-default' : 'cursor-pointer'"
          >
            <GroupCheckbox
              :data-testid="'check-' + row.id"
              :aria-label="t('history.selectOne', { time: key(row) })"
              :title="row.current ? t('history.liveNotDeletable') : undefined"
              :disabled="row.current"
              :value="row.id"
              indicator-id="checked"
            />
          </label>
          <DialogClose
            data-view
            :data-testid="'view-' + row.id"
            :aria-current="viewing === row.id || undefined"
            class="after:(content-empty absolute inset-0) ctl-row flex-1 min-w-0 flex flex-col items-start gap-0.5 py-2 short:py-1 text-left cursor-pointer wrap-anywhere focus-visible:(outline-2 -outline-offset-2 outline-[var(--colors-focus)])"
            @click="emit('view', row.id)"
          >
            <span class="flex flex-wrap items-center gap-x-2">
              <b class="font-semibold">{{ label(row) }}</b>
              <span v-if="row.current" class="text-xs text-[var(--colors-guaranteed)]">{{ copy.live }}</span>
              <span v-if="viewing === row.id" class="text-xs text-accent font-semibold">{{ copy.viewing }}</span>
            </span>
            <span class="flex flex-wrap gap-x-4 text-xs text-muted tabular-nums">
              <time>{{ when(row.start) }}</time>
              <span
                >{{ dur(row.duration) }} · {{ t('common.peopleN', { n: row.actors }) }} · {{ compact(row.total) }}</span
              >
            </span>
            <span v-if="row.player" class="text-xs text-muted">{{ row.player }}</span>
          </DialogClose>
          <button
            v-if="!viewer"
            class="relative z-1 ctl-focus ctl-icon grid place-items-center rounded-lg cursor-pointer hover:bg-hover"
            :data-testid="'export-' + row.id"
            :title="t('history.exportJson')"
            :aria-label="t('history.exportOne', { time: key(row) })"
            @click="send(row, $event)"
          >
            <UiIcon name="download" :size="18" />
          </button>
        </div>
        <p v-if="!rows.length" class="text-muted p-4">{{ t('history.empty') }}</p>
      </div>
    </CheckboxGroupRoot>
    <p class="px-4 py-2 text-xs text-muted wrap-anywhere" data-testid="feedback">
      {{ viewer ? copy.viewer : t('history.hintDesktop') }}
    </p>
    <footer class="ui-history-actions">
      <button
        v-if="!viewer && retryIndex"
        data-testid="retry-index"
        class="ctl-button ctl-standard"
        :disabled="busy"
        @click="erase(true)"
      >
        {{ t('history.retryIndex') }}
      </button>
      <button v-if="!viewer" data-testid="folder" class="ctl-button ctl-standard" @click="openFolder">
        <UiIcon name="file" :size="16" />{{ copy.folder }}
      </button>
      <DialogClose class="ctl-button ctl-standard">{{ t('common.close') }}</DialogClose>
    </footer>

    <ToastViewport
      :label="t('common.notifications')"
      class="fixed bottom-3 right-3 sm:(top-4 bottom-auto) z-65 flex flex-col gap-2 w-80 max-w-[calc(100vw-1.5rem)]"
    />
    <AppToast
      v-for="toast in toasts"
      :key="toast.id"
      :toast="toast"
      :locale="lang"
      icon="info"
      :icon-label="copy.info"
      data-testid="history-result"
      close-test-id="history-result-close"
    />
    <ConfirmDialog
      size="list"
      :open="!!pending.length"
      :warning="copy.warning"
      :title="copy.removeTitle(pending.length)"
      :cancel="t('common.cancel')"
      cancel-test-id="cancel-delete"
      :busy="busy"
      @cancel="pending = []"
      @close-auto-focus.prevent="selected.length ? removeButton?.focus() : focusView()"
    >
      <template #description>{{ copy.confirm }}</template>
      <ol class="ui-scroll -mx-4">
        <li
          v-for="row in pending"
          :key="row.id"
          class="flex flex-wrap items-center justify-between gap-x-3 py-2 px-4 border-t border-line wrap-anywhere"
        >
          <span>{{ label(row) }}</span><time class="tabular-nums text-xs text-muted">{{ when(row.start) }}</time>
        </li>
      </ol>
      <template #actions>
        <button data-testid="confirm-delete" class="ctl-danger ctl-standard" :disabled="busy" @click="erase()">
          {{ t('history.deleteN', { n: pending.length }) }}
        </button>
      </template>
    </ConfirmDialog>

    <DialogRoot
      :open="!!attempt"
      @update:open="
        (open) => {
          if (!open && !busy) attempt = undefined
        }
      "
    >
      <DialogPanel
        variant="export"
        data-testid="export-dialog"
        @close-auto-focus.prevent="exportButton?.focus()"
        @interact-outside.prevent
      >
        <DialogTitle class="flex gap-2 items-center font-semibold text-base px-4 py-3">
          <UiIcon v-if="!busy" name="error" :size="20" class="text-bad" :label="t('status.error')" />
          {{ busy ? copy.sending : copy.failed }}
        </DialogTitle>
        <div class="ui-scroll px-4 pb-3 wrap-anywhere">
          <p v-if="attempt">{{ key(attempt) }}</p>
          <p role="status" class="mt-3 text-chip">{{ busy ? copy.busy : exportError }}</p>
        </div>
        <footer v-if="!busy && attempt" class="ui-history-actions">
          <DialogClose as-child
            ><button ref="dismissExport" data-testid="dismiss-export" class="ctl-button ctl-standard">
              {{ t('common.close') }}
            </button></DialogClose
          >
          <button class="ctl-primary ctl-standard" data-testid="retry-export" @click="send(attempt)">
            {{ copy.retry }}
          </button>
        </footer>
      </DialogPanel>
    </DialogRoot>
  </DialogPanel>
</template>
<style scoped>
.showing {
  box-shadow: inset 3px 0 var(--colors-accent);
}
.remove {
  @apply text-bad border border-bad/60 bg-panel enabled:hover:bg-bad/20;
}
.remove:disabled {
  opacity: var(--risk-disabled);
}
:root[data-theme='warm'] .remove:enabled {
  @apply bg-bad/10 border-bad;
}
</style>
