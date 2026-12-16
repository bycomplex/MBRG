# Spec 049 — Discord Avatars and Player Profile

Status: draft
Tier: Full SDD (amends spec 048 FR-842 public match read exposure, adds authenticated server-side profile statistics, and updates protocol and web viewer)
Ids: FR-844..FR-864, NFR-238..NFR-244 (highest in use on main: FR-843, NFR-237)

## Context and goal

Spec 048 introduced Discord sign-in (`discord:<id>` accounts) and showed the signed-in user's Discord avatar only in the Landing and Create Match account control. Everywhere else in a match—the in-match top bar badge, the lobby player list, and the ranking panel—players are still shown only with a plain text initial, and signed-in users have no way to see their accumulated statistics or recent match history across web and Discord play.

Goal:
1. Show each signed-in `discord:<id>` player's Discord avatar (falling back to the current initial badge whenever no avatar is available or fails to load) in the in-match top bar badge, the lobby player list, and the in-match ranking panel, while leaving anonymous (`player:`) visitors completely unchanged.
2. Provide a personal profile view—a centred modal dialog on desktop and a bottom sheet on mobile, opened from `Mi perfil`—displaying the signed-in user's aggregated statistics (matches played, hits/accuracy, best ranking position, wins, and total points) and their recent finished matches with each match's map thumbnail.

Approved visual direction (2026-12-16): Discord avatars with initial fallback in top bar badge, lobby player list, and ranking panel; Profile Variant A (modal on desktop, bottom sheet on mobile) opened from `Mi perfil`, with a map thumbnail on each recent-match row.

## Users

- **Signed-in user**: a visitor authenticated with Discord (`discord:<id>`) who sees their avatar in matches and can open their own profile.
- **Anonymous visitor**: a signed-out visitor playing as an anonymous `player:` id; sees other `discord:<id>` players' avatars in the lobby and ranking, keeps an initial badge for themselves, and has no profile.
- **Discord bot player**: a `discord:<id>` player who plays via Discord; if they have an active web account with an avatar, their avatar appears in web views of shared matches, and their finished bot matches count in their unified profile statistics once they sign in on the web.

## User stories

- US-1. As a signed-in player, I want my Discord avatar to appear in the match top bar, the lobby player list, and the ranking panel so that I and other players can recognise me at a glance.
- US-2. As a signed-in player, I want to open `Mi perfil` from the account menu without leaving my current screen so that I can inspect my matches played, accuracy, best rank, points, and recent matches across web and Discord.
- US-3. As a signed-in player, I want my recent matches in the profile to show each map's thumbnail so that I can visually recognise the maps I played.
- US-4. As a signed-in player, I want my profile and cross-match history to remain private to me, and I want deleting my account to immediately stop exposing my avatar and remove profile access.
- US-5. As an anonymous visitor, I want joining and playing matches to remain unchanged with my initial badge and no sign-in requirement.

## Definitions

- **Avatar reference**: the Discord avatar hash stored on an active account (an optional `a_` prefix followed by 32 lowercase hexadecimal characters), or null when the Discord user has no custom avatar. It is never a full URL.
- **Counted match**: a match whose stage is `finished` in which the player (`discord:<id>`) has at least one scored prediction result (matching the counted-match rule of community history and ranking). Matches in `lobby`, `expired`, `phase-1`, `phase-2`, `locked`, or `halted` stages are never counted.
- **Final competition rank**: the player's rank in a counted match's final leaderboard (equal total points share the same rank, with the next rank skipped accordingly).
- **Match win**: a counted match in which the player's total points are strictly greater than 0 and equal to the match's maximum total points (ties at the top all count as wins).
- **Profile data**: the signed-in user's account identity (display name, avatar reference, account creation instant), aggregate statistics over their counted matches, and their recent counted matches list.

## Functional requirements

### Public exposure of avatar references (amending spec 048 FR-842)

- FR-844: THE SYSTEM SHALL include the account's current Discord avatar reference in public match player lists, player-joined stream events, and match leaderboard rows for any `discord:<id>` player who has an active account with a non-null avatar reference; this amends spec 048 FR-842 strictly for the avatar reference and SHALL NOT expose any other account field (such as admin status, account timestamps, or profile statistics) on public match reads.
- FR-845: FOR any anonymous (`player:`) player, any `discord:<id>` player without an active account, or any account whose avatar reference is null, THE SYSTEM SHALL omit the avatar reference from public match reads and events, leaving their wire representation unchanged.
- FR-846: WHEN a user updates their avatar on Discord and signs in again, THE SYSTEM SHALL serve the updated avatar reference on subsequent public match reads; WHEN an account is deleted, THE SYSTEM SHALL immediately stop returning any avatar reference for that `discord:<id>` on subsequent public match reads (the avatar reference SHALL NOT be duplicated into historical match records).

### Avatar rendering, validation, and fallback

- FR-847: WHILE displaying a player in the in-match top bar badge, the lobby player list, or the in-match ranking panel (including the pinned own row), THE web SHALL render the player's Discord avatar image when a valid Discord user id and valid avatar reference are present, and SHALL render the player's initial badge otherwise.
- FR-848: THE web SHALL load avatar images exclusively from `https://cdn.discordapp.com/avatars/<discordId>/<avatarHash>.png` with a bounded size parameter (`size=64` for badges, lobby rows, and ranking rows; `size=128` for the profile header), only after validating both the Discord user id (17–20 decimal digits) and the avatar reference (`a_` optional followed by 32 lowercase hexadecimal characters); every avatar image request SHALL send no referrer (`no-referrer`).
- FR-849: IF an avatar image fails to load from Discord's CDN, THEN THE web SHALL replace it with the player's initial badge without showing a broken image icon.
- FR-850: Avatar images in the lobby player list and in-match ranking panel SHALL use lazy loading, asynchronous decoding, and explicit intrinsic dimensions matching their display size so scrolling or refreshing large player lists causes no layout shift and does not re-request unchanged images.
- FR-851: Anonymous (`player:`) players SHALL continue to display their initial badge in all views and SHALL NOT gain any account or profile control.

### Profile statistics, secrecy, and privacy

- FR-852: WHEN a signed-in user requests their profile, THE SYSTEM SHALL return their own profile data (identity, aggregate statistics, and recent counted matches); WHILE sign-in is off, THE SYSTEM SHALL answer `sign-in-disabled`; WHEN the request is not signed in, THE SYSTEM SHALL refuse it with an unauthorised error and return no profile data.
- FR-853: Profile access SHALL be restricted strictly to the authenticated user's own account; THE SYSTEM SHALL NOT expose any route or parameter that reads another player's profile or cross-match history.
- FR-854: THE SYSTEM SHALL compute profile statistics and recent matches exclusively from counted (finished) matches and their final scored results; no running, halted, lobby, or expired match, and no pending round, unapplied round, unscored prediction, or match secret SHALL ever be read or reflected in the profile.
- FR-855: THE profile aggregate statistics SHALL contain:
  - `matchesPlayed`: total number of counted matches.
  - `correctPredictions`: total number of scored predictions marked correct across counted matches.
  - `scoredPredictions`: total number of scored predictions across counted matches.
  - `bestRank`: the lowest (best) final competition rank achieved across counted matches, omitted when `matchesPlayed` is 0.
  - `wins`: total number of counted matches won by the player.
  - `totalPoints`: sum of points earned across counted matches.
- FR-856: THE profile recent matches list SHALL contain at most the 5 most recent counted matches ordered by finish instant descending, then match id ascending; each entry SHALL carry `matchId`, `mapId`, `finishedAt`, `playerCount` (count of all scored players in that match's final leaderboard), `rank` (the player's final competition rank), `points`, `correct`, and `scored`.
- FR-857: WHEN a signed-in user has zero counted matches, THE SYSTEM SHALL return zero for all numeric aggregate counts, omit `bestRank`, and return an empty recent matches list.
- FR-858: WHEN a signed-in user deletes their account (spec 048 FR-827), THE SYSTEM SHALL remove the account record and revoke all of its sessions in one transaction so that profile reads immediately fail as signed out and public match reads immediately omit the avatar reference; no separate stored profile table or cached profile record SHALL remain after deletion. (Historical match results under `discord:<id>` remain untouched per spec 048 FR-827.)

### Profile UI (Variant A)

- FR-859: WHILE signed in, THE account menu SHALL include a `Mi perfil` item above `Cerrar sesión` and `Borrar cuenta`; activating `Mi perfil` SHALL open the profile panel over the current view without navigating away from or interrupting the active screen or live match stream.
- FR-860: ON desktop viewports, THE profile panel SHALL render as a centred modal dialog over a dimmed backdrop; ON mobile viewports, it SHALL render as a bottom sheet; it SHALL close via its close button, pressing `Escape`, or clicking the backdrop, and SHALL restore focus to the control that opened it.
- FR-861: THE profile panel SHALL display:
  - Header: Discord avatar (or initial fallback), display name, and account member-since date.
  - Summary metric cards: matches played (`Partidas`), hits and accuracy percentage (`Aciertos`, showing `—` when `scoredPredictions` is 0, plus `correctPredictions / scoredPredictions`), best ranking position (`Mejor puesto`, showing `—` when absent, plus wins count), and total points (`Puntos` plus average points per match, or `—` when `matchesPlayed` is 0).
  - Recent matches list (up to 5 rows): each row SHALL display the map's thumbnail (reusing the viewer's cached map preview or a subtle placeholder while loading or if the map is unavailable), the map's Spanish display name, finish date/time and player count, the player's final rank badge, hits (`correct / scored`), and points.
- FR-862: WHILE profile data is loading, THE profile panel SHALL display a Spanish loading indicator; IF the profile request fails, THEN it SHALL display a Spanish error message with a retry button; WHEN the user has zero counted matches, it SHALL display a Spanish empty state in place of the recent matches list.
- FR-863: Every new UI string SHALL live in the single UI strings module in Spanish.
- FR-864: THE SYSTEM SHALL never log Discord user ids, avatar references, session tokens, or profile payloads; any server log entry SHALL record closed event names only.

## Non-functional requirements

- NFR-238: The simulation, map format, `MatchState`, future-round secrecy, and Discord bot behaviour are unchanged; existing tests stay green. Profile reads touch only finished matches' final scored results and never read pending rounds, unapplied records, unscored predictions, or match secrets.
- NFR-239: Resolving avatar references for a page of match players or leaderboard rows SHALL require at most one batched lookup or join per page (never one query per row). Computing a user's profile SHALL use indexed reads with a bounded statement count independent of unrelated matches.
- NFR-240: Rendering a ranking panel with 500 or more players SHALL preserve DOM virtualisation, load avatar images lazily for visible rows only, and avoid re-creating unchanged image elements on per-second HUD refreshes.
- NFR-241: No new runtime dependency is added to any workspace package.
- NFR-242: Automated tests cover every FR and NFR using the existing test runner, including anti-spoiler tests (in-progress matches excluded from profile), privacy tests (unauthenticated requests refused; no cross-user profile read), deletion tests (immediate removal of avatar exposure and profile access), and batched query/statement-count checks.
- NFR-243: Visual verification captures and reviews desktop and mobile screenshots of the top bar badge, lobby player list, ranking panel (mixing Discord avatars and initial fallbacks), and the Variant A profile modal / bottom sheet (including map thumbnails on recent-match rows).
- NFR-244: The profile modal / bottom sheet uses accessible dialog semantics (`role="dialog"`, `aria-modal="true"`, labelled heading), supports keyboard `Escape` dismissal, and marks decorative avatar images with empty alternative text (`alt=""`) alongside the visible player name.

## Edge cases

- **Discord user without custom avatar (`avatar: null`)**: server omits `avatar`; web shows the initial badge everywhere, including the profile header.
- **Discord bot player who never signed in on the web**: no account row exists; server omits `avatar` on public match reads; web shows the initial badge.
- **Stale or unreachable Discord CDN avatar**: user changed or removed their avatar on Discord after last sign-in; image error handler replaces the broken `<img>` with the initial badge.
- **Account deleted while another player is viewing a match**: the next player list or leaderboard read omits the avatar reference; any live `player-joined` event after deletion omits it; the deleted user's profile read immediately fails as signed out.
- **Account deleted and later re-created with the same Discord id (spec 048 FR-828)**: the new account gets a new creation date; historical finished matches under `discord:<id>` (kept per spec 048 FR-827) are reflected again in the unified history.
- **User currently playing in a running match opens `Mi perfil`**: the running match is not counted in stats or recent matches until it finishes, so no pending round or mid-match rank leaks; the live match stream continues uninterrupted behind the modal.
- **Recent match played on a map no longer in the active catalog**: the row still renders with the map id (or fallback label) and a neutral thumbnail placeholder without failing the modal.
- **Zero-point match**: a finished match where the player had scored predictions but earned 0 points still counts in `matchesPlayed`, `scoredPredictions`, `bestRank`, and `recentMatches`, and never counts as a win.
- **Very long player names alongside avatars**: text truncation (`ellipsis`) preserves avatar dimensions and alignment on both desktop and 390 px mobile viewports.

## Out of scope

- Viewing other players' profiles or public profile URLs (deferred; see OQ1).
- Editing display name, bio, or uploading custom avatars hosted by FactionFall.
- Full paginated match history browser or match replay launcher from the profile modal (replays are a separate spec).
- Changes to the Discord bot, `/ff` commands, or Discord embeds.
- Friends lists, badges/achievements, or profile sharing links.
- Faction flags or map iconography (covered by spec 050).

## Done criteria

- Every FR (FR-844..FR-864) and NFR (NFR-238..NFR-244) has passing automated tests.
- `npm test` and `npm run typecheck` pass cleanly; CI is green.
- Desktop and mobile screenshots of avatars (top bar badge, lobby, ranking) and Profile Variant A (modal + bottom sheet with map thumbnails) are captured and reviewed.
- Spec status updated to `implemented`, `MEMORY.md` and `docs/board.md` updated in the feature PR, and spec archived to `specs/archive/`.

## Open questions

- [NEEDS CLARIFICATION] **OQ1 — Profile visibility**: Should profiles be strictly **self-only** (a signed-in user can only view their own profile via `Mi perfil`), or should players also be able to view another `discord:` player's profile from the lobby/ranking?
  - *Recommendation*: **Self-only** in 049. Keeps cross-match activity private without needing opt-in controls, matches the approved `Mi perfil` flow, and limits public exposure strictly to the avatar hash.
- [NEEDS CLARIFICATION] **OQ2 — Opening `Mi perfil` during an active match or lobby**: Should clicking the signed-in player's top bar badge during a live match (and lobby) also provide access to `Mi perfil` (without leaving the match), in addition to the account menu on Landing and Create Match?
  - *Recommendation*: **Yes** — allow opening `Mi perfil` from the in-match top bar badge / account menu as well, keeping the live stream running behind the modal.
- [NEEDS CLARIFICATION] **OQ3 — Counted matches definition**: Should `Partidas` count **only finished matches with at least one scored prediction** (matching Discord ranking/history in specs 024–025), or also show a secondary count of all joined matches (including abandoned/halted ones)?
  - *Recommendation*: **Finished matches with at least one scored prediction only**. Keeps stats 100% anti-spoiler by construction, avoids inflating counts with expired lobbies or halted matches, and keeps `Partidas`, `Mejor puesto`, `victorias`, and `Partidas recientes` mutually consistent.
