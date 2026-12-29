<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ToastProvider } from 'reka-ui'
import { guildText } from '@/components/guildText'
import GuildChat from '@/components/GuildChat.vue'
import { api } from '@/lib/backend'
import { guildLabel, pick } from '@/lib/chat'
import { lang, t } from '@/lib/i18n'
import { usePersisted } from '@/lib/persisted'
import { chatKey, useChatStore } from '@/stores/chat'
import type { ChatGuilds } from '@/types'
import { report } from '@/lib/report'

const chat = useChatStore()

/** The game services and guilds whose lines are kept. */
const guilds = ref<ChatGuilds>({ regions: [] })
/** What is chosen is remembered by this device; when it is no longer kept, the guild heard last is shown. */
const want = usePersisted<{ region: string; guild: string } | null>('mmk.chat.guild', null)
const region = ref('')
const guild = ref('')
/** Every guild kept, one list: a game version and a guild id make one choice, shown as "台版・name". */
const choices = computed(() =>
  guilds.value.regions.flatMap((r) =>
    r.guilds.map((g) => {
      const name = guildLabel(g, t('chat.unknownGuild'))
      return { key: chatKey(r.region, g.id), region: r.region, id: g.id, name }
    }),
  ),
)
const key = computed(() => chatKey(region.value, guild.value))

const failed = ref(false)
let request = 0
async function listGuilds() {
  const id = ++request
  try {
    const next = await api.guildChatGuilds()
    if (id !== request) return
    failed.value = false
    guilds.value = next
    const at = pick(next, region.value ? { region: region.value, guild: guild.value } : want.value)
    region.value = at?.region ?? ''
    guild.value = at?.guild ?? ''
  } catch (e) {
    if (id !== request) return
    failed.value = true
    report('guildChatGuilds')(e)
  }
}
function choose(k: string) {
  const c = choices.value.find((x) => x.key === k)
  if (!c) return
  region.value = c.region
  guild.value = c.id
  want.value = { region: c.region, guild: c.id }
}
onMounted(listGuilds)
watch(() => chat.missed, listGuilds)
watch(
  () => chat.tick,
  () => {
    const l = chat.last
    if (
      l &&
      !guilds.value.regions.some(
        (r) => r.region === l.region && r.guilds.some((g) => g.id === l.guild && (g.name || !l.name)),
      )
    )
      void listGuilds()
  },
)
</script>
<template>
  <button v-if="failed" class="ctl-button ctl-standard" @click="listGuilds">{{ guildText(lang).retry }}</button>
  <ToastProvider v-if="guild && region" :duration="8000" :limit="3">
    <GuildChat
      header="#page-header"
      :selected="key"
      @update:selected="choose"
      :guilds="choices"
      :query="api.guildChat"
      :heard="chat.heard"
      :missed="chat.missed"
      day=""
      search=""
      :locale="lang"
    />
  </ToastProvider>
  <p v-else class="text-muted p-3">{{ t('chat.empty') }}</p>
</template>
