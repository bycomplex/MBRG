# Tasks 050 — M2: Viewer HUD & Round Captures (Option 3)
Spec: `spec.md`. Plan: `plan.md`. Index: `tasks.md`.

- [x] **T5. Add pure viewer flag slot & fallback helpers (`apps/web`).** FR-918, FR-921, FR-922, NFR-261
  - Add `apps/web/src/core/flags.ts` with pure helpers: `hasFlags(presentation)`, `flagSlotOf(presentation, factionId)`, `flagSlotBox(descriptor, slot, renderW, renderH)`, and icon-mode resolver (`'flag' | 'aligned-swatch' | 'legacy-swatch'`).
  - Done when: `apps/web/test/flags.test.ts` verifies slot coordinates (first, last, multi-row, shared slots), mixed-map alignment mode, and flagless fallback mode; purity/language scans stay green.

- [x] **T6. Fetch and SHA-256-verify the flag atlas in `live-net.ts` (`apps/web`).** FR-915, FR-916, FR-917, NFR-262, NFR-264
  - Add `readFlagAtlas(mapId, descriptor)` to `LiveNet` in `apps/web/src/ui/live-net.ts` (keeping `fetch` confined to `ui/load.ts` and `ui/live-net.ts`).
  - Request `GET /maps/${mapId}/${descriptor.file}?v=${descriptor.sha256}` once; verify `checkFlagAtlasHeader` and Web Crypto SHA-256; return `undefined` silently on any network, HTTP, header, or digest failure (never aborting the match).
  - Done when: unit tests verify single request with `?v=<sha256>`, valid bytes returned, silent fallback on 404/500/bad-hash/bad-header, and zero requests on flagless maps.

- [x] **T7. Render Option 3 flags in faction legend, prediction chips, and reveal duel callout (`apps/web`).** FR-918, FR-919, FR-920, FR-921, FR-922, FR-923, FR-926
  - Wire atlas `Blob` URL lifecycle in `live-main.ts` -> `createLivePanel`.
  - Add Option 3 CSS in `live-panel-style.ts` (3:2 flag frame with `2 px` solid faction-colour border, `border-radius: 3px`, eliminated grayscale/dimmed state, selected-chip contrast ring, mixed-map aligned colour swatch, unchanged `12×12` swatch on flagless maps).
  - Render via shared icon builder (`aria-hidden="true"`) in `renderFactions`, `predictRenderer`, and the reveal duel callout (`duelLeftSwatch` / `duelRightSwatch`).
  - Done when: `apps/web/test/live-panel-flags.test.ts` covers flagged legend rows, eliminated desaturation, prediction chips (desktop + mobile classes), duel callout, mixed-map alignment, and flagless unchanged DOM; language/panel scans pass.

- [ ] **T8. Render absorber and annexed flags in round capture caption (`apps/web`).** FR-927, NFR-264, NFR-265
  - Update `apps/web/src/ui/capture-load.ts` and `apps/web/src/ui/capture-main.ts`: only when `request.frame === 'round' && request.round >= 1` and `presentation.flags` is present, fetch and verify the atlas once via `readFlagAtlas` and render `[flag] <absorber> anexa [flag] <annexed>` in `addCaption` (with Option 3 2 px faction-colour border, or colour-swatch fallback per side if unflagged / atlas unavailable).
  - Full-map captures, round 0, and flagless maps make zero flag requests and keep the exact existing caption/DOM.
  - Done when: `apps/web/test/capture-flags.test.ts` verifies both-flags caption, mixed-map fallback, atlas-failure fallback, and zero requests for flagless/round-0/full-map; `npm run typecheck` and `npm test` pass green for M2.
