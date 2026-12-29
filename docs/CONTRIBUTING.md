# Contributing

## Develop

Use stable Rust and Node.js. Run `npm ci` to install the locked dependencies and enable the Git hooks.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the Tauri desktop app with Vite |
| `npm run dev:ui` | Run the browser UI with [saved examples](../tests/e2e/README.md) |
| `npm run build` / `npm run build:release` | Build a debug or release executable |
| `npm run type-check` | Check Vue and TypeScript |
| `npm run lint` | Check the frontend, browser tests and tools with ESLint |
| `npm test` | Run Vitest and the Rust workspace tests |
| `npm run types` / `npm run locales` | Regenerate the UI types or the Rust translations |

The Vue UI and public assets live in `src/`. Frontend tooling reads `config/`. Browser tests and the Rust test kit live in `tests/`. The Tauri host in `src-tauri/` handles settings, history, the viewer, the tray and updates. The shared contract is in `proto/`. Fight boundaries, per-actor totals, timelines and saved records live in `meter/`.

## UI design guidelines

Identify the target, permitted changes and when they take effect. Choose controls by those consequences. Keep the same components and state across widths.

### Find a reviewed use

Follow the component imports from the relevant App page in `src/views/`. Use `npm run dev:ui` with the browser fixtures to exercise the actual page.

Reuse only reviewed source, version, composition and operation in the matching scene. Exports, matching package numbers and demos alone grant no approval. For new uses, changed parts or exceptions, compare with existing options, explain the gap, scope and impact, and obtain explicit user approval before adoption.

| Source | How to use it |
| --- | --- |
| `src/components/` | Import Vue components directly. Use MatchText for search results, UiIcon for interface symbols and ItemTile for item images. The shared palette and UnoCSS shortcuts live in themes.css and shortcuts.ts. Follow StockBrowser, NeedsView, TrackingEditor, SettingsDialog and CombatRoster for their respective tasks. App owns data, permissions, translations, drafts, writes, recovery, charts, map projection and widget placement. Legacy FitNumber only fits total damage and DPS in StatCards. |
| `reka-ui` 2.12.0 | Compose primitives directly with their focus and input behavior. Avoid wrappers that only rename, style or forward props. Keep native buttons, inputs and links where sufficient. Sidebar links use RouterLink from `vue-router` 5.6.1. |

### Choose controls and parts

Compose Reka families from the Root and the listed parts. Give every control an accessible name.

| Intent | Choice |
| --- | --- |
| Run once or change state | Native `button` for a command. Switch with Thumb and clickable label for a feature or text filter. Toggle for a pressed view or recognizable attribute. Distinguish a row star from the toolbar filter by placement, name and filled shape. |
| Choose a value | For short settings that fit side by side use `RadioGroupRoot`, labeled `RadioGroupItem` and `RadioGroupIndicator`. Otherwise use Select with Trigger, Value, Portal, Content, Viewport and Items with text and an indicator. Show full options when open. Escape preserves the value and restores focus. Use Select for facility layout and separate quest and job filters. |
| Change a view | Tabs with List, Triggers and Content switch panels. Within a panel, use ToggleGroup for mutually exclusive modes (effects, analysis, needs or QR access). Repeat presses keep one selected. The combat summary uses a single Toggle for team and individual views. Notification channels use ToggleGroup with multiple selections or none. |
| Search | Native search input, icon and clear button. Below 260 effective pixels the inventory toolbar drops the icon. Combobox with input and candidates for actor lookup or tracking suggestions. Blank tracking queries show no suggestions. Inventory uses a category Toolbar and nested Popover with Listbox. |
| Edit quantities | NumberField with full-height Decrement, Input, optional separate unit and Increment in one frame. Center unitless values. Up and Down step. Disable only the out-of-range direction. Group validation with Form and Field. The service port uses NumberField alone (1024–65535). |
| Track progress or adjust continuously | Progress with Indicator for linear tasks. Custom circular work slots. Slider with Track, Range and Thumb for replay time, hit index, widget size and background opacity. Select trend ranges on the chart in either direction, committing on release. Support Shift plus arrows. |

Use original game artwork in the app, examples and previews. Verify the mapping. Compose AvatarRoot, AvatarImage and AvatarFallback, preserving crop, mask, rarity and dye marks. For items use `:as="ItemTile"`. If missing or unverified, retain identifying text and values. A substitute requires explicit user authorization for that asset and use. Keep logos, controls, charts and QR codes separate.

### Layout, styles and sizes

Use a continuous surface with aligned headers and rows. Group by spacing. Add separators only for unclear boundaries, headings for shared scope and containers for independent work or scrolling. Avoid cards around groups. Use 4px between icon and label, 8px within groups and 24px between groups (16px when narrow). Set form labels, rows and secondary text or headers to 16, 14 and 12px respectively at 100%.

Prefer existing UnoCSS rules, tokens and responsive variants. Share hover, pressed, selected, focus and disabled styles **only between controls with the same purpose**. Extract repeated combinations as shortcuts. Keep custom CSS scoped to the component. In warm and dark themes use solid gold for primary actions and red for destructive actions. Keep state buttons shadowless. Segments share 1px `line-strong` borders and dividers with 4px outer corners. Reinforce selection with weight, shape, check or underline. Show a distinct 2px focus ring alongside errors and selection.

Pages allocate width and position. Components own height and responsive limits. Never resize controls through page CSS, padding, scaling or clipping. Match size, alignment and hit areas across a visible group, including conditional actions. Text buttons fit content. Center icons in square buttons.

| Named shortcuts | CSS pixels at 100% |
| --- | --- |
| `ctl-standard` / `ctl-compact` | 32 default / 28 compact for fields, triggers and actions |
| `ctl-icon` / `ctl-icon-compact` / `ctl-icon-large` | 32 / 28 / 40. Search clear uses 28. |
| `ctl-tabs` / `ctl-tabs-compact` | 40 / 36 with a 2px underline flush inside the bottom edge |
| `ctl-row` / `ctl-target` / `ctl-setting` | Minimum 36 / 48 for tracking / 56 for settings. Grow for text and errors. |
| `ctl-check` / `ctl-option` / `ctl-switch` | 16px check, option minimum 32 or 40 on touch, switch 36 × 20 or 28 × 16 on phones. Measure hit areas separately. |

### Lists and feedback

1. Order the toolbar by scope, search, then filters. Place toolbar switches before labels. Filter locally on input. Submit remote keywords on Enter or Search, never during IME composition. Apply DatePicker choices explicitly. Field clear removes only its text and refocuses the input. Clearing a submitted chat query reruns it.
2. Keep headers visible. Center a named spinner in the initial result area. Refresh under a 70% mask preserving content and scroll. Hide prior results on scope change and ignore stale responses. Distinguish empty data from no matches. Only offer Clear filters for no matches. Reset search and temporary filters while retaining scope, favorites, saved values and calculation options. On failure show an error Toast. Keep Retry in place for the first query or restore the last successful view on refresh failure.
3. Use tabular digits and align headings with values. Center short counts and right-align vertical comparisons. Preserve identifiers and leading zeros as text. Show `0` for known zero, `?` for unknown and `—` for inapplicable. Explain unsynced sources once above the header. Dependent totals and availability stay unknown. Separate estimated subtotals from actual damage.
4. For multi-select lists put Checkbox with Indicator first, primary row content next and individual actions last. Activate the main action from content or whitespace. Keep viewing, starring, expanding and checking independent by ID through reordering. Use CheckboxGroup for batch selection. Put three-state select-all for eligible rows at header left, batch actions at right. Checked shading takes priority over viewing. Preserve both markers. Use Collapsible for one detail at a time by default, multiple Accordion items for simultaneous comparison.
   For lists that show one detail at a time, apply this pattern only when the row’s primary action is to toggle details. Use one `CollapsibleRoot` per row and one `CollapsibleTrigger` covering the main content and whitespace. Keep the trailing chevron inside that trigger with no separate button or focus stop. Keep independent controls such as checkboxes and stars outside the trigger. Place `CollapsibleContent` below the row. This pattern excludes rows that open another page or have a different primary action.
5. Use Tooltip for hints and Popover for tappable, keyboard-accessible detail. For nonblocking results use Toast with one named status icon, title, close at top right and optional Retry at bottom right. Preserve focus and scroll. Show up to three ordinary notices for eight seconds each, top right or bottom on narrow screens. On favorite failure restore the previous star and retry only that item. For blocking work lock the affected area and handle failure in the same dialog.

### Editing, confirmation and recovery

- Display static results as text. Read-only fields allow focus and copying. Disabled fields reject both focus and changes. Keep labels legible. Validate settings on blur or Enter, then on input after an error. Preserve invalid text, link the correction to its field and keep its changed marker. Disabling a dependent field restores its last valid value and clears its error.
- Settings and widgets use a single-column Dialog with fixed title, tabs and footer. Scroll the body. Keep one draft per target across tabs. Count differences from applied values. Footer actions are **Apply, Close**. Disable Apply when unchanged. Validate all enabled fields across tabs before writing. Focus the first invalid field and block the batch. On success update the baseline and stay open. Closing or switching targets with changes offers Keep editing (focused) or Discard (red).
- Keep tracked counts read-only in lists. In the centered TrackingEditor Dialog clamp counts to limits on Enter or blur. Blank blocks saving, zero schedules removal. **Cancel** discards immediately. **Confirm** closes only on success. If edits remain on dismissal or source change, offer Keep editing (focused), Discard or Apply with expandable differences. Arrow keys only move tab focus. Escape closes suggestions first. Keep drafts and Retry on failure.
- For risks use AlertDialog with title, description and Cancel focused. Cancel or Escape preserves the draft and selection without writing. On Apply combine effective region changes, active capture interruption, shorter history retention, expanded packet cleanup, running service disruption or disabling administration into one confirmation. Show target, old and new values, impact and other change count. Skip confirmation otherwise. For permanent deletion list only checked eligible targets, with identifiers, count and irreversible effect. Confirm deletion or cleanup in solid red.
- Confirm replay commands, key regeneration and update with restart individually at invocation using applied permissions. These bypass draft validation and survive discard or Apply. Choosing parameters, testing or checking never commits a draft. Prevent duplicate writes. If nothing ran, reconfirm before retry. If applied but unsaved, retry storage only. For unknown results block resubmission and query first. Resume deferred settings through Apply with editing and target switching locked. Resume commands at their own control.

### Narrow layouts and input

Measure container width after zoom. Reserve actions, units and widest values first. Give names the remainder, tighten gaps, then wrap descriptions and move intact groups. Keep primary actions in one row where possible and reveal secondary details on demand. Wrap item names. Only designated fixed-row names may shrink to 0.625rem before middle truncation with accessible full text. Preserve search, selections, drafts, focus and chart ranges across resize and theme changes.

- Keep settings labels and descriptions left, controls right even after wrapping. Network Test precedes Select aligned with game version. Changing adapter clears stale results. Stack QR and addresses at 440px or less and scroll only the network list.
- At 865 effective toolbar pixels or more, place inventory categories between owner and search. Below that, use a funnel after search to reveal the same scrollable row via Collapsible. Use Tabs for narrow needs and quest panels. Reuse navigation in the mobile Drawer. Outside taps dismiss without activating content underneath.
- Follow reading order with Tab. Use Enter or Space on buttons and arrows within groups. Trap focus in modals. Escape dismisses the top layer or returns to editing. Restore focus to the trigger or nearest remaining action.

### Review checklist

- [ ] Record target, source, version, required parts, limits, information hierarchy, order, primary action, formats and narrow behavior. Cite a rule, variant or approved exception for each difference.
- [ ] Check warm and dark at 100% zoom at 320, 390, 800 and 1280px plus 740 × 360 landscape. Repeat 390 and 1280 at 125% and 150%. Test long Traditional Chinese, Japanese and English text, reachable actions and only intended scrolling.
- [ ] Measure composited contrast (4.5:1 text, 3:1 essential graphics and focus). Test mouse, keyboard, touch and reduced motion with static waiting text.
- [ ] Compare available, selected, expanded, read-only, disabled, invalid, loading, empty, success, failure, cancellation and retry states as applicable. Verify values, focus, selection, scroll and side effects before and after. Retest affected uses. Separate simulated and untested behavior from verified results.

<!-- mmk-ui:end -->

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

Rust sends a `Msg` with an `err.` or `status.` key and any named values. Keep system messages as `Msg::text`. Preserve failed calls with `asMsg(e)` and display them with `host()`. Run `npm run locales:check`, `npm run types:check` and the [translation tests](../src/lib/__tests__/i18n.test.ts).

## Before publishing

This repository is public. Use fictional examples. Keep recordings and personal data out of commits, screenshots, logs and comments.

- Keep the pre-push hook enabled. Without npm, run `git config core.hooksPath .githooks`. Both `--text` and pushes to the main repository require the local rules module via `MMK_SCAN_RULES` or `mmk.scanRules`. The hook checks added lines, paths, ref names and commit messages. CI does not repeat this check.
- The scanner checks author and committer addresses and every email in the message, including squash trailers. Use `<id>+<login>@users.noreply.github.com`. It also accepts `noreply@github.com` and `noreply@anthropic.com`.
- Before posting issue or pull request text, check the exact draft with `node tools/public-scan.mjs --text <file|->`. Resolve any findings before sending.
- If sensitive data was published, rotate exposed credentials. Archiving a pull request or deleting a branch can leave its commits reachable.

## Tests and releases

Linux CI runs the shared Rust tests and Vitest. The Windows job builds and verifies the desktop executable after those tests pass. Run `npm test` on Windows for desktop tests. [Playwright](../tests/e2e/README.md) runs locally. The merge gate checks draft status, the `hold` label and a Conventional Commits title.

Use [testkit](../tests/testkit/src/lib.rs) for reproducible events and stateful sessions. Set `PROPTEST_RNG_SEED=1` to match Linux CI. For local DLL integration tests, set `MMK_CORE_DLL` to a trusted compatible file and explicitly select the ignored tests. They require the DLL when run.

[The meter build](../meter/build.rs) hashes `meter/src`, `proto/src` and `proto/proto` for `RULES_VERSION`. Even edits to comments there can invalidate saved summaries.

The app version is `[workspace.package].version` in `Cargo.toml`. Before 1.0, increment MINOR for features and breaking changes, PATCH for fixes. From 1.0, use [SemVer](https://semver.org). See [the contract](../proto/proto/mmk.proto) for compatibility rules. The record and container formats have separate counters, `CODEC_VERSION` and `CONTAINER_VERSION`.

Draft a GitHub release for `vX.Y.Z` with its notes, then push the matching tag. The [release workflow](../.github/workflows/release.yml) checks the version, builds and signs the executable, uploads `MMK.exe`, `MMK.exe.sig` and `latest.json`, then publishes the draft.
