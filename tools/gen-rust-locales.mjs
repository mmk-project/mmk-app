// Run `npm run locales` to generate src-tauri/src/locales.json and `npm run locales:check` to check for changes.
import { writeFileSync } from 'node:fs'
import en from '../src/locales/en.ts'
import ja from '../src/locales/ja.ts'
import zhTW from '../src/locales/zh-TW.ts'

/** Texts the notices say as the pages do: one text for both. */
const SHARED = new Set(['common.countOf', 'common.nameUnknown'])
const mine = (table) =>
  Object.fromEntries(
    Object.entries(table)
      .filter(([k]) => /^(tray|notice)\./.test(k) || SHARED.has(k))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  )
const out = { 'zh-TW': mine(zhTW), ja: mine(ja), en: mine(en) }
writeFileSync(new URL('../src-tauri/src/locales.json', import.meta.url), JSON.stringify(out, null, 2) + '\n')
