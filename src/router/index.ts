import { createRouter, createWebHashHistory } from 'vue-router'
import DashboardPage from '@/views/DashboardPage.vue'
import { N } from '@/lib/i18n'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    /** About fights: the top bar's fight field and the replay bar show on it. */
    combat?: boolean
    inventory?: boolean
  }
}

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'dashboard', component: DashboardPage, meta: { title: N('nav.dashboard') } },
    { path: '/meter', name: 'meter', component: () => import('@/views/MeterPage.vue'), meta: { combat: true } },
    {
      path: '/analysis',
      name: 'analysis',
      component: () => import('@/views/AnalysisPage.vue'),
      meta: { title: N('nav.combatAnalysis'), combat: true },
    },
    {
      path: '/items',
      name: 'items',
      component: () => import('@/views/ItemsPage.vue'),
      meta: { title: N('nav.bagStorage'), inventory: true },
    },
    {
      path: '/progress',
      name: 'progress',
      component: () => import('@/views/ProgressPage.vue'),
      meta: { title: N('nav.dailyWeekly') },
    },
    {
      path: '/quests',
      name: 'quests',
      component: () => import('@/views/QuestsPage.vue'),
      meta: { title: N('nav.questsAndJobs') },
    },
    {
      path: '/shops',
      name: 'shops',
      component: () => import('@/views/BarterPage.vue'),
      meta: { title: N('common.shopStock'), inventory: true },
    },
    {
      path: '/altering',
      name: 'altering',
      component: () => import('@/views/AlteringPage.vue'),
      meta: { title: N('common.processing') },
    },
    {
      path: '/guild-chat',
      name: 'guild-chat',
      component: () => import('@/views/GuildChatPage.vue'),
      meta: { title: N('nav.guildChat') },
    },
  ],
})

export default router
