# Spec 048 â€” Progress

## 2026-12-13 â€” scope and draft spec
- `scope.md`: four specs in order (048 accounts, 049 uploaded maps, 050 in-browser importer, 051 community catalog), decisions D1â€“D8, security risks. User accepted every recommendation.
- `spec.md`: draft of 048 accounts (Discord OAuth2 `identify`, server sessions, `discord:<id>` web players, admins from env). FR-816..FR-842, NFR-231..NFR-237. Two open questions (OQ1 deletion keeps played matches, OQ2 30-day sessions).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: spec draft waiting for user approval; next step: on approval, write `plan.md` + `tasks.md` and stop for approval again.

## 2026-12-13 â€” spec approved, plan and tasks drafted
- User approved the spec ("apruebo 048"; OQ1, OQ2 = recommendations). Scope D4 gains a global storage cap for 049.
- Amendment FR-843 (signed-in web join to a `discord`-owned match), needed by FR-830 and the done criteria because spec 018 FR-496 closes owned matches to joins; plan PD3 reads FR-816 as "off only when all four OAuth variables are absent, a partial set stops the start". Both pending the user's confirmation.
- `plan.md` (3 milestones) and `tasks.md` + `tasks-M1..M3.md` (T1â€“T14).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: plan and tasks waiting for approval; next step: on approval, implement M1 (`medium-core`), stop for review.

## 2026-12-13 â€” plan approved
- User approved the plan: "apruebo plan 048"; FR-843 confirmed ("vale tio"), PD3 confirmed ("ok"). FR-816 reworded to the PD3 rule (partial OAuth settings stop the start; all absent = off).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: plan approved, M1 not started; next step: implement M1 (T1â€“T7 in `tasks-M1.md`) at tier `medium-core` in its own session on this branch (own `npm install`), tests first, stop at the end of M1 for a `strong` review.

## 2026-12-13 — M1 T1 settings (implementer, `medium-core`)
- `service/settings.ts`: `accounts` (`signIn` | undefined, `sessionDays`, `adminIds`) and `limits.signIn` / `limits.account`; 8 new variables (`MBRG_DISCORD_CLIENT_ID/SECRET/REDIRECT_URI`, `MBRG_VIEWER_ORIGIN`, `MBRG_SESSION_DAYS`, `MBRG_ADMIN_IDS`, `MBRG_LIMIT_SIGNIN`, `MBRG_LIMIT_ACCOUNT`; 38 in total). PD3: all four OAuth variables absent (or empty) = off; a partial set is refused naming the missing/invalid ones; values are never echoed.
- Decisions (inside the spec): the redirect address must end with `/auth/callback` (its prefix is the cookie path, `/` when none); HTTPS, or HTTP only on localhost/127.0.0.1/[::1]; the viewer origin follows the same scheme rule; defaults: 20 sign-in starts or returns and 5 deletions per source per minute (separate counts for start and return); an empty value of a spec-048 variable counts as absent.
- Tests: new `server-settings-accounts.test.ts`; updated the pins of the old variable list (`server-settings`, `service-settings`, `config-unchanged`, `http-lobby-flow`, `service-seam`) and the `Limits`/`ServerSettings` literals (harness, `http-limits`, `http-identity`).
- Untested: nothing for this task. Next: T2 pure auth core.

## 2026-12-13 — M1 T2 pure auth core (implementer, `medium-core`)
- `core/auth.ts` (pure; hash and bytes injected): token texts (32 bytes -> 43 base64url), PKCE S256 (RFC 7636 appendix B vector passes), authorisation address (`identify` only), return-to (printable-ASCII path, no `//`, no backslash, <= 512, else `/`), viewer redirect target with `signin=<code>`, cookie text (HttpOnly, SameSite=Lax, Secure unless a plain-HTTP origin, `Path`, `Max-Age`) and clearing, strict cookie read (a repeated or malformed cookie reads as none), session expiry arithmetic (live strictly before expiry; no extension), admin check, display-name cleanup (display name, else username, else `Jugador`; always a valid join name) and avatar reference.
- Tests: `core-auth.test.ts`; `core-purity.test.ts` still green (no clock/random/crypto in the core).
- Untested: nothing for this task. Next: T3 store schema v6.


## 2026-12-13 - M1 T3 store schema v6 (implementer, `medium-core`)
- `store/schema.ts`: `SCHEMA_VERSION` 6; tables `accounts`, `sessions` (digest key, FK to accounts with ON DELETE CASCADE, expiry), `pending_signins` (state digest key, browser digest, PKCE verifier, return path, expiry) and three expiry/account indexes. New files get v6 directly; v1-v5 files upgrade in one transaction; a file of a newer version is still refused.
- `store/sqlite.ts` + `store.ts` + `faults.ts`: `putAccount`, `getAccount`, `deleteAccount`, `insertSession`, `sessionByDigest` (one indexed read, expired = none, returns the digest it matched), `revokeSession`, `insertPending`, `takePending` (`DELETE ... RETURNING`: single use, expired = none), `purgeAuth`, `authOldestExpiryMs`. Writes need a transaction (`invalid-write`). `main.ts --check` expects version 6.
- Tests: new `store-accounts.test.ts`, `store-upgrade-v6.test.ts`; version pins updated in `store-open`, `store-upgrade-v3/v4/v5`, `service-v1-database`. Full suite: only unrelated load flakes (history/label timeouts) plus the T5 pins that were mid-edit.
- Untested: nothing for this task. Next: T4 Discord port and fake.

## 2026-12-13 - M1 T4 Discord port and fake (implementer, `medium-core`)
- `service/discord.ts`: port `DiscordOAuth {exchange(code, verifier), user(token)}`; real adapter over an injected `fetch` (default global), 5 s timeout (`AbortSignal.timeout`), no redirects followed, body capped at 64 KiB, HTTP 4xx = `refused`, 5xx or network = `unreachable`, timeout = `timeout`, bad JSON or fields = `malformed`. The result is `{ok, value}` or `{ok:false, kind}` with a closed kind; nothing of Discord's text is kept or returned. Only `identify` data is read (id, display name, username, avatar hash, validated); no refresh token is read.
- `test/helpers/fake-discord.ts`: scripted port (`give(code, outcome)`, `calls`) and a scripted `fetch` for the adapter tests.
- Tests: `service-discord.test.ts` (request shape, PKCE verifier sent, each failure kind, size cap, timeout, validation); purity/scan tests still green.
- Untested: the real Discord (no network in tests; first real run is the user's manual step with their app credentials in Coolify). Next: T5 session stage, cookies and Origin check.

## 2026-12-13 - M1 T5 cookies, redirects and the session stage (implementer, `medium-core`)
- Protocol/status: error kinds `sign-in-disabled` (404) and `forbidden-origin` (403), 30 kinds now (tests pinned in protocol and server).
- `service/accounts.ts` (new; not in the plan's file list): `createAccountService` owns the session read (`sessionOf`, constant-time re-compare of the digest), the sign-in flow (`start`, `callback`), `signOut`, `deleteAccount` and the hourly purge; `DISABLED_ACCOUNTS` stub when sign-in is off. The flows are wired to routes in T6.
- `http/cookies.ts` (pure): `carriesSession`, `singleOrigin`, `originAllowed`, `isWrite`. `http/router.ts`: `RouteContext.session/sessionFailed/cookies`, `Route.session/signIn`, reply kinds `redirect` and cookies on success. `http/respond.ts`: `Set-Cookie` per cookie, `sendRedirect` (302, no body, no-store, no-referrer). `http/server.ts`: `ServerOptions.accounts`; right after routing an account route is `sign-in-disabled` while off; the session is read only for `session: true` routes (one indexed read, none when off); FR-833 check between shape and authorization (cookie-carrying non-GET with a missing/foreign/`null`/repeated Origin = 403 `forbidden-origin`; off = skipped). A storage failure on the session read is "signed out" with `sessionFailed`.
- `http/log.ts`: closed events `sign-in-off`, `sign-in-ok`, `sign-in-failed{code, discord?}`, `account-deleted` (tests in T7).
- Tests: new `http-session.test.ts` (14); updated pins (`http-pipeline` option keys, `http-purity` list, route contexts in history/ranking tests). Full suite: only load flakes (http-history, label-readable pass alone).
- Decisions: a missing `Origin` on a cookie-carrying write is refused (fail closed); only the viewer origin is accepted, so a dev viewer on another origin with credentialed CORS is not supported in M1 (note for M3).
- Untested: routes (T6) and the full sign-in flow. Next: T6 routes and protocol (`PublicConfig.signIn`, `Me`).

## 2026-12-13 - M1 T6 account routes and protocol (implementer, `medium-core`)
- Routes (all `signIn: true`, so `sign-in-disabled` 404 while off): `GET /auth/start?return=` (302 to Discord, pending cookie), `GET /auth/callback` (always a 302 to the viewer; failure adds `?signin=state|denied|discord|unavailable`; a repeated/unknown query is not refused), `GET /me` (`{"signedIn":false}` or the account), `POST /auth/signout` (idempotent, always clears the cookie), `POST /account/delete` (`{"confirm":true}` exactly; `forbidden` when signed out). Rate-limit keys per source: `signin-start`, `signin-return` (`limits.signIn`), `account-delete` (`limits.account`).
- Flow rules in `service/accounts.ts`: state, PKCE verifier and browser binding are three separate 32-byte draws; the pending row is single-use (`DELETE ... RETURNING`), 10 min; the binding cookie digest is compared in constant time; old session revoked in the same transaction as the new one (FR-822); the Discord access token is a local that is never stored or logged (FR-841). Hourly purge armed by `main.ts` (`accounts.startPurge()`); `sign-in-off` is logged once at start when off.
- Protocol: `PublicConfig.signIn` (last key; golden `config-014.json` regenerated from hand-typed text, hashes recomputed), `Me` + `encodeMe`/`readMe`, `SIGN_IN_CODES`, `isDiscordId`, `isAvatarRef` (Discord hash: 32 hex, optional `a_`). `publicConfigOf` reads `settings.accounts` (so `accounts` moved from `ServerSettings` to `Settings`). Web and bot test fixtures gained `signIn: false`.
- Tests: new `http-accounts.test.ts` (30: off mode, start, state reuse/expiry/other browser, error/denied, Discord failures, storage failure, fixation, per-browser sessions, sign out, delete, FR-828, expiry, limits, purge), `me.test.ts`; updated pins: route table (26 routes), `/config` bytes, log event lists (`sign-in-off`), `lobby-secrecy` hash of `server-log-scan.test.ts` (only edit: the expected event list gained `sign-in-off`).
- Untested: the real Discord adapter against Discord; CORS for a viewer on another origin (deliberate, M3).
- Next: T7 closed logs and secrecy scan.

## 2026-12-13 - M1 T7 logs and secrecy (implementer, `medium-core`)
- `http/log.ts`: closed events `sign-in-off`, `sign-in-ok`, `sign-in-failed{code, discord?}`, `account-deleted` (stdout); no id, name, token, code or secret field exists. They were added in T5 with the flows; T7 adds the proof.
- Test `http-account-secrecy.test.ts`: a full sign-in, a Discord-refused one and a deletion over a file database; planted client secret, code, access token, state, verifier, cookies, Discord id and names: none in the line log, any reply, or (scanned between two runs of the server) the database; after the sign-in the only places holding the Discord id are `accounts` and `sessions`, after the deletion none; the log is exactly `sign-in-ok`, `sign-in-failed{discord, refused}`, `account-deleted`.
- Full suite: only load flakes (label-readable, tour-shade, load-smoke, http-history), each green alone.
- Untested: nothing of M1 beyond the real Discord HTTP calls (no network in tests).

## 2026-12-13 - M1 handover
- Branch `feat/048-community-maps-m1` (pushed). State: T1-T7 done and ticked; no PR opened; M2 not started. Next step: `strong` review of M1, then M2 (join as `discord:<id>`, FR-829..FR-832, FR-843).
- Deviations from the plan, for the reviewer: (1) no `sign-in-failed` error kind: a failed sign-in is a 302 to the viewer with `?signin=state|denied|discord|unavailable` (codes in protocol `SIGN_IN_CODES`); (2) added `service/accounts.ts` and `http/cookies.ts`, and `ServerOptions.accounts`; (3) `PublicConfig.signIn` is an exact-key wire change: deploy server before web/bot readers are updated, or the old readers refuse `/config`; (4) a missing `Origin` on a cookie-carrying write is refused (fail closed) and only the viewer origin is accepted (a dev viewer on another origin with credentialed CORS is not supported yet: M3); (5) the Discord port returns `{id, displayName, username, avatar}`; (6) `accounts` moved to base `Settings`; (7) `lobby-secrecy.test.ts` pin of `server-log-scan.test.ts` updated: the only change is `sign-in-off` in the expected event list; (8) a repeated `Cookie` name reads as no cookie.

## 2026-12-14 - M1 review follow-ups (implementer, `medium-core`)
- `strong` review of M1: approved with minor findings. `plan.md` now matches the code: no `sign-in-failed` error kind (302 with `?signin=<code>`), log event `sign-in-failed{code, discord?}`, and PD6 records decision (3) as accepted by the user ("ok"): deploy server, web and bot together and warn in the PR.
- User decision: no rollback procedure or volume backup now ("me la pela el restaurarla ahora mismo"). Note: schema v6 is not reversible without setting `user_version=5` by hand.
- For M3 (`docs/deployment.md`): (a) viewer and server must be same-site, otherwise `SameSite=Lax` drops the cookie; (b) changing the prefix of `MBRG_DISCORD_REDIRECT_URI` (the cookie `Path`) signs everyone out until the old cookie expires.
- Next: M2 (T8-T10).

## 2026-12-14 - M2 T8 protocol (implementer, `medium-core`)
- Most of T8 was done in M1 (T5/T6): `PublicConfig.signIn`, `Me`, error kinds `sign-in-disabled` and `forbidden-origin`, web/bot config fixtures. Left for T8: `discord:<snowflake>` as a player id of a token holder.
- `protocol/ids.ts`: `DISCORD_NAMESPACE`, `isDiscordPlayerId` (`discord:` + 17-20 digits), `isTokenPlayerId` (`player:` or `discord:`), `namespaceOf`, `localPartOf`. `isJoinedPlayerId` is unchanged (`player:` only), because the store uses it to refuse a client player id of that namespace. Join reply, players-list item and `player-joined` event now accept a token player id; the web's stored-token reader too.
- Tests: new `token-player-id.test.ts`; `play-token.test.ts` case. Untested: server use of the id (T9/T10).
- Next: T9 join with a session.

## 2026-12-14 - M2 T9 join with a session (implementer, `medium-core`)
- `POST /matches/:id/players` now reads the session (`session: true`). With a session: player id `discord:<id>`; the body's `name` may be left out (default = account name, `core/auth.ts joinBodyOf`, applied both in the shape stage and in the service); the name rules, cap and stage rules are the ones of any join. Signed out: unchanged (`player:` id, name required).
- Rejoin (FR-830): if the match already holds `players` row `discord:<id>`, no second player: new token (`store.setPlayerToken`, the old digest is gone), same name, no event, no count change, no cap check (`core/lobby.ts rejoinDecision`: finished/halted/expired still refuse). A bot player with predictions but no `players` row (client names only) gets a row on its first web join, same id.
- FR-843: `core/policy.ts joinPolicy(owner, signedIn)`: a session may join a match owned by `discord`; other owners and signed-out callers stay `joins-closed`; the join reply of an owned match carries `clientOnly: true`.
- Memo scope of a join with a session includes the account (`join:<source>:<id>`): another account with the same request id is another join; the same account replays the same reply (the token too).
- Store: `playerById`, `setPlayerToken` (+ fault wrapper); `insertPlayer` accepts token player ids. Test helper `helpers/account-flow.ts` (sign-in through the real routes).
- Tests: new `http-join-session.test.ts` (12). Full suite: 7311 passed, 0 failed.
- Untested: predictions with the web token (T10). Next: T10.

## 2026-12-14 - M2 T10 predictions in owned matches (implementer, `medium-core`)
- A match token of a web player predicts and reads its own predictions under its own namespace, not only `player:`: `submitterOf` (http/identity.ts) compares the local part of the token's player id; the service derives the player id and the namespace from the caller's id (`namespaceOf`/`localPartOf`) in `submit`, `ownPredictions` and `ownPredictionsPage`.
- Submit policy (FR-497) for a token holder: its own namespace is the "client namespace", so a `discord:<id>` token passes in a `discord`-owned match and writes the same row as the bot's credential for that id (one player, versions 1, 2, 3 across both); a token of another namespace (`player:`) or a `discord:` token in a match owned by another client is `forbidden`. Name field for a token holder is still refused (names come from the join).
- Tests: new `http-predict-session.test.ts` (7): open and owned match, change of mind, other local id forbidden, same player as the bot (reads both ways), leaderboard with the web player and a bot-only player, foreign namespace forbidden, public reads hold no username/avatar/plain Discord id (FR-842). Mutation proof: with the policy reverted to `other`, 2 of them fail. Full suite: 7317 passed; 1 load flake (`service-restart`) green alone.
- Untested: the web UI (M3). Done criteria of T10 met.

## 2026-12-14 - M2 handover
- Branch `feat/048-community-maps-m1` (M2 continues on it; pushed). State: T8-T10 done and ticked; no PR opened; M3 not started. Next step: `strong` review of M2, then M3 (web account UI, `docs/deployment.md`, state docs).
- Decisions for the reviewer: (1) `isJoinedPlayerId` stays `player:` only; new `isTokenPlayerId` for token holders, because the store uses the first to refuse client ids of that namespace; (2) a rejoin is allowed in any stage a join is, and ignores the cap; (3) a bot player (predictions, no `players` row) gets a row at its first web join: it then appears in the players list and a `player-joined` event is announced; (4) the join memo scope includes the account, so a replay returns the same token even if it was rotated in between by another tab (documented edge, same as any memoised join); (5) a web join reply to a `discord`-owned match carries `clientOnly: true`.

## 2026-12-14 - M2 review follow-ups (implementer, `medium-core`)
- Finding 1: a join whose session read failed in storage is now `503 unavailable` (shape stage of `POST /matches/:id/players`), with or without `name`; it no longer turns into a 400 or an anonymous join. Test added (red without the line).
- Finding 2: the test about a match owned by another client now says what it covers (the discord client credential, and a `discord:` token held there by hand: both `403 forbidden`); new HTTP test: the previous token of a rejoined player gets `403` on `POST /predictions`, the new one `200`.
- Finding 3 (out of scope, info): `rankingNames` (`store/sqlite.ts`) reads `client_names` only, so a web-only player in a bot match (a `players` row, no client name) shows without a name in the community ranking. Candidate for a follow-up spec (the ranking should fall back to `players.name`).
- Finding 3 resolved (branch `fix/ranking-names-accounts`): the community ranking now falls back to the live account display name (`store.accountNames`, one lookup per page, only for the page's Discord rows with no client name; client name still wins; nothing stored, so a deleted account leaves the player unnamed at once). No wire or schema change.
- Next: M3.

## 2026-12-14 - T11 account module, web side (implementer, `medium-core`)
- Changed: `ui/live-net.ts` (`PlayNet` gains `me`, `signOut`, `deleteAccount`, `joinAsAccount`; `call` takes the credentials mode, default `omit`; only these four send `include`; the sign-in join sends `{requestId}` with no name and no Authorization), new pure `core/account.ts` (`accountStateOf`, `avatarUrl`, `signInHref`, `signInFailure`, `withoutSignInParam`), string `accountSignInFailed`. The calls live in `live-net.ts` (not a new `account.ts`) because the scan allows `fetch(` only in `ui/load.ts` and `ui/live-net.ts`.
- Tests: `account-net.test.ts` (10: signed out/in, disabled, unavailable, unreadable, network, sign-out, delete body and credentials, signed-in join, anonymous join stays `omit`), `account-model.test.ts` (10). Red first. Full suite 7340 passed; typecheck clean.
- Note for the deployment docs (T14): the server never sends `Access-Control-Allow-Credentials` (spec 008 FR-286, pinned by tests). Credentialed calls therefore work only when viewer and server share ONE origin (production: `https://<host>` with the server under `/api`). A split-origin dev setup (5173 -> 8787) cannot use accounts without a proxy.
- Untested: the UI (T12, T13). Next: T12 header control, delete confirmation, failure message.

## 2026-12-14 - T12 header control, T13 join prefill (one commit), T14 docs (implementer, `medium-core`)
- T12: new `ui/account-control.ts` (`mountAccount`, `readAccount`) and `ui/account-style.ts`; Landing (floating, top right) and Create Match (inline in the top bar) mount it. It asks `/config` first and `/me` only when `signIn` is on; off draws nothing. Signed out: link `Entrar con Discord` to `<server>/auth/start?return=<page>`; signed in: avatar (Discord CDN, no referrer; initial when none) + display name, menu `Cerrar sesiÃ³n` / `Borrar cuenta`, Escape and outside click close it; delete opens an `alertdialog` that says what is deleted and what stays and only its confirm button calls `/account/delete`; a failed sign-in (`?signin=<code>`, any of the four) shows one Spanish message and the parameter leaves the address.
- T13: `PlayNet.joinAsAccount`; signed-in Join shows the display name read-only (card text `joinTextAccount`) and sends `{requestId}` only (no name, no Authorization, credentials included); signed-out Join is byte-identical to before (checked in the browser: `{name, requestId}`, name editable). `core/account.ts` gained `joinAccountOf`.
- Tests: `account-ui.test.ts` (wording, stylesheet invariants, wiring scans), `join-account.test.ts`; strings/language scans pass (ids as constants, no `title =` false positive). Full suite and typecheck: see the commit; no red.
- Screenshots (desktop 1440x900 and phone 390 wide, Vite + a throwaway mock server outside the repo) in `.claude/review/048/` (gitignored): landing out/in+menu, delete dialog, create with failure message, join anonymous/account; before/after sliders posted in the thread (landing, join).
- T14: `docs/deployment.md` new section "Accounts: sign-in with Discord" (variables, on/off rule, Discord application and redirect `https://<host>/api/auth/callback`, notes (a) same site / one origin, (b) redirect prefix = cookie path, (c) schema v6 rollback `user_version=5`) and the Coolify env list; `MEMORY.md`, `docs/board.md` (new row), `docs/lessons/web.md`; spec `Status: implemented` with the NFR-237 hand run marked pending. The spec is NOT moved to `specs/archive/` yet (archive at merge, after the hand run).
- The avatar is the one resource request of the page that is not the server (the Discord CDN address of the visitor's own id and avatar hash; no seed, round or match in it); it is set with `setAttribute('src', ...)` like the landing links (the anti-spoiler scan rejects `.src =`).
- Found, not changed: the server never sends `Access-Control-Allow-Credentials` (spec 008 FR-286, pinned by tests), so the credentialed calls work only on one origin (production layout: `/api` under the viewer's domain). A split-origin dev setup shows the control but cannot sign in. Documented in `docs/deployment.md`; if the user wants split origins, that is a CORS change for a new spec.
- Untested: everything that needs real Discord (authorise page, token exchange, avatar CDN, `Secure` cookie on https, the IP allowlist in front of `/api/auth/callback`).
- **NFR-237 hand run (the user's, pending).** What to create/enter, no secret in chat: (1) Discord Developer Portal -> New Application; OAuth2 -> Redirects: add `https://factionfall.bycomplex.dev/api/auth/callback`; copy the Client ID; reset and copy the Client Secret. (2) Coolify -> `factionfall-server` -> Environment: `MBRG_DISCORD_CLIENT_ID`, `MBRG_DISCORD_CLIENT_SECRET`, `MBRG_DISCORD_REDIRECT_URI=https://factionfall.bycomplex.dev/api/auth/callback`, `MBRG_VIEWER_ORIGIN=https://factionfall.bycomplex.dev`, optional `MBRG_ADMIN_IDS=<your Discord user id>`; redeploy server and web together (the `signIn` key joins `GET /config`). (3) Check `curl -s https://factionfall.bycomplex.dev/api/config` ends with `"signIn":true`; sign in from a listed IP, join a match as yourself, sign out, delete the account. Record the result here.

## 2026-12-14 - M3 handover
- Branch `feat/048-community-maps-m1` (M1, M2 and M3 on it; pushed). State: T11-T13 done and ticked, T14 docs done but its box stays open until the hand run is recorded; no PR opened. Next step: `strong` review of M3, then the user's production hand run (entry above), then the PR to `main` (PR body must warn: `GET /config` gains the `signIn` key, deploy server and viewer together), then archive the spec to `specs/archive/048-community-maps`.

## 2026-12-15 - M3 review follow-ups (implementer, `medium-core`)
- Blocking (FR-843): a bot-created match arrives `clientOnly`, and the door sent every visitor to `lobby-wait` / `spectate`, so a signed-in user could never join or predict from the web there. `entryScreen(stage, hasPlayer, clientOnly, signedIn)` (`core/play-entry.ts`): a signed-in visitor in a client-only match in a lobby or running gets the join screen, or resumes as the stored player; over or expired and everybody signed out keep the spec 020 behaviour. `ui/play-main.ts` asks `readAccount(net)` once, only where it can matter (lobby or running, and either client-only or no stored player), and reuses the answer for the join prefill. Tests (red first): 5 new `play-entry` cases (signed in lobby/running with and without a stored player, over/expired, signed out unchanged for every combination, no flag unchanged) and the wiring scan.
- Minor: the menu's outside-click, Escape and chip handlers now call `closeMenu()`, which removes the `document` listeners (they called `setOpen(false)` and left them registered); scan: `setOpen(false)` appears once (inside `closeMenu`).
- Screenshots in `.claude/review/048/`: `bot-join-account-{desktop,mobile}.png` (signed-in Join on a bot match, from a throwaway mock) and `bot-join-anonymous-desktop.png` (signed out: the waiting room of spec 020, unchanged; its "sin conexion" line is the mock having no event stream).
- Untested: the real bot match (needs the deployed server and bot).
- Next: PR to `main` (do not merge); the user's production hand run (NFR-237) before archiving the spec.


## 2026-12-15 - NFR-237 production hand run & archive
- Merged to `main` in PR #122 (`2b787e7`). Discord OAuth2 env vars configured in Coolify (no secrets in repo).
- Real production test passed (2026-12-15): signed in with Discord (avatar + display name shown, menu with "Cerrar sesión" / "Borrar cuenta"), joined a bot match from the web as the `discord:<id>` user, appeared in the ranking, and submitted a prediction.
- Spec marked `Status: implemented`, T14 ticked, moved to `specs/archive/048-community-maps/`.
