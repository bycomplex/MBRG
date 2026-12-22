# Tasks 052 M3 — Import and play
Rules and models: `tasks.md`. Branch `feat/052-m3-importer`. Two implementer calls: T3.1–T3.4 (`medium-general`), then T3.5–T3.10 (`medium-ui`).
Affected tests are run with `npx vitest run <files>`. **[hand]** marks a test that reads files, globs sources or starts a process, which an import-graph selection (`vitest --changed`) can miss. Regression = tests to **add**. Paths are short: `server/` = `apps/server/test/`, `web/` = `apps/web/test/`, `shared/` and `protocol/` = `packages/*/test/`, `map/` = `tools/build-map/test/`, `bot/` = `apps/bot/test/`.

## Browser importer
`buildPackage` encodes synchronously, but browsers only offer asynchronous `CompressionStream`. So `convertMap` (pure, up to pixels, map and presentation) is split out; the CLI wraps it with pngjs (same bytes as today) and the browser with an async encoder. It runs in a module worker; cancel is `terminate()`. The prepare step uses `readSource` + `checkCuration` (no pixels) and edits the curation's own `units`, `factions`, `territoryNames` and `seas`.

**NFR-285.** Reference: `generateScaleFixture`, 1,000 units, 2,048 px, tiling off. The import takes **7.5–11 s in Node here**, and past work found the browser 1.6–2 times slower, so the 15 s are **not met today**. A profile puts 5.5 of 7.6 s in `assignWater`: M3 optimises it with byte-identical output. Measured on the production build in headless Chrome by script: 5 runs, median from start to package ready <= 15 s, longest main-thread task <= 100 ms. Server: 20 uploads in sequence, median and p95, here and once on the host.

## Tasks
- [x] **T3.1 Split conversion from encoding; browser export.** `medium-general`. FR-956, NFR-283, NFR-284
  - `convertMap`, async encoder, `@mbrg/build-map/importer`.
  - Done when: a bundle test finds no `pngjs`, `shapefile` or `node:` in the web output, and the sample gives equal JSON and equal pixels by both paths (DU2).
  - Run: `map/{png,build,import-cli,flags-import,importer-errors}`, **[hand]** `map/{import-command,sample,importer-purity,importer-libraries,importer-language,libraries,rebuild}`, `web/{libraries,build-output}`.
  - Regression: the CLI writes byte-identical files for `sample`, the dev map and the Spain and world maps already covered.
- [x] **T3.2 Make `assignWater` faster.** `medium-general`. NFR-285
  - Done when: the reference import takes <= 6 s in Node here, or the task stops with a profile and asks.
  - Run: `map/{importer-sea,sea,sea-enclosed,importer-tiling,importer-exclave,importer-pixels}`, **[hand]** `map/{importer-scale,importer-tiling-proofs,importer-tiling-step}`.
  - Regression: SHA-256 of the output pixels pinned **before** the change on the scale fixtures and `sample`.
- [x] **T3.3 Worker session.** `medium-general`. FR-957, FR-961, FR-965
  - Messages inspect/prepare/convert, progress by stage, cancel, 40 MiB guard before reading, clear refusal of images.
  - Done when: cancel at each stage ends the worker and sends no request.
  - Run: new files, **[hand]** `web/{anti-spoiler,live-scans,purity,build-output}`.
  - Regression: `anti-spoiler` still bans `Worker` everywhere except this one named file; the first page load does not grow (the importer is a lazy chunk).
- [x] **T3.4 Form, prepare and network models.** `medium-general`. FR-958–960, FR-962
  - Pure state to curation; checks for `sea-with-faction`, duplicate names and colours, counts; export and load of the curation; `PlayNet` calls for own maps.
  - Done when: every curation it builds passes `checkCuration`, and duplicate territory names are accepted.
  - Run: `web/{play-net,account-net,play-forms,colors}`, `map/{importer-curation,importer-curation-stage,importer-grouping}`.
  - Regression: credentials are sent only on account calls and the signed-in join.
- [x] **T3.5 Import form.** `medium-ui`. FR-957, FR-958. Desktop and phone; advanced settings folded.
  - Run: `web/{play-shell,navigation,address}`, **[hand]** `web/{strings-language,live-scans}`. Regression: existing addresses open the same screens.
- [x] **T3.6 Prepare step.** `medium-ui`. FR-959, FR-960
  - Territory list with search and bulk assignment, factions, colours with automatic choice, 2-D preview, sea seeds (DU3; look and behaviour approved in `mockups/sea-zones.html`).
  - Done when: 1,000 territories stay fluid (windowed list) and every action works by keyboard.
  - Run: `web/{board-window,colors,many-factions-palette}`, **[hand]** `web/strings-language`. Regression: faction colours of predefined maps are unchanged.
- [x] **T3.7 Conversion, preview, errors, upload.** `medium-ui`. FR-961, FR-962, FR-966
  - Done when: a test walks every error kind of importer, protocol and package check and finds a Spanish text; notices show before upload.
  - Run: `web/{play-net,package}`, **[hand]** `web/{strings-language,build-output}`, `map/importer-errors`. Regression: texts of the existing viewer errors are unchanged.
- [x] **T3.8 "Mis mapas" and Create Match.** `medium-ui`. FR-954, FR-973, FR-975
  - List, delete, pending notice with discard, creation, shareable link.
  - Run: `web/{start-screen,play-entry,play-session,map-thumbnail,account-ui,spec-046-ui}`, **[hand]** `web/{landing,strings-language}`. Regression: with `userMaps` absent, or signed out, the screens are the ones of today.
- [x] **T3.9 Measure NFR-285 (browser).** `medium-general`
  - `apps/web/scripts/import-perf.ts` with the bot's `puppeteer-core` and Chrome; plus one import in Firefox by hand.
  - Done when: median <= 15 s and longest main-thread task <= 100 ms, or the numbers go to the user before the merge.
  - Run: **[hand]** `web/libraries`. Regression: none.
- [x] **T3.10 End-to-end and visual review.** `medium-ui`
  - One test: import, upload, play to the end, re-import while running, promotion. Screenshots at 1280 and 390 px.
  - Run: that test, **[hand]** `server/viewer-live`. Regression: the start and Create Match screens before/after with the switch off.

**Deploy check**: switch off first; then, if DU5 is accepted, on, with one real import by the user.
