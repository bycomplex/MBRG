# Plan 049 — Discord Avatars and Player Profile

Status: draft (awaiting approval). Covers FR-844..FR-864, NFR-238..NFR-244.
Three milestones: **M1** Protocol + Server avatars & profile (`medium-core`), **M2** Web avatars in top bar, lobby & ranking (`medium-ui`), **M3** Web Profile Variant A + visual verification (`medium-ui`).

## Files and responsibilities

### Protocol (`packages/protocol`)
- `src/wire.ts`, `src/encode.ts`, `src/decode.ts`, `src/read.ts` —
  - Optional `avatar?: string` (validated with `isAvatarRef`, omitted when undefined) on `PlayerListItem`, `PlayerJoinedEvent`, and `LeaderboardRow` (FR-844, FR-845). Existing wire bytes for rows without an avatar are byte-identical.
  - New `ProfileReply`, `ProfileStats`, `ProfileRecentMatch` types, key lists (`PROFILE_REPLY_KEYS`, `PROFILE_STATS_KEYS`, `PROFILE_RECENT_KEYS`), canonical encoder `encodeProfile`, and strict reader `readProfile` (FR-852..FR-857).

### Server (`apps/server`)
- `src/store/schema.ts`, `src/store/store.ts`, `src/store/sqlite.ts` —
  - Schema v7 additive index only (zero data migration, v6 rows untouched): `CREATE INDEX IF NOT EXISTS results_by_player ON results (player_id, match_id)`.
  - `accountAvatars(discordIds: readonly string[]): ReadonlyMap<string, string>` — one batched `IN (...)` query on `accounts` returning non-null avatars for active accounts (FR-844..FR-846, NFR-239).
  - `playerProfileData(playerId: string)` — at most 2 indexed reads on `results` + `matches` (`m.stage = 'finished'` only; never touches `records`, `predictions`, `states`, or `matches.secret`): (1) per-match aggregates for `playerId`, (2) per-match player point totals for only those finished `match_id`s (FR-854, NFR-238, NFR-239).
- `src/core/profile.ts` (new, pure) — `profileOf(account, playerMatches, matchTotals): ProfileReply`. Pure deterministic aggregation of `matchesPlayed`, `correctPredictions`, `scoredPredictions`, `bestRank`, `wins`, `totalPoints`, and up to 5 `recentMatches` in history order (`finishedAt DESC, matchId ASC`) using competition ranking (FR-854..FR-857).
- `src/service/matches.ts` + `src/http/streams.ts` —
  - `listPlayers` and `readLeaderboard`: extract `discord:<id>` ids from the page, call `store.accountAvatars(ids)` once per page, attach `avatar` when present (FR-844..FR-846, NFR-239).
  - `player-joined`: persisted `events` row stays unchanged (no `avatar` stored in `events.payload_json`); live emission and SSE replay enrich `player-joined` from `accounts` at emit/replay time (FR-846, PD1).
- `src/service/accounts.ts` + `src/http/server.ts` —
  - `AccountService.profile(session)`: reads `store.getAccount(session.discordId)` + `store.playerProfileData('discord:' + session.discordId)` and folds via `profileOf`.
  - New route `GET /account/profile` (`body: 'none'`, `session: true`, `signIn: true`): returns `404 sign-in-disabled` when sign-in is off, `401 unauthorized` when `ctx.session` is undefined, `200 ProfileReply` for `ctx.session.discordId` only (no path/query id parameter, FR-852, FR-853). Uses existing source read limiter. No new log fields containing ids/hashes (FR-864).

### Web (`apps/web`)
- `src/core/account.ts` — `discordIdOf(playerId)` and `playerAvatarUrl(playerId, avatar, size?: 64 | 128)` validating `discord:<17..20 digits>` + `isAvatarRef`, returning `https://cdn.discordapp.com/avatars/<id>/<hash>.png?size=<size>` or `undefined`; `initialOf(name)` exported (FR-848, FR-851).
- `src/ui/avatar.ts` (new) — `createAvatarNode(opts)` and `patchAvatarNode(slot, opts)`: renders `<img>` (`referrerpolicy="no-referrer"`, `loading="lazy"`, `decoding="async"`, `alt=""`, explicit `width`/`height`, `error` -> initial span fallback) or initial span; keyed by `src` + `initial` so per-second HUD refreshes never recreate unchanged `<img>` nodes (FR-847..FR-851, NFR-240, NFR-244).
- `src/core/lobby-model.ts`, `src/ui/play-lobby.ts` — carry optional `avatar` on lobby players; render avatar in lobby player rows + topbar profile access when signed in (FR-847, FR-859).
- `src/core/board-model.ts`, `src/ui/board-panel.ts` — carry optional `avatar` on `BoardRowView` (from `LeaderboardRow` and `TailRow`); render avatar in virtualised rows and pinned own row without DOM churn (FR-847, FR-850, NFR-240).
- `src/core/play-view.ts`, `src/ui/live-panel.ts`, `src/ui/play-session.ts`, `src/ui/play-main.ts` — pass signed-in player's avatar (from `/me` or roster) to top bar player chip; clicking the chip when signed in opens `Mi perfil` (keeping personal link accessible) without interrupting the live stream (FR-847, FR-859).
- `src/core/profile-view.ts` (new, pure) + `src/core/strings.ts` — Spanish formatting for accuracy `%`, member-since date, relative/short finish date, average points, empty/loading/error copy (FR-861..FR-863).
- `src/ui/live-net.ts` — `PlayNet.profile()` calling `GET /account/profile` with `credentials: 'include'` (follows `lessons/web.md` single `fetch` module rule).
- `src/ui/profile-modal.ts` (new) + `src/ui/account-style.ts` — Variant A modal (desktop) / bottom sheet (mobile), `role="dialog"`, `aria-modal="true"`, backdrop/Escape/close-button dismissal with focus restoration, 4 metric cards, recent matches with cached map thumbnails via `loadMapPreview` (FR-859..FR-862, NFR-244).
- `src/ui/account-control.ts` — add `Mi perfil` menu item above `Cerrar sesión` opening `profile-modal.ts` (FR-859).

## Algorithms & interface

### Profile aggregation (`core/profile.ts`)
```
profileOf(account, playerMatches, matchTotals):
  // playerMatches: finished matches where playerId has >= 1 result row
  if playerMatches is empty:
    return { discordId, name, avatar, createdAt, stats: { matchesPlayed: 0, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 }, recentMatches: [] }

  totalsByMatch = group matchTotals by matchId -> list of totalPoints
  for each m in playerMatches (already sorted finishedAt DESC, matchId ASC):
    totals = totalsByMatch[m.matchId]
    rank = 1 + count(t in totals where t > m.points)     // competition rank
    maxPts = max(totals)
    won = (m.points > 0 && m.points == maxPts) ? 1 : 0
    accumulate matchesPlayed, correctPredictions, scoredPredictions, wins, totalPoints, bestRank = min(bestRank, rank)
    if recentMatches.length < 5:
      push { matchId, mapId, finishedAt, playerCount: totals.length, rank, points, correct, scored }
  return { discordId, name, avatar, createdAt, stats, recentMatches }
```

### Wire shape: `GET /account/profile`
```json
{
  "discordId": "123456789012345678",
  "name": "Complex",
  "avatar": "a_0123456789abcdef0123456789abcdef",
  "createdAt": 1762000000000,
  "stats": {
    "matchesPlayed": 18,
    "correctPredictions": 42,
    "scoredPredictions": 68,
    "bestRank": 1,
    "wins": 6,
    "totalPoints": 186
  },
  "recentMatches": [
    { "matchId": "...", "mapId": "spain-provinces", "finishedAt": 1765800000000, "playerCount": 8, "rank": 1, "points": 12, "correct": 4, "scored": 5 }
  ]
}
```
(`avatar` is `string | null`; `bestRank` is omitted when `matchesPlayed === 0`.)

## Decisions (with discarded alternative)
- **PD1 Live avatar enrichment, never stored in `events` or `players`**: Storing `avatar` in `events.payload_json` or `players` would leak deleted users' avatars on replays and serve stale hashes after Discord updates (violating FR-846). Enriching at read/emit time from `accounts` keeps `accounts` the single source of truth; deletion removes exposure instantly. Discarded: denormalising `avatar` into `players`/`events`.
- **PD2 Additive schema v7 index `results_by_player (player_id, match_id)`**: Without it, profile reads would full-scan `results` across all matches (violating NFR-239). An index-only v7 upgrade is non-destructive and reversible. Discarded: scanning `results` or adding a separate denormalised profile cache table (which would also complicate FR-858 deletion).
- **PD3 Reusing `loadMapPreview` for recent-match thumbnails**: Avoids new server endpoints or duplicate map-rasterisation code; thumbnails already cache per `mapId` in memory and degrade cleanly if a map is unavailable. Discarded: pre-rendered static PNGs or server-side thumbnail generation.
- **PD4 Exact-key optional `avatar` in protocol**: `avatar` is omitted when absent so anonymous players and existing tests keep byte-identical JSON; present only when a valid `isAvatarRef` exists. Discarded: sending `"avatar": null` on every row.

## Test strategy (Vitest)
- **Protocol**: round-trip `encode`/`read` for `PlayerListItem`, `PlayerJoinedEvent`, `LeaderboardRow` (with and without `avatar`; malformed `avatar` refused) and `ProfileReply` (0 matches vs. populated; extra/missing fields refused).
- **Server store & core**: v6 -> v7 upgrade keeps rows; `EXPLAIN QUERY PLAN` verifies `results_by_player` index; statement-count proxy verifies 1 batched avatar read per page and <= 2 reads for profile; `profileOf` unit tests (ties, 0-point matches, wins, top-5 history order).
- **Server HTTP / security**: `GET /account/profile` signed-out -> 401, sign-in-off -> 404, signed-in -> own data only; anti-spoiler test proves running/halted/lobby matches never appear in profile; deletion test proves immediate 401 on profile and immediate omission of `avatar` on `/players`, `/leaderboard`, and SSE `player-joined` replay; log-capture test proves no Discord id, avatar hash, or token is logged (FR-864).
- **Web**: unit tests for `playerAvatarUrl`, `avatar.ts` (no-referrer, lazy, error fallback, no DOM churn on unchanged patch), `board-panel` (500+ rows virtualised with avatars), `profile-view.ts`, `profile-modal.ts` (loading/error+retry/empty/dialog/Escape); desktop + mobile visual screenshots in `.claude/review/049-avatars-profile/`.
