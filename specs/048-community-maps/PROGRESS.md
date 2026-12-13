# Spec 048 — Progress

## 2026-12-13 — scope and draft spec
- `scope.md`: four specs in order (048 accounts, 049 uploaded maps, 050 in-browser importer, 051 community catalog), decisions D1–D8, security risks. User accepted every recommendation.
- `spec.md`: draft of 048 accounts (Discord OAuth2 `identify`, server sessions, `discord:<id>` web players, admins from env). FR-816..FR-842, NFR-231..NFR-237. Two open questions (OQ1 deletion keeps played matches, OQ2 30-day sessions).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: spec draft waiting for user approval; next step: on approval, write `plan.md` + `tasks.md` and stop for approval again.

## 2026-12-13 — spec approved, plan and tasks drafted
- User approved the spec ("apruebo 048"; OQ1, OQ2 = recommendations). Scope D4 gains a global storage cap for 049.
- Amendment FR-843 (signed-in web join to a `discord`-owned match), needed by FR-830 and the done criteria because spec 018 FR-496 closes owned matches to joins; plan PD3 reads FR-816 as "off only when all four OAuth variables are absent, a partial set stops the start". Both pending the user's confirmation.
- `plan.md` (3 milestones) and `tasks.md` + `tasks-M1..M3.md` (T1–T14).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: plan and tasks waiting for approval; next step: on approval, implement M1 (`medium-core`), stop for review.

## 2026-12-13 — plan approved
- User approved the plan: "apruebo plan 048"; FR-843 confirmed ("vale tio"), PD3 confirmed ("ok"). FR-816 reworded to the PD3 rule (partial OAuth settings stop the start; all absent = off).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: plan approved, M1 not started; next step: implement M1 (T1–T7 in `tasks-M1.md`) at tier `medium-core` in its own session on this branch (own `npm install`), tests first, stop at the end of M1 for a `strong` review.

## 2026-12-13 � M1 T1 settings (implementer, `medium-core`)
- `service/settings.ts`: `accounts` (`signIn` | undefined, `sessionDays`, `adminIds`) and `limits.signIn` / `limits.account`; 8 new variables (`MBRG_DISCORD_CLIENT_ID/SECRET/REDIRECT_URI`, `MBRG_VIEWER_ORIGIN`, `MBRG_SESSION_DAYS`, `MBRG_ADMIN_IDS`, `MBRG_LIMIT_SIGNIN`, `MBRG_LIMIT_ACCOUNT`; 38 in total). PD3: all four OAuth variables absent (or empty) = off; a partial set is refused naming the missing/invalid ones; values are never echoed.
- Decisions (inside the spec): the redirect address must end with `/auth/callback` (its prefix is the cookie path, `/` when none); HTTPS, or HTTP only on localhost/127.0.0.1/[::1]; the viewer origin follows the same scheme rule; defaults: 20 sign-in starts or returns and 5 deletions per source per minute (separate counts for start and return); an empty value of a spec-048 variable counts as absent.
- Tests: new `server-settings-accounts.test.ts`; updated the pins of the old variable list (`server-settings`, `service-settings`, `config-unchanged`, `http-lobby-flow`, `service-seam`) and the `Limits`/`ServerSettings` literals (harness, `http-limits`, `http-identity`).
- Untested: nothing for this task. Next: T2 pure auth core.

## 2026-12-13 � M1 T2 pure auth core (implementer, `medium-core`)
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
