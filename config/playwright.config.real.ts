// Compare UI values in Chromium against a running replay at MMK_REAL_URL.
// `npm run e2e:real` with the variables named in tests/e2e-real/real-backend.spec.ts.
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '../tests/e2e-real',
  outputDir: '../target/test-results-real',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: 'list',
  timeout: 180_000,
  use: {
    actionTimeout: 10_000,
    // None: a screenshot holds players' names, and a report may be kept.
    screenshot: 'off',
    trace: 'off',
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    viewport: { width: 1280, height: 800 },
    browserName: 'chromium',
    ...(process.env.MMK_E2E_CHANNEL ? { channel: process.env.MMK_E2E_CHANNEL } : {}),
  },
})
