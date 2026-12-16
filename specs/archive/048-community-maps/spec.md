# Spec 048 — Accounts (Discord sign-in)
Status: implemented (merged in PR #122, `2b787e7`; NFR-237 production hand run passed 2026-12-15; archived in `specs/archive/048-community-maps`). Approved 2026-12-13 (user: "apruebo 048", OQ1 and OQ2 answered "ok" = the recommendations); amended the same day with FR-843 (clarification needed by FR-830 and the done criteria) and the FR-816 on/off rule of plan PD3, both confirmed by the user with the plan ("apruebo plan 048"; FR-843: "vale tio"; PD3: "ok")
Tier: Full SDD (touches `apps/server` identity, persistence and secrets; `packages/protocol` wire types; `apps/web`). First spec of the community-maps scope (`scope.md`); 049 (uploaded maps), 050 (in-browser importer) and 051 (community catalog) build on it.
Ids: FR-816..FR-843, NFR-231..NFR-237 (highest in use on main: FR-815, NFR-230).

User decisions (2026-12-13, answering `scope.md`): D1 Discord OAuth2 with the `identify` scope only; D2 a signed-in web player plays as `discord:<id>`; D3 any signed-in user may upload private maps, publishing needs an admin (049/051); D4 volume + SQLite storage and the proposed limits (049); D5 pre-moderation, admins listed by Discord id in the environment; D6 the importer runs in the browser (050); D7 the IP allowlist stays until 051 ships; D8 approved community maps are usable by anyone (051).

## Context and goal
Today nobody has an account. The server knows the operator and client credentials (the bot is the `discord` client and plays as `discord:<user id>`), and per-match host and player tokens; a web visitor joins a match with a name and gets an anonymous `player:` id. Community maps need an owner, quotas and admins, so the web needs a durable identity first.

Goal: a visitor can sign in with Discord from the web, stay signed in across visits, see who they are, sign out and delete their account. A signed-in player joins matches as `discord:<id>`, the same id the bot uses, so web and Discord play one history. Admins are recognised. Nothing else changes: signed-out play, the bot, the simulation and the map format stay as they are.

## Users
- **Visitor**: uses the web without an account (unchanged).
- **Signed-in user**: a visitor who signed in with Discord.
- **Admin**: a signed-in user whose Discord id the operator listed in the environment.
- **Operator**: configures the Discord application and the server environment.

## User stories
- US-1. As a visitor, I want to sign in with my Discord account so that I do not need another password.
- US-2. As a signed-in user, I want to stay signed in for weeks on this browser and to sign out when I want.
- US-3. As a signed-in user, I want my web predictions to count as the same player the Discord bot knows, so that my history is one.
- US-4. As a signed-in user, I want to delete my account and the data it holds.
- US-5. As an operator, I want sign-in to be off and harmless while its settings are missing, and its secrets to live only in the environment.

## Definitions
- **Account**: the server's record of one Discord user: Discord user id, display name, avatar reference, creation and last sign-in instants. Nothing else from Discord.
- **Session**: a secret, random, server-issued token (at least 256 bits) held by one browser in a cookie, stored on the server only as a digest, with an expiry.
- **Signed-in request**: a request carrying a cookie whose session is live (not expired, not revoked, its account existing).
- **Admin**: an account whose Discord id is in the operator's admin list.

## Functional requirements
### Configuration
- FR-816: THE SYSTEM SHALL turn sign-in on only when the operator sets the Discord application id, its secret, the public redirect address and the viewer origin; IF only some of the four are set, THEN the server SHALL refuse to start, naming the missing variables; WHILE all four are absent, sign-in SHALL be off, every account route SHALL answer a closed `sign-in-disabled` error, the server SHALL log once that it is off (variable names only), and every other behaviour SHALL stay as today.
- FR-817: THE SYSTEM SHALL read the admin list as Discord user ids from the environment; an invalid entry SHALL stop the start with the variable's name, as other invalid settings do.
- FR-818: THE public configuration read SHALL say whether sign-in is on, so that the web can hide the sign-in control when it is off.

### Sign-in
- FR-819: WHEN a visitor starts sign-in, THE SYSTEM SHALL send the browser to Discord's authorisation page asking for the `identify` scope only, with a single-use `state` value and a PKCE challenge bound to that browser, both expiring after 10 minutes.
- FR-820: WHEN Discord returns the browser with a code and a `state` that match a pending sign-in of that browser, THE SYSTEM SHALL exchange the code, read the user's id, display name and avatar reference, create or update the account, issue a new session, and return the browser to the page where sign-in started (an address of the viewer's own origin only).
- FR-821: IF the `state` is missing, unknown, expired, already used or bound to another browser, or Discord refuses or fails the exchange, THEN THE SYSTEM SHALL create no session, change no account, and return the browser to the viewer with a closed error code the web shows in Spanish.
- FR-822: WHEN a sign-in succeeds while the browser already holds a session, THE SYSTEM SHALL revoke the old session (no session fixation).
- FR-823: THE session cookie SHALL be HttpOnly, Secure (except on a plain-HTTP local development origin), SameSite=Lax, scoped to the server's path, and SHALL expire with its session.
- FR-824: A session SHALL last 30 days from issue (operator setting, 1–90 days) and SHALL NOT be extended by use.

### Who am I, sign-out, deletion
- FR-825: WHEN a signed-in request asks who it is, THE SYSTEM SHALL answer the account's Discord id, display name, avatar reference and whether it is an admin; WHEN the request is not signed in, it SHALL answer `signed-out` without error.
- FR-826: WHEN a signed-in user signs out, THE SYSTEM SHALL revoke that session and clear the cookie; other sessions of the account stay.
- FR-827: WHEN a signed-in user confirms account deletion, THE SYSTEM SHALL delete the account and revoke every one of its sessions in one storage transaction; match records already played as `discord:<id>` stay, exactly as the bot's do today. (049 and 051 extend deletion to the account's maps.)
- FR-828: WHEN the same Discord user signs in after deletion, THE SYSTEM SHALL create a new account.

### Playing as `discord:<id>` (D2)
- FR-829: WHEN a signed-in user joins a match from the web, THE SYSTEM SHALL make the player id `discord:<id>` of that account, with the account's display name as the default name, and issue a player token as a join does today.
- FR-830: IF `discord:<id>` is already a player of that match (joined from the web or playing through the bot), THEN THE SYSTEM SHALL NOT create a second player: it SHALL return the existing player with a new player token for this browser, and the previous web token of that player (if any) SHALL stop working.
- FR-831: WHEN a signed-out visitor joins, THE SYSTEM SHALL behave exactly as today (anonymous `player:` id).
- FR-843: WHEN a signed-in user joins from the web a match owned by the `discord` client namespace (a bot match, closed to joins by spec 018 FR-496), THE SYSTEM SHALL admit them as `discord:<id>` under FR-829 and FR-830; matches owned by any other namespace stay closed, and signed-out joins to any owned match stay refused with `joins-closed`.
- FR-832: A prediction sent with a player token SHALL count for that player whichever way it joined; the bot's predictions for `discord:<id>` SHALL keep working unchanged.

### Writes carried by the cookie
- FR-833: IF a request that changes state carries a session cookie and its `Origin` is not the viewer's configured origin, THEN THE SYSTEM SHALL refuse it with `forbidden-origin` and change nothing.
- FR-834: THE account routes SHALL have per-source rate limits (operator settings): sign-in starts, sign-in returns and deletions; a limited request SHALL get the existing `rate-limited` reply.

### Web
- FR-835: WHILE sign-in is on, THE web SHALL show a `Entrar con Discord` control on Landing and on Create Match; WHILE signed in, it SHALL show the avatar and display name with a menu holding `Cerrar sesión` and `Borrar cuenta`.
- FR-836: `Borrar cuenta` SHALL ask for confirmation with a Spanish text that says what is deleted and what stays.
- FR-837: WHILE signed in, THE Join screen SHALL fill the name with the display name and join as `discord:<id>` (FR-829); a signed-out visitor sees today's Join screen.
- FR-838: A failed sign-in (FR-821) SHALL show one Spanish message on the page it returned to and leave the visitor signed out.
- FR-839: Every new UI string SHALL live in the single UI strings module.

### Privacy and secrets
- FR-840: THE SYSTEM SHALL never log a session token, a Discord code, an access token, the application secret or a Discord user id; logs name closed events only.
- FR-841: THE SYSTEM SHALL keep no Discord access or refresh token after the exchange of FR-820.
- FR-842: THE public match reads SHALL NOT expose any account data beyond what they expose today for a `discord:` player (id and display name).

## Non-functional requirements
- NFR-231: The Discord application secret and any session key live only in environment variables (Coolify env in production); none is committed, logged or sent to the browser.
- NFR-232: Session lookup is one indexed read; digests are compared in constant time.
- NFR-233: Expired sessions and pending sign-ins are purged at least daily.
- NFR-234: No new runtime dependency (the platform's HTTP client and crypto suffice); any exception goes to the user first.
- NFR-235: The simulation, map format, `MatchState`, anti-spoiler rule and the bot's behaviour are unchanged; existing tests stay green.
- NFR-236: Tests cover each FR with the existing runner; the Discord endpoints are replaced by an in-process fake in tests (no network).
- NFR-237: The production sign-in works behind the IP allowlist (the browser, not Discord, reaches the server) and is verified by a hand run with a real Discord account.

## Edge cases
- Discord display name missing: use the username; names are capped and cleaned like join names.
- Two tabs sign in at once: each `state` is single-use; the second sign-in revokes the first tab's session (FR-822 per browser cookie).
- Account deleted while another browser holds a session: that session is no longer signed in (FR-827).
- An admin removed from the list: the next who-am-I answers not admin.
- A player token issued by FR-830 while the old web tab is open: the old tab's next prediction fails with today's invalid-token error and the web asks to rejoin.

## Out of scope
- Other sign-in methods, e-mail, passwords, linking several Discord accounts.
- Maps, uploads, publishing, moderation tools (049–051); admins have no action in this spec beyond being recognised.
- Changes to the bot, to `/ff` commands or to the IP allowlist.
- Profile pages, avatars hosted by us, friends.

## Done criteria
- Every FR and NFR has a passing test or, for NFR-237, a recorded hand run.
- `npm test` and `npm run typecheck` green; CI green.
- `docs/deployment.md` lists the new variables (names, meaning, defaults) and the Discord application setup (redirect address), with placeholders only.
- Hand run on production: sign in, who-am-I, join a match as `discord:<id>` and predict, the same user predicts through the bot in that match without a second player, sign out, delete the account.

## Open questions
- OQ1 ANSWERED (2026-12-13): deletion keeps played matches under `discord:<id>` (FR-827 as written).
- OQ2 ANSWERED (2026-12-13): sessions last 30 days, no sliding renewal (FR-824 as written).
