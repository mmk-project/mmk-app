# Contributing

## Build

Rust (stable) and Node.js.

```powershell
npm install
npm run dev        # Tauri app (starts the Vite dev server)
npm run dev:ui     # UI only, in a normal browser on saved fights (e2e/fixtures)
npm run build      # debug build
npm run build:release
npm run type-check
npm test           # UI and Rust tests
npm run types      # regenerate src/types.ts from the Rust types
```

## Settings only developers use

There is no dev build: every build has these, as settings (Settings → Dev), off until turned on, each with an
environment variable that overrides the setting while it is set (`1`/`true`/`on`/`yes` or `0`/`false`/`off`/`no`; the
settings page shows a setting held that way and does not change it):

| Setting | Variable | What |
| --- | --- | --- |
| `saveCaptures` | `MMK_SAVE_CAPTURES` | Keep a `.pcap` of every live capture. It holds other players' data: keep it private. |
| `replayEnabled` | `MMK_REPLAY_ENABLED` | Play a recording in place of capturing. Needs `MMK_DATA_DIR` (a data folder of its own, so a replay never writes into the real fights). `MMK_REPLAY=<file.pcap>[,<speed>]` starts one at launch. |
| `deadlockDetection` | `MMK_DEADLOCK_DETECTION` | When the capture loop or the window's thread stalls, the log says which threads wait on each other (parking_lot's detector). |
| `webviewDebugging` | `MMK_WEBVIEW_DEBUGGING` | Keep the remote-debugging switches of `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (else the variable is removed at start, src-tauri/src/debugging.rs). While on, any program on the PC can drive the app's pages. Read at start, from the settings file. |
| `logToStderr` | `MMK_LOG_STDERR` | Also write the log to stderr. |

`MMK_CORE_DLL` (a core DLL to load, in place of the downloaded one) is unchanged. A debug build and a release build now
differ only in what the compiler does (optimization, LTO, `panic = abort`, overflow checks, `debug_assert!`) and in
Tauri's own developer tools, which Tauri turns on in debug builds only.

## Layout

- `src/` — UI: Vue 3 + TypeScript, Pinia stores, Vue Router (Vite). `src/dev/fixture.ts` stands in for the backend in a normal browser during `npm run dev:ui` and the e2e tests.
- `src-tauri/` — Tauri app (capture thread, UI events, settings, history, remote view, tray, self-update).
- `proto/` — `mmk-proto`: the message contract the app speaks.
- `meter/` — `mmk-meter`: fights from decoded events (splitting, per-actor and per-skill numbers, timelines, each hit's breakdown, the saved record).
- `e2e/` — Playwright tests against saved views (see `e2e/README.md`).

Each source file starts with a comment that says what it is for.

## Texts

Every text the UI shows is a key of `src/locales/zh-TW.ts` (正體中文), `ja.ts` and `en.ts`, which must hold exactly the same keys (`tsc` and `src/lib/__tests__/i18n.test.ts` check it). A key says where a text is, not what it says: `page.thing`, or `page.section.thing` where a page has many (`settings.capture.nic`); a text used by several pages is `common.…`. Show it with `t('settings.capture.nic')`; `{name}` in a text is a value given as `t(key, { name })`, and `{n|one|other}` picks by count. A key that is not in `zh-TW.ts`, or a value not given, does not compile. Mark a key kept in a constant (a table of labels) with `N('page.thing')`, typed `Key`.

What the backend says (an error, a status) is a key under `err.` or `status.`: the Rust side sends a `Msg` (`Msg::key("err.x")`, or `Msg::with("err.x", &[("name", &value)])` for the values of its `{name}`s; a text of the system is `Msg::text`) and the UI puts it in its language (`host()`). A failed call throws that same `Msg`: keep it with `asMsg(e)`, show it with `host()`. Add the text to all three files.

## Before you push

Everything pushed here is public, and a pushed ref stays reachable on GitHub even after the branch is deleted. A pre-push hook scans what a push would send (added lines, new paths, commit messages, branch names) and stops it on a hit. `npm install` enables it (the `prepare` script runs `tools/enable-hooks.mjs`); without npm, once per clone:

```sh
git config core.hooksPath .githooks
```

Commit metadata is checked too: author, committer and trailer (`Co-authored-by` …) emails (every address in the message counts, not only trailer lines; `example.com` is not allowed either) must be `@users.noreply.github.com`, `noreply@github.com` or `noreply@anthropic.com`; set `git config user.email <id>+<login>@users.noreply.github.com` in a clone. A squash merge copies the trailers of every commit into the public history, so check them before merging.

The hook runs the generic rules in `tools/public-scan.mjs`. Maintainers also set `MMK_SCAN_RULES` or `git config --global mmk.scanRules <path>` to a local `.mjs` that exports the private `RULES` in the same shape. Without that file, the hook refuses a push to this repository and warns before using only the generic rules for a fork. Keep the hook enabled. CI does not repeat the public-content scan.

Pull request titles and bodies, review comments and issue comments are public too, and git hooks don't see them. Post and edit them through `node tools/gh-public.mjs <gh arguments>` instead of `gh`. Examples: `node tools/gh-public.mjs api -X PATCH repos/mmk-project/mmk-app/pulls/12 -F body=@body.md`, or `… pr create --title … --body-file body.md`. It scans everything the call would send to this repository with every rule (pending ones too, no path limits, emails checked), and only then runs `gh`. Without the local rules it sends nothing. To scan a text without posting it, use `node tools/public-scan.mjs --text <file|->`. For Claude Code sessions, `.claude/settings.json` adds a hook (`tools/gh-guard.mjs`) that refuses plain `gh api`/`gh pr`/`gh issue`/`curl` calls that would write text here. It reads the command line only, so it is a guard, not a sandbox.

If something public still gets through, **archive the pull request** (right sidebar of the PR → *Archive pull request*; triage role or higher; it closes the PR and returns 404 to everyone else; undo with the `is:archived` search → *Unarchive pull request*) and delete the branch. Archiving hides the PR page; it is not documented to remove `refs/pull/N/head`, so treat anything with a secret in it as leaked and rotate it.

## Tests and CI

CI runs the shared Rust suites and Vitest on GitHub-hosted Linux. A successful test job allows `ci-ok` to build and verify the Windows app. Tauri runs the frontend build and type check. The separate `merge-gate` job checks draft status, the hold label and the Conventional Commits title.

Run `npm test` on Windows for the full workspace, including the desktop tests. Playwright and fixture generation are paused in CI. See [local browser tests](e2e/README.md) for the existing commands. The image checker in `tools/playwright-image.mjs` requires a workflow with a Playwright image.

## Versioning

Every version that names a release is [SemVer](https://semver.org) `MAJOR.MINOR.PATCH`, with no prefix in files and a `v`
in git tags only.

- **The app** (`MMK.exe`): `[workspace.package] version` in `Cargo.toml`, tag `vX.Y.Z`. Until `1.0.0` it is `0.Y.Z`:
  MINOR for features and any breaking change (saved-data format, a setting), PATCH for fixes. From
  `1.0.0`: MAJOR for what breaks users, MINOR for features, PATCH for fixes. `feat` → minor, `fix` → patch.

- **The contract** (`mmk-proto`, `CONTRACT_MAJOR.CONTRACT_MINOR` in `proto/src/lib.rs`): what is checked and what a
  minor version may change is at the top of `proto/proto/mmk.proto`.

Format counters are plain integers, not SemVer, and only go up: `CODEC_VERSION` (`meter/src/record.rs`) and
`CONTAINER_VERSION` (`src-tauri/src/history.rs`). A test next to each fails when the bytes it guards change, so a
change of the format is not missed. `RULES_VERSION` is not a counter: `meter/build.rs` makes it from the code that turns
records into numbers, and saved fights made by other code are worked out again. While there is no stable release
these formats may break without a migration.

## Release

MMK ships as one portable `MMK.exe` that updates itself (Settings → About):

1. Set `[workspace.package] version` in `Cargo.toml` and draft a GitHub release for tag `vX.Y.Z` with its notes.
2. Push the tag. `.github/workflows/release.yml` builds, signs and uploads `MMK.exe`, `MMK.exe.sig` and `latest.json`,
   then publishes the release. It refuses a tag that differs from the root `Cargo.toml`'s `[workspace.package] version`.
