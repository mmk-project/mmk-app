# Browser tests

Playwright starts Vite and runs the UI in WebKit and Chromium at five [configured sizes](../../config/playwright.config.ts). The phone layouts open as remote viewers. Run these tests locally.

```sh
npm run e2e
npm run e2e -- tests/e2e/meter.spec.ts --project=webkit-375
npm run e2e -- --grep @smoke
npm run e2e:affected
```

The [affected-test selector](../../tools/affected-e2e.mjs) uses the Vite module graph and the page list in `SPECS`. Register every new spec there. Changes to shared layout, configuration, styles, helpers or fixtures can select all specs.

## Fixtures

Run `npm run dev:ui` and open `/?fixture=102,123`. Append `&live=106&speed=6` to replay a fight. The [browser adapter](../../src/dev/fixture.ts) serves [fixture data](fixtures/) with fictional names.

- 102 and 106 exercise large field fights. Use 3 for a long dungeon fight and 123 for effects.
- 86 and 88 cover groups of 16 and 8 players.

## Coverage

Open the production entry through the fixture adapter in [lib.ts](lib.ts). Use the navigation links and history dialog to select pages and fights. Phone projects default to viewer mode. Tests for local controls explicitly choose host mode even in narrow windows.

- [Combat](meter.spec.ts) verifies numeric cells with four font settings. [Analysis](analysis.spec.ts) checks individual hit sequences and totals against saved records.
- [Storage](items.spec.ts) and [tracking](shops.spec.ts) share stock, box and character data. [Processing](altering.spec.ts) and the [native panels](overlay.spec.ts) consume the same events.
- The [viewer](viewer-settings.spec.ts) and [push](push.spec.ts) tests use isolated role and browser responses. No physical push service is contacted.
- The [real backend suite](../e2e-real/real-backend.spec.ts) needs a replay runner and its isolated server.
