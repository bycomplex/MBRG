# Plan 049 — Discord Avatars and Player Profile

Status: approved 2026-12-16 (user: "Sí, apruebo"). Covers FR-844..FR-864, NFR-238..NFR-244.
Three milestones: **M1** Protocol + Server (`medium-core`), **M2** Web avatars (`medium-ui`), **M3** Web Profile Variant A + visual verification (`medium-ui`).

## Files and responsibilities
- `packages/protocol` (`wire.ts`, `encode.ts`, `decode.ts`, `read.ts`) — optional validated `avatar?: string` (`isAvatarRef`, omitted when absent) on `PlayerListItem`, `PlayerJoinedEvent`, `LeaderboardRow` (FR-844, FR-845); new `ProfileReply`, `ProfileStats`, `ProfileRecentMatch`, `encodeProfile`, `readProfile` with exact key lists (FR-852..FR-857).
- `apps/server/src/store` (`schema.ts`, `store.ts`, `sqlite.ts`) — schema v7 additive index `results_by_player (player_id, match_id)` (zero data migration); `accountAvatars(discordIds)` one batched `IN (...)` query on `accounts` (FR-844..FR-846, NFR-239); `playerProfileData(playerId)` at most 2 indexed reads on `results` + `matches` (`stage = 'finished'` only; never reads `records`, `predictions`, `states`, or `secret`; FR-854, NFR-238, NFR-239).
- `apps/server/src/core/profile.ts` (new, pure) — `profileOf(account, playerMatches, matchTotals): ProfileReply` computing `matchesPlayed`, `correctPredictions`, `scoredPredictions`, `bestRank`, `wins`, `totalPoints`, and top-5 `recentMatches` in history order (`finishedAt DESC, matchId ASC`) using competition ranking (FR-854..FR-857).
- `apps/server/src/service/matches.ts`, `http/streams.ts` — `listPlayers` and `readLeaderboard` resolve page `discord:` ids in one `accountAvatars` call (NFR-239); `player-joined` is enriched from `accounts` at live emit and SSE replay time without persisting `avatar` in `events.payload_json` (FR-846, PD1).
- `apps/server/src/service/accounts.ts`, `http/server.ts` — `AccountService.profile(session)` + `GET /account/profile` (`body: 'none'`, `session: true`, `signIn: true`, read rate-limited): `404 sign-in-disabled` when off, `401 unauthorized` when signed out, `200 ProfileReply` for `ctx.session.discordId` only (no id param; FR-852, FR-853, FR-864).
- `apps/web/src/core/account.ts` — `discordIdOf`, `playerAvatarUrl(playerId, avatar, size?: 64 | 128)` validating `discord:<17..20 digits>` + `isAvatarRef` (`https://cdn.discordapp.com/avatars/<id>/<hash>.png?size=<size>`), exported `initialOf` (FR-848, FR-851).
- `apps/web/src/ui/avatar.ts` (new) — `createAvatarNode` / `patchAvatarNode`: `<img>` (`referrerpolicy="no-referrer"`, `loading="lazy"`, `decoding="async"`, `alt=""`, explicit `width`/`height`, `error` -> initial span) or initial span; keyed patching avoids recreating unchanged `<img>` nodes (FR-847..FR-851, NFR-240, NFR-244).
- `apps/web/src/core/{lobby-model,board-model,play-view}.ts`, `apps/web/src/ui/{play-lobby,board-panel,live-panel,play-session,play-main}.ts` — thread optional `avatar` into lobby rows, virtualised ranking rows + pinned own row, and in-match top bar badge; clicking signed-in top bar badge in lobby/match opens `Mi perfil` without interrupting the stream (FR-847, FR-850, FR-859, NFR-240).
- `apps/web/src/core/profile-view.ts` (new, pure) + `strings.ts` + `ui/live-net.ts` — `PlayNet.profile()` (`credentials: 'include'`); Spanish formatting for accuracy `%`, member-since/finish dates, average points, loading/error/empty states (FR-861..FR-863).
- `apps/web/src/ui/profile-modal.ts` (new) + `account-control.ts` + `account-style.ts` — `Mi perfil` menu item above `Cerrar sesión`; Variant A desktop modal / mobile bottom sheet (`role="dialog"`, `aria-modal="true"`, Escape/backdrop close, focus restore), 4 metric cards, recent matches with cached map thumbnails via `loadMapPreview` (FR-859..FR-862, NFR-244).

## Algorithm & wire shape
```
profileOf(account, playerMatches, matchTotals):
  if playerMatches empty -> zero counts, bestRank omitted, recentMatches: []
  totalsByMatch = group matchTotals by matchId
  for m in playerMatches (sorted finishedAt DESC, matchId ASC):
    totals = totalsByMatch[m.matchId]
    rank = 1 + count(t in totals where t > m.points)
    won = (m.points > 0 && m.points == max(totals)) ? 1 : 0
    accumulate matchesPlayed, correctPredictions, scoredPredictions, wins, totalPoints, bestRank = min(bestRank, rank)
    if recentMatches.length < 5: push { matchId, mapId, finishedAt, playerCount: totals.length, rank, points, correct, scored }
```
`GET /account/profile` -> `{ discordId, name, avatar, createdAt, stats: { matchesPlayed, correctPredictions, scoredPredictions, bestRank?, wins, totalPoints }, recentMatches: [{ matchId, mapId, finishedAt, playerCount, rank, points, correct, scored }] }`.

## Decisions (with discarded alternative)
- **PD1 Live avatar enrichment, never persisted in `events`/`players`**: Keeps `accounts` the single source of truth so updates and account deletion apply immediately on reads and SSE replays (FR-846). Discarded: denormalising `avatar` into `events`/`players`.
- **PD2 Additive schema v7 index `results_by_player (player_id, match_id)`**: Guarantees indexed profile reads independent of unrelated matches (NFR-239) without a separate profile cache table (simplifies FR-858 deletion). Discarded: table scan or cached stats table.
- **PD3 Reuse `loadMapPreview` for recent-match thumbnails**: Avoids new endpoints/rasterisers and degrades to a placeholder if a map is missing. Discarded: static/server thumbnails.
- **PD4 Omit `avatar` when absent**: Preserves byte-identical wire output for anonymous players and existing tests. Discarded: sending `"avatar": null`.

## Test strategy (Vitest)
- **Protocol**: round-trip + malformed refusal for optional `avatar` and `ProfileReply`.
- **Server**: v6 -> v7 upgrade; `EXPLAIN QUERY PLAN` (`results_by_player`); statement-count proxy (1 batched avatar read/page, <= 2 profile reads); `profileOf` ties/wins/0-point/top-5; HTTP self-only auth, anti-spoiler (running/halted/lobby excluded), immediate post-deletion 401 + avatar omission (including SSE replay), clean logs (FR-864).
- **Web**: unit tests for `playerAvatarUrl`, `avatar.ts`, 500+ row virtualised `board-panel` (zero `<img>` churn), `profile-view.ts`, `profile-modal.ts`; desktop + mobile screenshots under `.claude/review/049-avatars-profile/`.
