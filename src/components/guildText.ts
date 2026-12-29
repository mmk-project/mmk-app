import type { Lang } from '@/lib/localeText'

export function guildText(locale: Lang) {
  const t = (zh: string, en: string, ja: string) => ({ 'zh-TW': zh, en, ja })[locale]
  return {
    search: t('搜尋', 'Search', '検索'),
    clear: t('清除發言搜尋', 'Clear message search', '検索語を消去'),
    all: t('所有日期', 'All dates', '全期間'),
    date: t('發言日期', 'Message date', '発言日'),
    prev: t('上個月', 'Previous month', '前月'),
    next: t('下個月', 'Next month', '翌月'),
    history: t('聊天紀錄', 'Chat history', 'チャット履歴'),
    messages: t('全部發言', 'All messages', 'すべての発言'),
    count: (n: number) => t(n + ' 筆', n + (n === 1 ? ' message' : ' messages'), n + ' 件'),
    unsent: t('尚未送出', 'Not submitted', '未送信'),
    previous: t('上次結果', 'Previous results', '前回の結果'),
    loading: t('讀取聊天紀錄中…', 'Loading chat…', '履歴を読み込んでいます…'),
    updating: t('更新聊天紀錄中…', 'Refreshing chat…', '履歴を更新しています…'),
    failed: t(
      '更新失敗，仍顯示上次結果。',
      'Refresh failed. Showing previous results.',
      '更新できません。前回の結果を表示しています。',
    ),
    timeout: t(
      '查詢逾時，請稍後重試。',
      'Query timed out. Try again shortly.',
      'タイムアウトしました。しばらくしてから再試行してください。',
    ),
    retry: t('重試', 'Retry', '再試行'),
  }
}
