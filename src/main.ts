import 'virtual:uno.css'
import './assets/base.css'
import './components/themes.css'
import { initTheme } from './lib/theme'

import { useEventListener } from '@vueuse/core'
import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import { applyStoredZoom, preventPinchZoom } from './lib/zoom'
import { inTauri, useBackend } from './lib/backend'

// The window over the game (src/overlay/StageApp.vue; src-tauri/src/overlay.rs): its own page, with every panel on it.
const overlay = location.hash === '#/overlay/stage'
preventPinchZoom()
initTheme(overlay, inTauri)
// The page's size, before the first paint (the backend below may take a moment).
if (!overlay) applyStoredZoom()

// Outside the app: opened from another device, or (vite dev server) saved fights standing in for the backend.
if (!inTauri) {
  // Saved fights the app produced: `npm run dev:ui`, and the UI's tests (tests/e2e/). With #k=, the web view of a running MMK.
  if (import.meta.env.DEV && !location.hash.startsWith('#k=')) useBackend(await (await import('./dev/fixture')).createFixture())
  else {
    useBackend(await (await import('./lib/web')).createWeb())
    ;(await import('./lib/awake')).keepAwake()
  }

  // Opened from a phone's home screen. iOS reports it through navigator.standalone, not always through display-mode.
  const standalone = (navigator as { standalone?: boolean }).standalone || matchMedia('(display-mode: standalone)').matches
  if (standalone || matchMedia('(display-mode: fullscreen)').matches) {
    const classes = document.documentElement.classList
    classes.add('app-mode')
    if (standalone && /(?:^|\()iPhone\b/i.test(navigator.userAgent)) classes.add('iphone-app')
    // After the phone turns, the page can stay scrolled by the old system bar's height.
    const top = () => setTimeout(() => window.scrollTo(0, 0), 300)
    useEventListener(window, ['orientationchange', 'resize'], top)
  }
}

if (overlay) {
  document.documentElement.classList.add('overlay')
  createApp((await import('./overlay/StageApp.vue')).default).use(createPinia()).mount('#app')
} else {
  const app = createApp(App)

  app.use(createPinia())
  // A pairing fragment must be consumed before hash history sees it.
  app.use((await import('./router')).default)

  app.mount('#app')
}
