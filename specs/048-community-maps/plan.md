# Plan 048 — Accounts (Discord sign-in)
Status: approved 2026-12-13 (user: "apruebo plan 048", FR-843 and PD3 confirmed). Covers FR-816..FR-843, NFR-231..NFR-237. Three milestones: M1 server accounts, M2 playing as `discord:<id>`, M3 web + docs.

## Files and responsibilities
- `apps/server/src/service/settings.ts` — new settings (FR-816, FR-817, FR-824, FR-834): `MBRG_DISCORD_CLIENT_ID`, `MBRG_DISCORD_CLIENT_SECRET`, `MBRG_DISCORD_REDIRECT_URI` (absolute https, or http on localhost; its path prefix gives the cookie path, e.g. `/api`), `MBRG_VIEWER_ORIGIN` (exact origin; return-to and FR-833 check), `MBRG_SESSION_DAYS` (1–90, default 30), `MBRG_ADMIN_IDS` (comma list of Discord snowflakes `[0-9]{17,20}`), `MBRG_LIMIT_SIGNIN` / `MBRG_LIMIT_ACCOUNT` (per minute). On/off rule: PD3.
- `apps/server/src/core/auth.ts` (new, pure) — PKCE verifier/challenge from given bytes, `state` and session token texts, return-to validation (same-origin path only), cookie header building/parsing, session expiry arithmetic, admin check, display-name cleanup (reuses the join-name rules). Clock and random bytes are parameters.
- `apps/server/src/service/discord.ts` (new) — the `DiscordOAuth` port: `exchange(code, verifier) -> accessToken`, `user(accessToken) -> {id, name, avatar}` over the platform `fetch` (NFR-234), 5 s timeout, closed failure kinds. Tests inject a fake (NFR-236); the access token is dropped after `user()` (FR-841).
- `apps/server/src/store/schema.ts`, `sqlite.ts`, `store.ts` — schema v6 additions only (existing rows untouched, as v2–v5 did): `accounts(discord_id PK, name, avatar, created_ms, last_ms)`, `sessions(token_digest PK, discord_id FK ON DELETE CASCADE, expires_ms)`, `pending_signins(state_digest PK, browser_digest, verifier, return_to, expires_ms)`. Methods: upsert/delete account (cascade, FR-827), insert/get/revoke session, single-use take of a pending, purge on the existing tick (NFR-233).
- `apps/server/src/http/cookies.ts` (new) + `respond.ts` — read `Cookie` (`mbrg_session`, `mbrg_pending`), write `Set-Cookie` (FR-823) and `302 Location` replies.
- `apps/server/src/http/server.ts` + `router.ts` — a route may declare `session: true`; stage 1 resolves the session cookie to `{discordId, name, admin}` or none (one indexed read, constant-time digest compare, NFR-232). Stage 5 gains the FR-833 check: a non-GET request carrying `mbrg_session` whose `Origin` differs from `MBRG_VIEWER_ORIGIN` -> 403 `forbidden-origin`. New routes:
  - `GET /auth/start?return=<path>` -> 302 to Discord (`identify`, state, S256 challenge), sets `mbrg_pending` (10 min). FR-819.
  - `GET /auth/callback?code&state` -> 302 to `<viewer><return>` with a new `mbrg_session` (old one revoked, FR-822), or to `<viewer><return>?signin=<code>` on failure (FR-821). FR-820, FR-821.
  - `GET /me` -> `{signedIn:false}` or `{signedIn:true, discordId, name, avatar, admin}`. FR-825.
  - `POST /auth/signout` (FR-826), `POST /account/delete` with body `{confirm:true}` (FR-827).
  All answer `sign-in-disabled` while off (FR-816).
- `apps/server/src/http/limits.ts` — two new buckets keyed by source (FR-834).
- `apps/server/src/http/log.ts` — closed events `sign-in-off`, `sign-in-ok`, `sign-in-failed{code, discord?}` (`code` one of `state|denied|discord|unavailable`; `discord`, when the code is `discord`, one of `refused|timeout|unreachable|malformed`), `account-deleted`; no ids, tokens or codes (FR-840).
- `packages/protocol` — `PublicConfig.signIn: boolean` (FR-818; web and bot exact-key readers updated in the same PR); `Me` reply type and reader; `JoinReply.playerId` accepts `discord:<snowflake>` as well as `player:` (FR-829); error kinds `sign-in-disabled` (404) and `forbidden-origin` (403); there is no `sign-in-failed` error kind: a failed sign-in is a 302 to the viewer with `?signin=state|denied|discord|unavailable` (protocol `SIGN_IN_CODES`, FR-821, FR-838).
- `apps/server/src/service/matches.ts` + `core/policy.ts` + `core/lobby.ts` — join with a session (M2): FR-829..FR-832, FR-843.
- `apps/web/src/ui/*` — `account.ts` (new: `/me`, sign-in/out, delete, avatar chip), Landing and Create Match header control, Join prefill, failure message from `?signin=`; strings in the existing UI strings module (FR-835..FR-839). Only account calls and a signed-in join send `credentials: 'include'`.
- `docs/deployment.md` — variables, Discord app setup (redirect `https://<host>/api/auth/callback`), placeholders only (done criteria).

## Join with a session (M2)
```
join(matchId, body, session?):
  if !session: today's path (FR-831)
  owner = clientNamespace(matchId)
  if owner && owner != 'discord': joins-closed            # FR-843
  pid = 'discord:' + session.discordId
  existing = players row (matchId, pid)
  token = fresh 256-bit; digest = H(token)
  if existing: update token_digest = digest             # FR-830: old web token stops
  else: insert player(pid, name = body.name ?? session.name, digest)   # name-taken as today
  return { playerId: pid, name, playerToken: token, match }
```
`submitPolicy` for an owned match: a player token whose player id is in the owner's namespace is allowed (today only the client credential is), so web predictions in a bot match count for `discord:<id>` exactly like the bot's (FR-832). Lobby start/expiry, scoring, the leaderboard and name lookup (`players` first, then `client_names`) are unchanged.

## Decisions (with discarded alternative)
- PD1 Server-side sessions with digests, not signed JWT cookies: revocation and deletion are immediate (FR-826, FR-827); no signing key to manage. Discarded: stateless signed cookie.
- PD2 PKCE verifier stored server-side keyed by `state`, bound to the browser by the `mbrg_pending` cookie digest: a stolen callback URL cannot be replayed in another browser (FR-821). Discarded: verifier in a cookie.
- PD3 Partial OAuth settings stop the start (only "all absent" means off): a typo must not look like "off" in production. FR-816 amended to match.
- PD4 The Discord port is injected; no HTTP mocking library (constitution 4).
- PD6 (accepted 2026-12-14, user: "ok") `PublicConfig.signIn` is an exact-key wire change: server, web and bot are deployed together, and the PR says so (a new server answers `/config` with a key the old readers refuse). Discarded: an optional key read leniently.
- PD5 Session `SameSite=Lax` + the Origin check, no CSRF token: same-origin deployment, and the only cross-site navigation that carries the cookie is the top-level GET callback.

## Test strategy (Vitest, existing runner)
- `core/auth`: PKCE (RFC 7636 appendix B), return-to (absolute URLs, `//host`, backslashes refused), cookies, expiry.
- Store tests: v5 -> v6 upgrade keeps rows; cascade delete; purge.
- Pipeline tests with the fake port: every FR-819..FR-827, FR-833, FR-834 path; captured logs free of ids/tokens (FR-840).
- Join tests: FR-829..FR-832, FR-843 on open, discord-owned and other-owned matches; old token refused after rejoin.
- Web: unit tests of `account.ts` with a fake `fetch`; screenshots desktop + mobile of the signed-out and signed-in header and Join prefill.
- Hand run on production (NFR-237) by the user with a real Discord account.
