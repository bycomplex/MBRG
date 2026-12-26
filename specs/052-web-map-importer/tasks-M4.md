# Tasks 052 M4 — Flags
Rules and models: `tasks.md`. Branch `feat/052-m4-flags`. 🔒 = protected path.
Affected tests are run with `npx vitest run <files>`. **[hand]** marks a test that reads files, globs sources or starts a process, which an import-graph selection (`vitest --changed`) can miss. Regression = tests to **add**. Paths are short: `server/` = `apps/server/test/`, `web/` = `apps/web/test/`, `shared/` and `protocol/` = `packages/*/test/`, `map/` = `tools/build-map/test/`, `bot/` = `apps/bot/test/`.

## Flags (M4)
- **SVG**: read bytes → SHA-1 of the original → detached `<img>` from a `blob:` URL (browser image mode: no scripts, no external loads) → canvas → 64×42. Never in the DOM, no `DOMParser`. A pure scan of the root tag takes the size from `width`/`height` or `viewBox`, and writes it into the render copy when absent (Firefox draws nothing otherwise). No size, decode failure or tainted canvas → Spanish error. Real-browser check (Chrome and Firefox) with a hostile SVG against a request counter: zero requests, no script.
- Catalogue cells never pass through a canvas (premultiplied alpha would change their bytes and fail the digest). `cellSha256` is over the 10,752 raw RGBA bytes.
- Commons: host allowlist, no redirects, 5 s, 1 MiB, 10 per minute, no contact data in the request. If unreachable, the upload is refused as `unverified-flag-licence` and no quota is used.

## Tasks
- [x] **T4.1 🔒 Provenance rules in `shared`.** `medium-core`. FR-980, FR-982, 051 FR-928–933
  - Schema, bindings, licence markers, 052 gate (`PD`, `CC0`, own work). The marker list moves from `flags-1815/build-catalogue.mjs` into tests as the reference.
  - Done when: the `PD-old` + `CC BY-SA` file is refused and each forbidden marker has a case.
  - Run: `shared/{flag-atlas,presentation-flags}`, **[hand]** `shared/{package-purity,package-language}`. Regression: predefined flagged maps validate with no manifest.
- [x] **T4.2 Catalogue data.** `medium-general`. FR-979.1
  - Generator: digests for the server, and a lazy JS chunk with the cells for the viewer (the build may not emit `.png` or `.json`).
  - Done when: a test regenerates both from the committed PNGs and finds no difference.
  - Run: **[hand]** `map/{flag-catalogue,flags-1815-catalogue}`, `web/build-output`. Regression: catalogue folders byte-identical.
- [x] **T4.3 🔒 Commons client.** `medium-core`. FR-982, NFR-280
  - Done when: tests with a fake `fetch` cover redirect, other host, oversize, timeout, missing file, wrong SHA-1 and dual template; a scan pins this and `discord.ts` as the only outbound callers.
  - Run: `server/http-accounts`, **[hand]** `server/{server-log-scan,http-purity}`. Regression: Discord sign-in requests unchanged.
- [x] **T4.4 🔒 Accept flagged packages.** `medium-core`. FR-964, FR-977, FR-982
  - Validator decodes the atlas and checks cells; provenance stored; atlas served by match link.
  - Done when: `flags.webp`, SVG, a wrong cell and `CC BY` are refused by kind; no quota is used when Commons is down.
  - Run: M1 validator and upload tests, **[hand]** `server/{maps-flags,maps-flags-read,http-maps}`. Regression: flagless user maps still upload; predefined atlases keep their cache rules.
- [x] **T4.5 Sources in the browser.** `medium-general`. FR-978, FR-979, NFR-280
  - SVG, PNG and WebP to a cell, SHA-1 first, root-tag scan, stripe tool, atlas packing in the worker.
  - Done when: unit tests cover size scan and packing, and the hostile SVG check passes in real Chrome and Firefox.
  - Run: `web/{flag-image,flags}`, `map/flag-atlas`, **[hand]** `web/{anti-spoiler,live-scans}`, `map/flags-build`. Regression: `world-countries` atlas byte-identical; the scans still ban image loading outside this file.
- [ ] **T4.6 Flags in the prepare step.** `medium-ui`. FR-978, FR-979, FR-980, FR-981
  - Picker, automatic assignment from the catalogue, metadata, one upload tab (own work / from a website, with Wikimedia links routed to the search), Wikimedia Commons search and closed Spanish errors, red and amber badges apart, "Quitar banderas no válidas".
  - Done when: auto-assign uses exact normalized names/aliases and never overwrites a placed flag; the Commons search checks licences with shared rules, incomplete answers are never valid, downloads are capped at 2 MiB before and during reading, SHA-1 matches and provenance passes `checkFlagProvenance`; the button removes only red flags, and drops the atlas when none is left.
  - Run: M3 prepare tests, new flag prepare tests, `web/{flag-auto,commons-search,commons-flags,flag-source}`, **[hand]** `web/{strings-language,anti-spoiler,live-scans}`. Regression: a flagless import sends no atlas and no manifest (FR-984).
- [ ] **T4.9 Subnational flags in the catalogue.** `medium-general`. FR-978, FR-982. After T4.6 (added 2026-12-23, approved).
  - Spain's provinces and communities, US states and the regions of large countries, each checked file by file (source, licence, digest) as in spec 051. `PD` or `CC0` only; a region whose flag is anything else gets none.
  - Done when: each new entry has its provenance, the digests and data are regenerated, and the picker shows them.
  - Run: `map/{flag-catalogue,flag-catalogue-data}`, `web/{flag-catalogue,build-output}`, **[hand]** shared pins. Regression: the flags already in the catalogue and the predefined atlases byte-identical.
- [ ] **T4.7 End-to-end and visual review.** `medium-ui`
  - Upload with one flag from each source, played by link; screenshots at 1280 and 390 px.
  - Run: that test, `web/{live-panel-flags,capture-flags}`. Regression: M3's flagless end-to-end test.
- [ ] **T4.8 Close the spec.** `mechanical`
  - `Status: implemented`, archive, `MEMORY.md`, lessons, board, deployment guide; a table from every FR and NFR to its test.
  - Run: **[hand]** `map/{importer-docs,importer-tiling-proofs}`.

**Deploy check**: one real import with a Commons SVG; a flagged predefined match unchanged.
