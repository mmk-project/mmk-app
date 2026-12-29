// Run from the app root with Node 24. The header uses the same SVG directly.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = mkdtempDisposableSync(join(tmpdir(), 'mmk-icons-'))
try {
  const cli = fileURLToPath(import.meta.resolve('@tauri-apps/cli/tauri.js'))
  const args = [cli, 'icon', 'src/assets/mmk.svg', '--output', out.path]
  execFileSync(process.execPath, args)
  execFileSync(process.execPath, [...args, '--png', '180'])
  for (const name of ['icon.ico', 'icon.png', '32x32.png', '128x128.png', '128x128@2x.png'])
    copyFileSync(join(out.path, name), join('src-tauri/icons', name))
  copyFileSync(join(out.path, '128x128.png'), 'src/public/favicon.png')
  copyFileSync(join(out.path, '180x180.png'), 'src/public/apple-touch-icon.png')
} finally {
  out.remove()
}
