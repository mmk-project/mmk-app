import type { Status } from '@/types'
import type { UiIconName } from './UiIcon.vue'
import { LANGS, TABLES, text, type Lang } from '@/lib/localeText'
import type { Problem, Key, Numeric, Tab, Target } from './settingsDraft'
import type { Command } from './settingsRisks'
import { settingsText } from './settingsText'

// NumberField emits raw text during editing, but numeric commits on blur and when stepping.
// Keep an invalid or empty draft intact until the value actually changes.
export function settingsNumbers<K extends string>(
  props: {
    locale: Lang
    draft: {
      raw: Partial<Record<K, string>>
      value: Record<K, unknown>
      errors: Partial<Record<K, Problem>>
      input(key: K, raw: string): void
      check(key: K): void
    }
  },
  bounds: Record<K, readonly [number, number, string]>,
) {
  function value(key: K) {
    const raw = props.draft.raw[key]
    return raw === '' ? null : Number(raw ?? props.draft.value[key])
  }
  function numberField(key: K) {
    return {
      locale: props.locale,
      inputId: key,
      modelValue: value(key),
      min: bounds[key][0],
      max: bounds[key][1],
      invalid: !!props.draft.errors[key],
      allowInvalid: true,
      onInput: (raw: string) => props.draft.input(key, raw),
      onCheck: () => props.draft.check(key),
      'onUpdate:modelValue': (next: number | undefined) => {
        if (next === undefined || next === value(key)) return
        props.draft.input(key, String(next))
        props.draft.check(key)
      },
    }
  }
  function error(key: K) {
    const issue = props.draft.errors[key]
    if (!issue) return ''
    return settingsText(props.locale)[issue] + (issue === 'integer' ? '' : bounds[key][issue === 'min' ? 0 : 1])
  }
  return { numberField, error }
}

export type PushState = 'available' | 'denied' | 'install' | 'unsupported' | 'unknown'
export type Capabilities = { manage: boolean; push: PushState; awake: boolean; capturing: boolean; abyssReporting?: Status['abyssReporting'] }
export function settingsTabs(target: Target, awake: boolean): Tab[] {
  if (target === 'viewer')
    return ['system', 'combat', 'notify', ...(awake ? ['awake' as const] : []), 'link', 'about']
  return ['system', 'combat', 'notify', 'web', 'dev', 'about']
}

type Choice = { value: string; text: string }
type ChoiceKey = Exclude<Key, Numeric | 'from' | 'to'>
type Row = { label: string; hint?: string } & (
  | { kind: 'number'; key: Numeric; unit?: string }
  | { kind: 'select' | 'radio'; key: ChoiceKey; choices: Choice[] }
  | { kind: 'switch'; key: ChoiceKey | 'awake'; disabled?: boolean }
  | { kind: 'action'; key: 'reconnect' | 'resetZoom' | 'qr-web' | 'trial'; button: string; disabled?: boolean }
  | { kind: 'delivery'; key: 'channels' | 'range' }
  | { kind: 'command'; key: Command }
  | { kind: 'folder'; key: 'folder' }
  | { kind: 'openFolder'; key: 'openFolder' }
  | { kind: 'info'; key: string; value?: string }
)
type Group = { title: string; icon: UiIconName; rows: Row[]; deviceOnly?: boolean }

export function settingsGroups(
  tab: Tab,
  target: Target,
  locale: Lang,
  caps: Capabilities,
  desktop: boolean,
  canTrial = false,
  canLink = false,
  devices?: { name: string; description: string }[],
): Group[] {
  const l = TABLES[locale],
    t = settingsText(locale)
  const viewer = target === 'viewer',
    remote = target === 'host'
  const language: Row = {
    kind: 'select',
    key: 'language',
    label: l['settings.general.language'],
    choices: [
      { value: 'auto', text: viewer ? l['settings.general.languageBrowser'] : l['settings.general.languageSystem'] },
      { value: 'region', text: l['settings.general.languageRegion'] },
      ...LANGS,
    ],
  }
  const toggle = (key: ChoiceKey | 'awake', label: string, hint?: string, disabled = false): Row => ({
    key,
    label,
    hint,
    kind: 'switch',
    disabled,
  })
  const info = (key: string, label: string, value?: string, hint?: string): Row => ({
    kind: 'info',
    key,
    label,
    value,
    hint,
  })
  const party: Group = {
    title: t.party,
    icon: 'meter',
    deviceOnly: remote,
    rows: [
      toggle('showPets', l['settings.fights.showPets']),
      toggle('foldPets', l['settings.fights.mergeSummons']),
      toggle('hideSmall', l['common.hideUnder1'], t.hideHint),
      {
        kind: 'number',
        key: 'smooth',
        label: l['settings.fights.smoothing'],
        unit: l['settings.fights.unitFrames'],
      },
    ],
  }
  switch (tab) {
    case 'system': {
      const appearance: Group = {
        title: t.appearance,
        icon: 'window',
        deviceOnly: remote,
        rows: [
          {
            kind: 'radio',
            key: 'units',
            label: l['settings.general.units'],
            choices: [
              { value: 'cjk', text: l['common.cjkUnits'] },
              { value: 'en', text: l['common.enUnits'] },
            ],
          },
          toggle('hideMembership', l['settings.progress.hideMembership']),
        ],
      }
      if (viewer) {
        const rows: Row[] = [language]
        if (desktop)
          rows.push({
            kind: 'select',
            key: 'nav',
            label: l['viewerSettings.sideMenu'],
            choices: [
              { value: 'full', text: l['viewerSettings.iconsAndNames'] },
              { value: 'icon', text: l['viewerSettings.iconsOnly'] },
              { value: 'hidden', text: l['nav.hideSidebar'] },
            ],
          })
        return [{ title: t.device, icon: 'phone', rows }, appearance]
      }
      return [
        {
          title: t.general,
          icon: 'settings',
          rows: [
            language,
            {
              kind: 'select',
              key: 'updateRate',
              label: l['settings.general.updateRate'],
              hint: l['settings.general.updateRateHint'],
              choices: [
                ...[10, 15, 30, 60].map(n => ({ value: String(n), text: text(locale, 'settings.general.updatesPerSecond', { n }) })),
                { value: 'display', text: l['settings.general.syncDisplay'] },
                { value: 'unlimited', text: l['settings.general.unlimited'] },
              ],
            },
            toggle('tray', l['settings.general.startInTray']),
            {
              kind: 'radio',
              key: 'close',
              label: l['settings.general.onClose'],
              hint: l['settings.general.onCloseHint'],
              choices: [
                { value: 'tray', text: l['settings.general.closeToTray'] },
                { value: 'quit', text: l['settings.general.closeQuit'] },
              ],
            },
          ],
        },
        appearance,
        {
          title: l['settings.tab.capture'],
          icon: 'target',
          rows: [
            {
              kind: 'select',
              key: 'region',
              label: l['settings.general.region'],
              hint: l['settings.general.regionAutoHint'] + l['settings.general.regionRestartOnSwitch'],
              choices: [
                { value: 'auto', text: l['settings.general.auto'] },
                { value: 'tw', text: l['common.regionTw'] },
                { value: 'jp', text: l['common.regionJp'] },
              ],
            },
            remote
              ? info('nic', l['settings.capture.nic'], undefined, t.nicOnly)
              : {
                  kind: 'select',
                  key: 'nic',
                  label: l['settings.capture.nic'],
                  choices: [
                    { value: 'auto', text: l['settings.capture.nicAuto'] },
                    ...(devices?.map((d) => ({ value: d.name, text: d.description || d.name })) ?? [
                      { value: 'ethernet', text: t.ethernet },
                      { value: 'wifi', text: 'Wi-Fi' },
                    ]),
                  ],
                },
            { kind: 'number', key: 'port', label: l['settings.general.serverPort'], hint: t.gamePort },
          ],
        },
      ]
    }
    case 'combat':
      if (viewer) {
        party.rows.push(toggle('personal', l['common.summaryCardsCountOnly']), {
          kind: 'action',
          key: 'resetZoom',
          label: l['viewerSettings.dpsChartZoom'],
          button: l['viewerSettings.reset'],
        })
        return [party]
      }
      return [
        {
          title: l['common.fightHistory'],
          icon: 'analysis',
          rows: [
            {
              kind: 'number',
              key: 'idle',
              label: l['settings.fights.split'],
              hint: l['settings.fights.splitHint'],
              unit: l['settings.fights.unitSeconds'],
            },
            {
              kind: 'number',
              key: 'days',
              label: l['settings.fights.keep'],
              hint: t.retention,
              unit: l['settings.fights.unitDays'],
            },
            toggle('field', l['settings.fights.recordField'], l['settings.fights.recordFieldHint']),
            {
              kind: 'number',
              key: 'people',
              label: l['settings.fights.chartActors'],
              hint: l['settings.fights.chartActorsHint'],
              unit: l['settings.fights.unitPlayers'],
            },
          ],
        },
        party,
      ]
    case 'web':
      return [
        {
          title: t.link,
          icon: 'globe',
          rows: [
            toggle('web', l['settings.remote.enable']),
            { kind: 'number', key: 'webPort', label: t.servicePort, hint: l['settings.remote.firewallHint'] },
            toggle('tailscale', l['settings.remote.tailscale'], t.https),
            ...(!remote
              ? [
                  {
                    kind: 'action' as const,
                    key: 'qr-web' as const,
                    label: l['common.openPhone'],
                    button: t.showCode,
                    disabled: !canLink,
                  },
                ]
              : []),
          ],
        },
        {
          title: t.keys,
          icon: 'qr',
          rows: [
            toggle('admin', l['settings.remote.admin'], l['settings.remote.adminHint']),
            { kind: 'command', key: 'viewKey', label: t.viewKey },
            { kind: 'command', key: 'adminKey', label: t.adminKey },
          ],
        },
      ]
    case 'notify': {
      if (!viewer) {
        const groups: Group[] = [
          {
            title: t.notificationSettings,
            icon: 'bell',
            rows: [
              toggle('notice', l['settings.notify.enable']),
              toggle('quiet', l['settings.notify.quiet'], l['settings.notify.quietHint']),
              { kind: 'delivery', key: 'range', label: t.range },
            ],
          },
          {
            title: t.notificationDetails,
            icon: 'list',
            rows: [{ kind: 'delivery', key: 'channels', label: l['settings.notify.where'] }],
          },
        ]
        if (!remote)
          groups.push({
            title: t.abyssCommunity,
            icon: 'globe',
            rows: [
              toggle('abyssSubscribe', t.abyssSubscribe, t.abyssSubscribeHint),
              toggle('abyssShare', t.abyssShare, t.abyssShareHint),
              info('abyssReporting', t.abyssStatus, t.reporting[caps.abyssReporting ?? 'unknown'], t.abyssRetention),
            ],
          })
        return groups
      }
      const hints = {
        install: l['viewerSettings.iphoneHint'],
        denied: l['viewerSettings.permissionDenied'],
        unsupported: l['viewerSettings.pushUnsupported'],
        unknown: t.pushUnknown,
        available: l['viewerSettings.pushWorksClosed'],
      }
      return [
        {
          title: t.deviceNotices,
          icon: 'bell',
          rows: [
            toggle('pops', l['viewerSettings.popUps'], l['viewerSettings.popUpsHint']),
            toggle('each', l['common.processingEach']),
            toggle('all', l['common.processingAll']),
            toggle('daily', l['common.dailyMissionsUnfinished']),
            toggle('weekly', l['common.weeklyMissionsUnfinished']),
            toggle('barter', l['common.barterRestock']),
            toggle('quest', l['common.questEndingSoon']),
            toggle('summonCircle', l['notice.summonCircle.title']),
            toggle('abyss', l['notice.abyss.title']),
          ],
        },
        {
          title: t.background,
          icon: 'phone',
          rows: [toggle('push', l['settings.notify.channelPush'], hints[caps.push], caps.push !== 'available')],
        },
      ]
    }
    case 'awake':
      return [
        {
          title: t.awake,
          icon: 'phone',
          rows: [
            toggle('ask', l['viewerSettings.askOnOpen']),
            toggle('awake', l['viewerSettings.keepOnNow'], l['viewerSettings.keepOnRelease']),
          ],
        },
      ]
    case 'link':
      return [
        {
          title: t.link,
          icon: 'qr',
          rows: [
            {
              kind: 'action',
              key: 'reconnect',
              label: t.reconnect,
              button: l['viewerSettings.scan'],
              hint: l['viewerSettings.rescanHint'],
            },
          ],
        },
      ]
    case 'dev':
      return [
        {
          title: l['settings.packets.log'],
          icon: 'file',
          rows: [
            toggle('save', l['settings.packets.save'], l['settings.packets.saveHint']),
            {
              kind: 'select',
              key: 'limit',
              label: l['settings.packets.keepMode'],
              choices: [
                { value: 'age', text: l['settings.packets.keepDays'] },
                { value: 'count', text: l['settings.packets.keepFiles'] },
              ],
            },
            { kind: 'number', key: 'age', label: l['settings.packets.days'], unit: l['settings.fights.unitDays'] },
            { kind: 'number', key: 'count', label: l['settings.packets.files'], unit: l['settings.packets.unitFiles'] },
            {
              kind: 'folder',
              key: 'folder',
              label: l['settings.packets.location'],
              hint: l['settings.packets.locationHint'],
            },
            { kind: 'openFolder', key: 'openFolder', label: l['settings.packets.folder'] },
          ],
        },
        {
          title: t.debug,
          icon: 'play',
          rows: [
            toggle('gpu', l['settings.general.gpu'], t.gpu),
            toggle('allow', l['settings.dev.replayAllow']),
            { kind: 'command', key: 'replay', label: l['settings.packets.replay'] },
            toggle('deadlock', l['settings.dev.deadlock'], l['settings.general.restartHint']),
            toggle('debug', l['settings.dev.webview'], l['settings.general.restartHint']),
            toggle('stderr', l['settings.dev.stderr']),
          ],
        },
        {
          title: t.notify,
          icon: 'bell',
          rows: [
            {
              kind: 'action',
              key: 'trial',
              label: l['settings.notify.testTitle'],
              button: l['settings.notify.test'],
              hint: canTrial ? t.trialHint : t.noChannels,
              disabled: !canTrial,
            },
          ],
        },
      ]
    case 'about':
      return [
        {
          title: t.version,
          icon: 'window',
          rows: [
            info('version', t.hostVersion, 'v1.2.0'),
            info('build', t.build, '0337c88'),
            info('core', t.core, 'v1.2.0'),
            ...(viewer
              ? [info('page', t.pageVersion, 'a91de21')]
              : [{ kind: 'command' as const, key: 'update' as const, label: l['settings.update.title'] }]),
          ],
        },
      ]
  }
}
