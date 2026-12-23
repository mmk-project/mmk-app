# Contributing

## Develop

Use stable Rust and Node.js. Run `npm ci` to install the locked dependencies and enable the Git hooks.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the Tauri desktop app with Vite |
| `npm run dev:ui` | Run the browser UI with [saved examples](e2e/README.md) |
| `npm run build` / `npm run build:release` | Build a debug or release executable |
| `npm run type-check` | Check Vue and TypeScript |
| `npm test` | Run Vitest and the Rust workspace tests |
| `npm run types` / `npm run locales` | Regenerate the UI types or the Rust translations |

The Vue UI lives in `src/`. The Tauri host in `src-tauri/` handles settings, history, the viewer, the tray and updates. The shared contract is in `proto/`. Fight boundaries, per-actor totals, timelines and saved records live in `meter/`.

## Developer settings

Settings → Dev controls these options in every build. Environment overrides accept `1/true/on/yes` or `0/false/off/no` and lock the corresponding setting while present.

| Setting | Variable | Effect |
| --- | --- | --- |
| `saveCaptures` | `MMK_SAVE_CAPTURES` | Save live traffic locally. Keep recordings private. |
| `replayEnabled` | `MMK_REPLAY_ENABLED` | Enable playback from the UI. |
| `deadlockDetection` | `MMK_DEADLOCK_DETECTION` | Report locking problems when a thread stalls. |
| `webviewDebugging` | `MMK_WEBVIEW_DEBUGGING` | Keep WebView2 debugging switches at startup. Local programs can then control the UI. |
| `logToStderr` | `MMK_LOG_STDERR` | Also send logs to stderr. |

Set a separate `MMK_DATA_DIR` for launch-time playback with `MMK_REPLAY=<file.pcap>[,<speed>]`.

## Translations

Add each key to `src/locales/zh-TW.ts`, `ja.ts` and `en.ts`. Name keys by location, such as `settings.capture.nic`. Use `common` for shared labels. Render with `t(key, values)`, use `{name}` for a value or `{n|one|other}` for a count, and mark stored keys with `N(key)`.

Rust sends a `Msg` with an `err.` or `status.` key and any named values. Keep system messages as `Msg::text`. Preserve failed calls with `asMsg(e)` and display them with `host()`. Run `npm run locales:check`, `npm run types:check` and the [translation tests](src/lib/__tests__/i18n.test.ts).

## Before publishing

This repository is public. Use fictional examples. Keep recordings and personal data out of commits, screenshots, logs and comments.

- Keep the pre-push hook enabled. Without npm, run `git config core.hooksPath .githooks`. Both `--text` and pushes to the main repository require the local rules module via `MMK_SCAN_RULES` or `mmk.scanRules`. The hook checks added lines, paths, ref names and commit messages. CI does not repeat this check.
- The scanner checks author and committer addresses and every email in the message, including squash trailers. Use `<id>+<login>@users.noreply.github.com`. It also accepts `noreply@github.com` and `noreply@anthropic.com`.
- Post public text through `node tools/gh-public.mjs <gh arguments>`. The wrapper scans issue and pull request text before sending it. Check drafts locally with `node tools/public-scan.mjs --text <file|->`.
- If sensitive data was published, rotate exposed credentials. Archiving a pull request or deleting a branch can leave its commits reachable.

## Tests and releases

Linux CI runs the shared Rust tests and Vitest. The Windows job builds and verifies the desktop executable after those tests pass. Run `npm test` on Windows for desktop tests. [Playwright](e2e/README.md) runs locally. The merge gate checks draft status, the `hold` label and a Conventional Commits title.

Use [testkit](testkit/src/lib.rs) for reproducible events and stateful sessions. Set `PROPTEST_RNG_SEED=1` to match Linux CI. For local DLL integration tests, set `MMK_CORE_DLL` to a trusted compatible file and explicitly select the ignored tests. They require the DLL when run.

[The meter build](meter/build.rs) hashes `meter/src`, `proto/src` and `proto/proto` for `RULES_VERSION`. Even edits to comments there can invalidate saved summaries.

The app version is `[workspace.package].version` in `Cargo.toml`. Before 1.0, increment MINOR for features and breaking changes, PATCH for fixes. From 1.0, use [SemVer](https://semver.org). See [the contract](proto/proto/mmk.proto) for compatibility rules. The record and container formats have separate counters, `CODEC_VERSION` and `CONTAINER_VERSION`.

Draft a GitHub release for `vX.Y.Z` with its notes, then push the matching tag. The [release workflow](.github/workflows/release.yml) checks the version, builds and signs the executable, uploads `MMK.exe`, `MMK.exe.sig` and `latest.json`, then publishes the draft.
