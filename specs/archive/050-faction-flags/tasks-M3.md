# Tasks 050 — M3: Packing Tooling, Catalogue & Initial Maps
Spec: `spec.md`. Plan: `plan.md`. Index: `tasks.md`.

- [x] **T9. Add pure deterministic 64×42 PNG flag atlas packer (`tools/build-map`).** FR-909, FR-910, FR-912, NFR-260, NFR-261
  - Add `tools/build-map/src/core/flag-atlas.ts`: aspect-preserving `fitFlagRgba` (transparent padding, no distortion, rejects >2 MiB and non-PNG/SVG inputs) and `packFlagAtlas` producing deterministic RGBA grid PNG bytes (via existing `pngjs` codec) + `FlagsDescriptor` (`sha256` computed cleanly).
  - Done when: `tools/build-map/test/flag-atlas.test.ts` proves byte-identical packing, aspect preservation for 3:2 / 2:1 / 1:1 / pennant shapes, shared-slot deduplication, SVG/size rejection, and `checkFlagAtlasHeader` compliance.

- [x] **T10. Wire optional flag packing into map builder and vector importer (`tools/build-map`).** FR-909, FR-912, NFR-264, NFR-269
  - Extend `build-map` (`core/build.ts`, `core/presentation.ts`, `io/write-package.ts`, `cli/build.ts`) and vector importer (`importer/curation.ts`, `importer/import.ts`, `cli/import.ts`) to accept an optional flag mapping (`factionKey -> flagKey`), pack `flags.png` atomically alongside the 3 core files, and emit `flags` + per-faction `flag` slots.
  - Maps without a flag mapping produce byte-identical 3-file packages (no `flags.png`, no `flags` field).
  - Done when: builder and importer round-trip tests pass for flagged and flagless maps, and `dev` + `spain-provinces` rebuild byte-identically.

- [x] **T11. Curate public-domain flag catalogue + provenance and rebuild `world-countries` & `world-1815` data.** FR-911, FR-924, FR-925, NFR-263 *(world-countries and the shared catalogue/provenance done; **`world-1815` part DEFERRED** by user decision 2026-12-17 ("vale") to a small follow-up task that brings its curation from production into the repo and adds its historical PD flags, provenance, mapping, rebuild and tests)*
  - Populate `tools/build-map/data/flags/` with preprocessed 64×42 public-domain PNGs (Wikimedia Commons PD/CC0) and `PROVENANCE.md` + `manifest.json` (key, source URL, licence, attribution, SHA-256) covering all 193 `world-countries` factions and verifiable ~1815 sovereign states/empires of `world-1815`.
  - Add `tools/build-map/data/world-countries/flags.json` and rebuild `maps/world-countries/` (`presentation.json` + `flags.png` <= 512 KiB); add `world-1815` flag mapping for the importer curation.
  - Done when: automated provenance test verifies every manifest entry exists, matches its SHA-256, and has a valid PD/CC0 licence; `world-map.test.ts` passes byte-identical rebuild; `world-countries` has 193/193 flagged factions and atlas <= 512 KiB.

- [x] **T12. Visual verification, capture check, and closing docs.** NFR-263, NFR-265, NFR-267, NFR-268 *(world-countries, dev, duel banner and capture checks done; **`world-1815` visual checks DEFERRED** by user decision 2026-12-17 ("vale") to the same follow-up task, with the real `world-1815` map/curation)*
  - Capture desktop (1280 px) and mobile (390 px) screenshots of `world-countries` (all flagged), `world-1815` (mixed + eliminated), and `dev` (flagless), plus round capture caption screenshots (`world-countries`, `world-1815`), under `.claude/review/050-faction-flags/` with before/after slider widget; measure capture latency delta (<= 100 ms on flagged round captures).
  - Update `MEMORY.md`, `docs/board.md`, and `specs/archive/050-faction-flags/PROGRESS.md`; run full `npm run typecheck` and `npm test`.
  - Done when: all visual checks pass review, capture timing meets NFR-265, `npm run typecheck` and `npm test` are green, and the branch is ready for PR.
