# Spec 049 — Progress

## 2026-12-16 — Draft spec written
- Created `specs/049-avatars-profile/spec.md` (Full SDD, FR-844..FR-864, NFR-238..NFR-244) covering Discord avatars with initial fallback (top bar badge, lobby player list, ranking panel), amendment to spec 048 FR-842 for avatar hash exposure, privacy/anti-spoiler rules, performance on large rankings, account deletion behaviour, and Profile Variant A (modal on desktop, bottom sheet on mobile, map thumbnails on recent matches).
- Open questions OQ1–OQ3 documented with recommendations.
- No product code changed.
- **Branch**: `feat/049-avatars-profile`. **State**: `spec.md` drafted and pushed, awaiting user approval and OQ1–OQ3 answers. **Next step**: after approval, write `plan.md` and `tasks.md` and stop for plan approval.

## 2026-12-16 — Spec approved; plan and tasks drafted
- Updated `specs/049-avatars-profile/spec.md` to `Status: approved 2026-12-16` with OQ1–OQ3 answered (all recommendations accepted; FR-859 updated with lobby/in-match top bar badge access).
- Created `specs/049-avatars-profile/plan.md` (3 milestones: M1 Protocol + Server, M2 Web avatars, M3 Web Profile Variant A + visual verification; schema v7 additive index `results_by_player`, live avatar enrichment never persisted in `events`, `GET /account/profile`).
- Created `specs/049-avatars-profile/tasks.md` (10 tasks T1–T10 covering FR-844..FR-864 and NFR-238..NFR-244).
- No product code changed.
- **Branch**: `feat/049-avatars-profile`. **State**: `plan.md` and `tasks.md` drafted and pushed, awaiting user approval. **Next step**: after plan approval, start M1 (`medium-core` implementer, T1–T4).

## 2026-12-16 — Plan and tasks approved
- Updated `specs/049-avatars-profile/plan.md` to `Status: approved 2026-12-16` (user: "Sí, apruebo").
- Planning phase complete; no product code written.
- **Branch**: `feat/049-avatars-profile`. **State**: `spec.md`, `plan.md`, and `tasks.md` all approved and pushed. **Next step**: launch M1 implementer (`medium-core`) for T1–T4 (protocol + server avatars & profile), then `strong` review.

## 2026-12-16 — M1 T1 protocol avatars and profile (implementer, `medium-core`)
- `packages/protocol`: optional validated `avatar` (`isAvatarRef`) after the last member of `PlayerListItem`, `PlayerJoinedEvent`, `LeaderboardRow` (written only when present; refused on a player id that is not `discord:<snowflake>`, on both the encoder and the reader); `ProfileReply`/`ProfileStats`/`ProfileRecentMatch`, `PROFILE_*_KEYS`, `PROFILE_RECENT_MAX`, `encodeProfile`, `readProfile` (exact key lists; counts must agree: correct <= scored, wins <= played, bestRank present exactly when played > 0, <= 5 recent matches, rank <= playerCount).
- Key lists now end with `avatar`: six existing tests that pinned the old lists (`encode*.test.ts`, `service-players.test.ts`, `hand-run-script.test.ts`) were updated to keep their intent; bytes without `avatar` are unchanged (new tests pin it).
- Tests: `packages/protocol/test/avatar-profile.test.ts`. `npm run typecheck` clean; protocol, web, bot suites and the two touched server tests green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T1 done. **Next step**: T2 (schema v7 index, `accountAvatars`, `playerProfileData`, `core/profile.ts`).

## 2026-12-16 — M1 T2 store v7, avatars lookup, profile aggregation (implementer, `medium-core`)
- `store/schema.ts`: `SCHEMA_VERSION` 7, `SCHEMA_V7_ADDITIONS` = one index `results_by_player (player_id, match_id)`; `openStore` upgrades v1..v6 in one transaction (v6 only adds the index); `main.ts` self-check now says 7. Existing version-pinning tests (`store-open`, `store-upgrade-v3..v6`, `service-v1-database`) moved from 6 to 7 and "future version" from 7 to 8.
- `Store.accountAvatars(discordIds)`: ONE statement per group of up to 1,000 distinct ids (`accountAvatarsSql`), only accounts with an avatar, by Discord id; `Store.playerProfileData(playerId)`: `READ_SQL.profileMatches` + `READ_SQL.profileTotals` (2 statements, 1 when the player has none), `stage = 'finished'` only, never records/predictions/states/events/secret. `withFaults` passes both through.
- `core/profile.ts`: pure `profileOf(account, playerMatches, matchTotals)` (competition rank, wins = top total > 0 with ties, 0-point matches count, top-5 history order, `bestRank` omitted at 0 matches, inconsistent input is a RangeError).
- Tests: `core-profile`, `store-profile` (avatars, finished-only, ordering, statement counts 2 with 10/300/+1,000 unrelated matches, plan through `results_by_player` with no SCAN, SQL scan), `store-upgrade-v7`. Typecheck clean; store, core-purity, protected-files, config-unchanged suites green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T2 done. **Next step**: T3 (enrich `players`, `leaderboard`, `player-joined` live and on replay with the live avatar).

## 2026-12-16 — M1 T3 live avatars on players, leaderboard and join events (implementer, `medium-core`)
- `service/matches.ts`: `avatarsOf(ids)` = ONE `store.accountAvatars` call for the `discord:` ids of a page (none when the page has no Discord player), `avatarOf`, `withAvatars(events)` (copies the `player-joined` events of Discord players; stored events untouched, PD1). Applied to `players()` (ids of the page only), `leaderboard()` (page items), `eventsAfter()` (every SSE replay and catch-up) and `publish()` (one lookup per decision, the same bytes to every stream). A lookup that fails on `publish` sends the events as stored (never undoes the decision); on a read it is `unavailable` (503).
- Avatar is read from `accounts` every time: a new sign-in avatar shows at once, a deleted account shows none on the next read, including on a replay (FR-846, FR-858).
- Tests: `http-avatars.test.ts` (14: players, leaderboard, replay, live to two streams byte-identical, anonymous join unchanged, failure paths, statement counts, no extra account field). Spec 048's FR-842 test (`http-predict-session.test.ts`) now expects the avatar on the players and leaderboard reads only. `npm run typecheck` clean; `apps/server` suite: 202 files green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T3 done. **Next step**: T4 (`GET /account/profile`, new `unauthorized` kind decision to flag for review).

## 2026-12-16 — M1 T4 `GET /account/profile` (implementer, `medium-core`)
- `GET /account/profile` (`http/server.ts`): `body: 'none'`, `signIn: true` (404 `sign-in-disabled` first), `session: true`, `checkQuery: noQuery` (no id, no query: nothing but the session picks the account, FR-853), `authorize`: unreadable session -> 503 `unavailable`, no session -> 401 `unauthorized`. `AccountService.profile(session)`: `getAccount` + `playerProfileData(discord:<session id>)` + `profileOf`, in one `guarded` read; an account deleted since the session was read is `unauthorized`; reply is `encodeProfile`. `Cache-Control: no-store` comes from the common reply path. No new log event (FR-864): a profile read logs nothing.
- DECISION TO REVIEW: the plan says `401 unauthorized` but no such kind existed (closed `ERROR_ORDER`; `/account/delete` answers `forbidden` 403). Followed the approved plan: new kind `unauthorized` (401), placed just before `forbidden` in `ERROR_ORDER` (31 entries), `STATUS_OF_KIND`, and the three tests that pin the kind list or the status table (`errors.test.ts`, `http-status.test.ts`, `config-unchanged.test.ts`). The "never 401" comment in `status.ts` now says the only 401 is this kind. Alternative if the reviewer prefers no new kind: reuse `forbidden` 403 as `/account/delete` does.
- Tests: `http-profile.test.ts` (14: sign-in off, signed out in five forms, session/profile store failure -> 503, self-only (query/suffix/method refused; two sessions, two profiles), stats and recent matches with running/halted/lobby/unrelated matches excluded, top-5, zero matches, live name/avatar, immediate 401 after deletion, one `playerProfileData` call with the session's own id and none when refused, log has no id/avatar/token/figure).
- **Branch**: `feat/049-avatars-profile-impl`. **State**: M1 (T1-T4) done, full `npm run typecheck` and `npm test` run at the end. **Next step**: `strong` review of M1; then M2 (web avatars). No PR to `main` yet.

## 2026-12-16 — M2 T5 avatar address helper and slot component (implementer)
- `core/account.ts`: `AvatarSize` (64 | 128), `avatarUrl(id, hash, size)` (strict id + hash, CDN only), `discordIdOf`, `playerAvatarUrl(playerId, avatar, size)` (none for `player:` ids, FR-851), exported `initialOf`, `AvatarSpec` + `avatarSpecOf`.
- `ui/avatar.ts`: `createAvatarNode(doc, spec, {px, className})` / `patchAvatarNode(node, spec)`: a fixed-size box that always holds the initial and, with an address, one `<img>` (`referrerpolicy=no-referrer`, `loading=lazy`, `decoding=async`, `alt=""`, `width`/`height`); an `error` removes the image (initial stays) and that address is not requested again; a patch with the same address and initial writes nothing; a new address reuses the same `<img>` and writes only `src`.
- Tests: `avatar.test.ts` (13) with a small fake DOM in `test/helpers/fake-dom.ts` (the web workspace has no DOM library and 049 adds no dependency). Web typecheck clean; account/scan tests green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T5 done. **Next step**: T6 (lobby roster + ranking rows use the slot; CSS for `.hud-avatar`).

## 2026-12-16 — M2 T6 lobby player list and virtualised ranking avatars (implementer)
- `core/lobby-model.ts`: threads optional `avatar` from `player-joined` frames and `players` pages.
- `ui/lobby-roster.ts` + `ui/play-lobby.ts`: keyed lobby roster patching with `createAvatarNode` / `patchAvatarNode` (28 px) so joins add one card without recreating existing `<img>` nodes.
- `core/board-model.ts` + `ui/board-panel.ts`: threads `AvatarSpec` into scored rows, tail rows, and the pinned own row (`version` includes `mineRow?.avatar.url`); `board-panel.ts` patches avatar slots in place on virtual scroll and per-second refreshes without recreating unchanged `<img>` nodes.
- `ui/live-panel-style.ts`: `.hud-avatar`, `.hud-avatar-initial`, `.hud-avatar-img`, and 4-column `.hud-boardrow` grid.
- Tests: `avatar-lists.test.ts` (14, including 600-row virtualised ranking, zero `<img>` churn on 20 refreshes, scroll windowing, error fallback, pinned own row); updated 2 `toStrictEqual` expectations in `play-view.test.ts` for `BoardRowView.avatar`. Typecheck clean; all 155 web test files (2,395 tests) green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T6 done. **Next step**: T7 (in-match top bar player badge avatar).

## 2026-12-16 — M2 T7 in-match top bar player badge avatar (implementer)
- `core/board-model.ts`: exported `boardOwnAvatar(state)` returning the viewer's live avatar reference from the board when listed.
- `core/play-view.ts`: added `chipAvatar: AvatarSpec | undefined` to `PlayHud` and optional `avatar?: string` to `PlayInput`; prefers live `boardOwnAvatar` once the viewer is listed (reflecting updates and immediate account deletion) and falls back to `input.avatar` before the board loads (also threaded to the pinned own row). Anonymous players always resolve to initial fallback.
- `ui/play-session.ts`: reads `/me` once on start only for `discord:<snowflake>` players (never for anonymous `player:` visitors) to supply `accountAvatar` immediately before/without the player's board page.
- `ui/live-panel.ts` + `ui/live-panel-style.ts`: added a 20 px `createAvatarNode` / `patchAvatarNode` slot (`.hud-chip-avatar`) inside `.hud-playerchip` on desktop and mobile; idempotent patching avoids `<img>` churn on 1 s HUD ticks, and error falls back to the initial.
- Tests: `avatar-chip.test.ts` (9 tests covering `playHud`, `createPlaySession`, and desktop + mobile `createLivePanel` DOM/error/no-churn/anonymous behavior). `npm run typecheck` clean; 10 affected web test files (218 tests) green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T7 done (all M2 tasks T5–T7 implemented). **Next step**: capture desktop + mobile before/after screenshots under `.claude/review/049-m2/`, post slider widgets, run full `npm test` + `npm run typecheck`, and stop for `strong` review.

## 2026-12-16 — M3 T8 profile view model, Spanish strings, and `PlayNet.profile()` (implementer)
- `ui/live-net.ts`: added `PlayNet.profile()` (`GET /account/profile`, `credentials: 'include'`, decoded via `readProfile`).
- `core/profile-view.ts` (new, pure, ASCII-only): `profileViewOf`, `profileLoadingState`, `profileErrorState`, `profileReadyState` formatting 128 px avatar, member-since date, 4 metric cards (matches, accuracy % + hits, best rank + wins, total points + average), empty state, and recent-match rows with Spanish map display name fallback (`mapDisplayName`).
- `core/strings.ts`: added Spanish profile strings using allowlisted placeholders only.
- Tests: `profile-view.test.ts` (4), `profile-net.test.ts` (2); `strings-language.test.ts` (10) and `npm run typecheck` green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T8 done. **Next step**: T9 (Profile Variant A modal / mobile bottom sheet, `Mi perfil` entry points, and M2 review findings).

## 2026-12-16 — M3 T9 Profile Variant A modal / mobile bottom sheet and entry points (implementer)
- `ui/profile-modal.ts` (new) + `ui/account-style.ts` + `core/strings.ts`: Profile Variant A centred modal on desktop and bottom sheet on phone (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`), backdrop / `Escape` / close button dismissal with focus restoration, loading / error + retry / empty states, 4 metric cards, and recent-match rows with cached map thumbnails via `loadMapPreview`.
- Entry points: `ui/account-control.ts` (`Mi perfil` above `Cerrar sesión`), `ui/play-lobby.ts` (signed-in top bar badge opening `Mi perfil` without closing lobby stream), `ui/play-session.ts` + `ui/live-panel.ts` (`Mi perfil` in top bar chip popover for `discord:` players only, leaving anonymous play and live stream uninterrupted).
- M2 review findings addressed: reduced phone `.hud-playerchip` horizontal padding to `2px 6px` (`gap: 4px`) in `ui/live-panel-style.ts`; cleared `chipAvatar` slot when `hud.play?.chipAvatar` becomes `undefined` in `ui/live-panel.ts`.
- Tests: `profile-modal.test.ts` (7 tests) + 9 affected test files (155 tests) + `npm run typecheck` green.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: T9 done. **Next step**: T10 (desktop + mobile screenshots under `.claude/review/049-m3/`, before/after sliders, full `npm run typecheck` + `npm test`, update `spec.md`, `MEMORY.md`, `docs/board.md`).

## 2026-12-16 — M3 T10 visual verification, full suite, and docs updates (implementer)
- Visual verification: captured and reviewed desktop (1280×720) and mobile (390×844) before/after screenshots under `.claude/review/049-m3/` (Profile Variant A modal + phone bottom sheet with map thumbnails and updated compact mobile top bar chip); added `box-sizing: border-box` on `.profile-scrim` and `min-width: 0` on `.profile-dialog` after reviewing mobile capture; posted before/after slider widgets in thread.
- Docs updated: `specs/049-avatars-profile/spec.md` (`Status: implemented`), `MEMORY.md`, `docs/board.md`, `specs/049-avatars-profile/tasks.md` (T1–T10 all `[x]`). No new runtime dependencies added (NFR-241).
- Verification: full `npm run typecheck` and `npm test` executed at end of M3.
- **Branch**: `feat/049-avatars-profile-impl`. **State**: M3 (T8–T10) complete; all tasks T1–T10 done. **Next step**: final `strong` review, then archive spec and open PR to `main`.

## 2026-12-17 — Pre-PR polish and archive (implementer)
- Archived `specs/049-avatars-profile/` to `specs/archive/049-avatars-profile/`; updated `docs/board.md` and `MEMORY.md`.
- `ui/profile-modal.ts`: added `Tab` / `Shift+Tab` focus trap inside `.profile-dialog` (`focusablesOf`).
- `test/profile-modal.test.ts`: added tests for modal Tab/Shift+Tab trapping and `showLobby` `.hud-lobby-profile` button (signed-in opens modal without aborting stream; anonymous omits button).
- **Branch**: `feat/049-avatars-profile-impl`. **State**: PR open against `main` (squash), awaiting user review. **Next step**: user review and merge.
