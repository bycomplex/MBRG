# Tasks 049 — Discord Avatars and Player Profile

Rules: tests first (red), then code; `npm test` + `npm run typecheck` green before each commit; append one entry to `PROGRESS.md` per task (branch, state, next step); stop at the end of each milestone for `strong` review.

## Milestone 1 — Protocol and server (`medium-core`, reviewed by `strong`)

- [x] **T1. Protocol wire types, encoders, and readers for avatars and profile.** FR-844, FR-845, FR-852..FR-857
  - Add optional validated `avatar` (`isAvatarRef`, omitted when absent) to `PlayerListItem`, `PlayerJoinedEvent`, and `LeaderboardRow` in `packages/protocol`.
  - Add `ProfileReply`, `ProfileStats`, `ProfileRecentMatch`, `encodeProfile`, and `readProfile` with exact key lists.
  - Done when: protocol unit tests cover valid/missing/malformed `avatar` and empty/populated `ProfileReply`; existing protocol tests remain green with byte-identical output when `avatar` is absent.

- [x] **T2. Store schema v7 index, batched avatar lookup, and pure profile aggregation.** FR-844, FR-846, FR-854..FR-857, NFR-238, NFR-239
  - Add schema v7 additive index `results_by_player (player_id, match_id)` in `apps/server/src/store/schema.ts`.
  - Add `accountAvatars(discordIds)` (one batched query) and `playerProfileData(playerId)` (at most 2 indexed reads over `stage = 'finished'` matches and `results` only) in `store.ts` / `sqlite.ts`.
  - Implement pure `apps/server/src/core/profile.ts` (`profileOf`: competition rank, wins, 0-point matches, top-5 history order).
  - Done when: store upgrade (v6 -> v7), query-plan (`results_by_player` used), statement-count, and `core/profile` unit tests pass.

- [x] **T3. Expose live Discord avatars on public match reads and SSE replay.** FR-844..FR-846, FR-858, NFR-239
  - Enrich `listPlayers` and `readLeaderboard` in `apps/server/src/service/matches.ts` with one batched `accountAvatars` call per page for `discord:` ids.
  - Enrich `player-joined` events with live `avatar` at live emit and SSE replay time without persisting `avatar` in `events.payload_json` (PD1).
  - Done when: HTTP + SSE tests prove active `discord:` accounts include `avatar`, anonymous/bot-only/null-avatar players omit it, updated avatars reflect immediately, deleted accounts omit `avatar` immediately (including on SSE replay), and only 1 avatar query runs per page.

- [x] **T4. `GET /account/profile` route with privacy, anti-spoiler, and deletion guarantees.** FR-852..FR-858, FR-864, NFR-238, NFR-239, NFR-242
  - Add `AccountService.profile(session)` and route `GET /account/profile` (`session: true`, `signIn: true`, read rate-limited).
  - Return `404 sign-in-disabled` when sign-in is off, `401 unauthorized` when signed out, and `200 ProfileReply` for the session's own `discord:<id>` only.
  - Done when: HTTP tests prove self-only access, unauthenticated refusal, anti-spoiler exclusion of lobby/running/halted matches, immediate 401 after account deletion, and captured logs contain no Discord ids, avatar hashes, tokens, or profile payloads.

## Milestone 2 — Web avatars (`medium-ui`, reviewed by `strong`)

- [x] **T5. Pure avatar URL helper and reusable lazy DOM avatar component.** FR-847..FR-851, NFR-240, NFR-244
  - Add `discordIdOf`, `playerAvatarUrl(playerId, avatar, size)` (`cdn.discordapp.com`, `size=64|128`, strict id + hash validation), and exported `initialOf` in `apps/web/src/core/account.ts`.
  - Create `apps/web/src/ui/avatar.ts` (`createAvatarNode`, `patchAvatarNode`) with `referrerpolicy="no-referrer"`, `loading="lazy"`, `decoding="async"`, `alt=""`, explicit `width`/`height`, error fallback to initial, and no DOM churn when `src`/`initial` are unchanged.
  - Done when: unit tests verify URL validation/rejection, `no-referrer`, `loading="lazy"`, error fallback, and idempotent DOM patching.

- [x] **T6. Render avatars in lobby player list and virtualised ranking panel.** FR-847..FR-851, NFR-240
  - Thread optional `avatar` through `core/lobby-model.ts`, `ui/play-lobby.ts`, `core/board-model.ts`, and `ui/board-panel.ts` (including pinned own row).
  - Ensure `board-panel.ts` patches avatar slots in place on virtual scroll and per-second updates without recreating unchanged `<img>` nodes.
  - Done when: unit tests cover lobby + ranking rendering with mixed Discord avatars and anonymous initial fallbacks, including a 500+ row ranking test verifying virtualisation and zero `<img>` churn on refresh.

- [x] **T7. Render avatar in in-match top bar player badge.** FR-847..FR-851
  - Thread the signed-in player's avatar into the in-match top bar player chip (`core/play-view.ts`, `ui/live-panel.ts`, `ui/play-session.ts`, `ui/play-main.ts`) on desktop and mobile viewports, with initial fallback for anonymous/no-avatar players.
  - Done when: unit tests verify top bar badge renders Discord avatar when present and initial fallback otherwise without breaking anonymous play.

## Milestone 3 — Web Profile Variant A and visual verification (`medium-ui`, reviewed by `strong`)

- [x] **T8. Profile view model, Spanish strings, and `PlayNet.profile()` transport.** FR-852, FR-861..FR-863
  - Add `PlayNet.profile()` (`GET /account/profile`, `credentials: 'include'`) in `apps/web/src/ui/live-net.ts`.
  - Create pure `apps/web/src/core/profile-view.ts` (accuracy %, member-since date, match finish date, average points, empty/loading/error view states) and add all new Spanish UI strings to `apps/web/src/core/strings.ts`.
  - Done when: unit tests cover `profile-view.ts` (0 matches, populated matches, 0-point matches, missing map fallback) and `PlayNet.profile()` decode/error handling; language/strings scans pass.

- [ ] **T9. Profile Variant A modal / mobile bottom sheet and `Mi perfil` entry points.** FR-859..FR-863, NFR-244
  - Create `apps/web/src/ui/profile-modal.ts` and styles in `account-style.ts`: desktop modal / mobile bottom sheet, `role="dialog"`, `aria-modal="true"`, backdrop + `Escape` + close button dismissal with focus restoration, loading / error+retry / empty states, 4 metric cards, and recent-match rows with cached map thumbnails via `loadMapPreview`.
  - Wire `Mi perfil` into `ui/account-control.ts` (above `Cerrar sesión`) and into the signed-in top bar badge in Lobby (`ui/play-lobby.ts`) and Match (`ui/live-panel.ts`, `ui/play-main.ts`) without interrupting the live stream.
  - Done when: DOM tests verify opening/closing, focus restoration, loading/retry/empty states, map thumbnail hookup, and uninterrupted stream state.

- [ ] **T10. Visual verification, full suite, and documentation updates.** NFR-241..NFR-243, done criteria
  - Capture and review desktop (1280 px) and mobile (390 px) screenshots of top bar badge, lobby player list, ranking panel (mixed avatars + initial fallbacks), and Profile Variant A modal/bottom sheet (with map thumbnails) under `.claude/review/049-avatars-profile/`.
  - Run full `npm run typecheck` and `npm test`; verify no new runtime dependencies were added.
  - Update `specs/049-avatars-profile/spec.md` (`Status: implemented`), `MEMORY.md`, `docs/board.md`, and archive spec in the feature PR.
  - Done when: screenshots are reviewed, CI (`typecheck` + `test`) is green, and docs/spec status are updated.
