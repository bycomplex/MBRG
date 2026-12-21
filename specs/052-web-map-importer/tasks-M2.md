# Tasks 052 M2 — Private matches
Rules and models: `tasks.md`. Branch `feat/052-m2-private-matches`, after M1 is deployed. 🔒 = protected path.
Affected tests are run with `npx vitest run <files>`. **[hand]** marks a test that reads files, globs sources or starts a process, which an import-graph selection (`vitest --changed`) can miss. Regression = tests to **add**. Paths are short: `server/` = `apps/server/test/`, `web/` = `apps/web/test/`, `shared/` and `protocol/` = `packages/*/test/`, `map/` = `tools/build-map/test/`, `bot/` = `apps/bot/test/`.

## Match-scoped files and every `/maps/:mapId` assumption
New: `GET /matches/:id/map` (`{name}`) and `GET /matches/:id/map/:file`, only for bound matches, credential-free (the 96-bit match id is the capability), `private, no-store`. Owner: `GET /account/maps/:mapId/files/:file` with the session. `/maps/u-…` is always `unknown-map`, so it reveals nothing.

`LiveNet` takes a `MapSource` (`{mapId}` or `{matchId}`), chosen in one pure function from `isUserMapId(match.mapId)`. Places to change: `live-net.ts` (`readMapFiles`, `readFlagAtlas`, `mapCounts`, `mapPreviewData`), `live-runner.ts`, `live-main.ts`, `capture-load.ts`, `capture-main.ts`, `map-thumbnails.ts` (cache key: match or version, not map id), `play-lobby.ts`, `play-create.ts`, `profile-modal.ts`, `core/profile-view.ts`, `core/map-catalog.ts` (never show a raw `u-…` id). The bot reads `/maps/:mapId` in `server-client.ts` but cannot follow a private match: regression tests only.

Creation: `POST /account/maps/:mapId/matches` (`{timing, requestId}`), so `POST /matches` stays byte-identical. Private lobbies count in the existing caps. `GET /matches`, history and ranking exclude bound matches by an explicit condition. `GET /account/profile` (own profile only; no route shows another player's) keeps them for every participant and adds the bound version's name.

## Pending edits
One store function, `settleUserMap(mapId)`, promotes when no bound match is in lobby or running. It is called inside the same transaction as every terminal write (`persist` for finished/halted, `expireMatch`), at start after `startCheck`, and on upload. Creation and upload both decide inside a transaction on the single SQLite connection, so they cannot interleave. Files are removed after the commit.

## Tasks
- [x] **T2.1 🔒 Resolve the bound version.** `medium-core`. FR-971, FR-974, FR-985
  - Resolver by match in `mapForStep` and in the start check; cache of 4 immutable versions.
  - Done when: a bound match steps after two later versions; a missing or altered file halts it with `map-changed`.
  - Run: `server/{service-steps,service-halting,service-restart,service-create,service-client-view}`, **[hand]** `server/{maps-flags,maps-flags-read,canonical-digests,seed-golden,service-timeline-golden,core-timeline-golden,service-durability,service-faults}`.
  - Regression: predefined maps are still read at every step, with the same digests; a v7 database with a running match continues.
- [x] **T2.2 🔒 Create a match on an own map.** `medium-core`. FR-952, FR-953, FR-976
  - `POST /account/maps/:mapId/matches`; bound in the same transaction; same timing limits, caps and memo rules.
  - Done when: not the owner, deleted, pending and sign-in off are each refused; a repeated `requestId` returns the same match.
  - Run: `server/{service-create,http-public-limits,http-client-create,core-lobby}`, **[hand]** `server/{config-creation-boundary,protected-files}`.
  - Regression: `POST /matches` with a `u-…` id is `unknown-map` for anonymous, bot and operator; the public creation wire fixtures are unchanged.
- [ ] **T2.3 🔒 Exclusions.** `medium-core`. FR-976, NFR-281
  - `GET /matches`, history, ranking, `/config`. Own profile: a private match appears with its map name for each signed-in participant (DU4).
  - Done when: with a private match in every stage, no public reply contains its match id, map id or name; paging has no gaps; owner and guest see it in their own profile, a non-participant does not.
  - Run: `server/{store-client-list,store-profile,http-profile,http-reads,core-profile,history-isolation,history-secrecy,history-bounds,ranking-bounds}`, **[hand]** `server/history-source-scan`.
  - Regression: lists, history, ranking and profile of a database without private matches are byte-identical; query plans still use their indexes.
- [ ] **T2.4 🔒 Match-scoped files and name.** `medium-core`. FR-977, NFR-281
  - Done when: the bound bytes are served after an edit and after deletion; a public match on these routes is `unknown-map`; every reply, errors included, has the private cache header.
  - Run: `server/{http-reads,http-cors-wire}`, **[hand]** `server/{http-maps,maps-flags,http-purity}`.
  - Regression: `/maps/*` keeps its headers, including one year `immutable` with the right `?v=` (FR-986).
- [ ] **T2.5 🔒 Re-import and pending edits.** `medium-core`. FR-972, FR-973
  - Versions route, `settleUserMap`, discard, notice count, start recovery, delete while running.
  - Done when: promotion is proven for finished, halted and expired, by clock step, host advance and start; kill tests before and after each commit.
  - Run: `server/{service-steps,service-halting,service-restart,core-lobby}`, **[hand]** `server/{service-durability,service-faults,service-seam,stream-restart}`.
  - Regression: the order of writes per transaction of matches on predefined maps is unchanged.
- [ ] **T2.6 🔒 Account deletion and retention.** `medium-core`. NFR-286, FR-971
  - Done when: unreferenced versions go, referenced ones stay without an owner, and a purged expired lobby frees its version.
  - Run: `server/{http-accounts,store-accounts,http-profile}`, **[hand]** `server/service-db-secrecy`.
  - Regression: deleting an account without maps does the same writes as today.
- [ ] **T2.7 Viewer reads by match link.** `medium-general`. FR-977
  - `MapSource`, names and thumbnails in the files listed above.
  - Done when: a private match opens from its link signed out, in lobby, live, finished and capture mode; no `u-…` id is ever shown.
  - Run: `web/{live-net-flags,live-runner,capture-load,capture-flags,map-thumbnail,profile-view,profile-modal,play-view,spec-046-ui}`, **[hand]** `web/{live-net,anti-spoiler,live-scans,purity,strings-language,build-output}`, `server/{viewer-live,viewer-live-child}`.
  - Regression: a predefined match makes exactly the same requests, in the same order (NFR-289).
- [ ] **T2.8 Bot regression and secrecy sweep.** `medium-general`
  - Run: `bot/{bot-flow,bot-create-client-only,bot-flow-history,bot-flow-ranking}`, **[hand]** `bot/{bot-flow-large-map,bot-scans}`, `server/server-log-scan`.
  - Regression: bot creation, history, ranking and captures against a server that also holds private matches show none of them.

**Deploy check**: switch still off; one Discord match end to end with its round image; a match started before the deploy continues.
