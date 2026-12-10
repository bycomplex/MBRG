# Spec 046 Progress

## 2026-12-10 — Chunk 1: Landing polish & dedicated Create Match screen (FR-793..FR-798)
- Branch: `feat/046-ui-polish-create-mobile`
- Changed:
  - Added pure `apps/web/src/core/map-catalog.ts` (`mapDisplayName`, `formatEstimatedDuration`, `parseMapCounts`, `mapCatalogCard`, `filterChoices`).
  - Added `{ kind: 'create' }` routing in `apps/web/src/core/live-address.ts`, `apps/web/src/ui/enter.ts`, `apps/web/src/ui/entry.ts`.
  - Added optional `PlayNet.mapCounts(mapId)` in `apps/web/src/ui/live-net.ts` (credential-free `GET /maps/<id>/map.json`).
  - Updated Landing mobile veil & spacing (`apps/web/src/ui/landing-style.ts`) and replaced the inline create drawer with a `?create=1` link (`apps/web/src/ui/live-start.ts`).
  - Built dedicated Create Match view (`showCreate` + refactored `apps/web/src/ui/play-create.ts`) with sharp `0px` cartographic map cards, right/bottom config rail, and live pace/duration summary.
  - Added `apps/web/test/spec-046-ui.test.ts` and updated `landing.test.ts`, `live-entry.test.ts`, `strings-language.test.ts`.
- Tests: `spec-046-ui.test.ts`, `landing.test.ts`, `live-entry.test.ts`, `play-shell.test.ts`, `live-scans.test.ts`, `strings-language.test.ts` — 6 files, 104 passed.
- Untested: visual browser check (scheduled after all chunks).
- State: Chunk 1 committed and pushed.
- Next step: Implement Chunk 2 — Join & Lobby fixes (FR-799..FR-802).

## 2026-12-10 — Chunk 2: Join & Lobby hierarchy, private-link safety, and mobile overflow (FR-799..FR-802)
- Branch: `feat/046-ui-polish-create-mobile`
- Changed:
  - Updated `apps/web/src/ui/play-dom.ts`: `linkRow` uses secondary brass-outline buttons (`.hud-btn.hud-secondary`), wraps actions in `.hud-link-actions`, and supports `{ shareable: false }`.
  - Updated `apps/web/src/ui/play-join.ts`: collapsed `personalBlock` inside `<details class="hud-personal-disclosure">` with `STRINGS.personalShow` and `{ shareable: false }`; updated `showClosed` create link to `?create=1`.
  - Updated `apps/web/src/ui/play-lobby.ts`: displays map display name and pace duration (`STRINGS.lobbyMeta`) in the lobby header.
  - Updated `apps/web/src/ui/live-panel-style.ts`: fixed mobile Lobby horizontal overflow (single-column grid, `min-width: 0`, full-width URL input, 2-col 44 px action buttons).
  - Added tests for FR-799..FR-802 in `apps/web/test/spec-046-ui.test.ts`.
- Tests: `spec-046-ui.test.ts`, `play-shell.test.ts`, `live-scans.test.ts`, `strings-language.test.ts` — 4 files, 85 passed.
- State: Chunk 2 committed and pushed.
- Next step: Implement Chunk 3 — Live Match mobile & desktop fixes (FR-803..FR-809, NFR-222).
