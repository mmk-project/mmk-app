# Browser tests

Playwright starts Vite and runs the UI in WebKit and Chromium at five [configured sizes](../playwright.config.ts). The phone layouts open as remote viewers. Run these tests locally.

```sh
npm run e2e
npx playwright test e2e/meter.spec.ts --project=webkit-375
npx playwright test --grep @smoke
npm run e2e:affected
```

The [affected-test selector](../tools/affected-e2e.mjs) uses the Vite module graph and the page list in `SPECS`. Register every new spec there. Changes to shared layout, configuration, styles, helpers or fixtures can select all specs.

## Fixtures

Run `npm run dev:ui` and open `/?fixture=102,123`. Append `&live=106&speed=6` to replay a fight. The [browser adapter](../src/dev/fixture.ts) serves [fixture data](fixtures/) with fictional names.

- 102 and 106 exercise large field fights. Use 3 for a long dungeon fight and 123 for effects.
- 86 and 88 cover groups of 16 and 8 players.
- `node tools/e2e-fixture-counts.mjs` derives hit counts from recorded tags. Only players with hit logs have counts.

## Layout checks

- [Ranking](meter.spec.ts) and [analysis](analysis.spec.ts) keep numeric columns on one line with 8 px padding and up to 3 px spare. Names may truncate only when space runs out and must offer the full text. Preserve icon width next to truncated text.
- Keep cards, tabs and replay controls inside the viewport. [Live updates](live.spec.ts) must fit even during transitions.
- [Shared checks](lib.ts) catch overflow and unexpected truncation. Check real phone fonts, spacing, colors and readability on a device.
