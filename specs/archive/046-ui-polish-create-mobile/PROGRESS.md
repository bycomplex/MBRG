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

## 2026-12-10 — Chunk 3: Live Match mobile & desktop fixes + 0px cartographic identity (FR-803..FR-809, NFR-222)
- Branch: `feat/046-ui-polish-create-mobile`
- Changed:
  - `apps/web/src/ui/live-panel.ts`: placed mobile `victim` banner above `predictBox` (FR-803), added on-demand mobile minimap toggle button `Vista` (FR-804), added `data-history` state for round-1 strip hiding (FR-805), added inline quick filter for >12 candidate factions (FR-807), marked redundant `first`/`last` nav buttons with `.hud-nav-ends` (FR-808).
  - `apps/web/src/ui/board-panel.ts`: fallback initial `viewHeight` in `paint()` so auto-sized `Clasificación` renders rows cleanly on first paint (FR-809).
  - `apps/web/src/ui/live-panel-style.ts`: sharp `0px` corners across HUD frames/buttons/cards/pills/dots (NFR-222), mobile victim pill styling and stacked duel callout for long names (FR-803), mobile minimap hidden behind toggle by default (FR-804), single-row mobile round strip (FR-805), deduplicated desktop countdown (FR-806), 116px desktop `.hud-picks` (FR-807), hidden desktop `.hud-nav-ends` (FR-808), auto-sized `.hud-right` leaderboard (FR-809).
  - Updated `apps/web/test/spec-046-ui.test.ts` and `apps/web/test/play-shell.test.ts`.
- Tests: 8 files, 169 passed.
- State: Chunk 3 committed and pushed.
- Next step: Run `unslop-ui` pass, capture after screenshots (desktop 1440x900 + mobile 390x844), build before/after slider widget, run full `npm run typecheck` and `npm test`.

## 2026-12-10 — Final pass: unslop-ui, visual verification, typecheck, full tests, archive & PR
- Branch: `feat/046-ui-polish-create-mobile`
- Changed:
  - `unslop-ui` pass: removed U24 edge accent stripes on `.create-selected` and `.hud-lobby-meta`, removed U9 decorative flavor badges on map thumbnails, removed U21 arrow on `createBack`.
  - Visual polish after reviewing screenshots: added `resize` listener in `openCard()` (`apps/web/src/ui/play-dom.ts`) so Join/Lobby switch layout dynamically on viewport resize; tuned desktop `.hud-picks` `max-height: 108px`; deduplicated `.hud-predict-count` on phone too; added `box-sizing: border-box` on `.hud-input`.
  - Verified 10/10 captures at `1440x900` and `390x844` under `.claude/review/046/` with zero horizontal overflow (`scrollWidth <= clientWidth`).
  - Rendered interactive before/after slider widget in thread.
  - Set `Status: implemented`, archived spec to `specs/archive/046-ui-polish-create-mobile/`, updated `MEMORY.md` and `docs/board.md`.
- State: Ready for PR review (do not merge without explicit user word).
- Next step: User reviews PR and approves merge.
