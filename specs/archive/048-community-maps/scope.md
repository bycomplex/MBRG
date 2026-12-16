# 048 — Community maps: scope
Status: decisions answered 2026-12-13 (user accepted every recommendation D1–D8). Tier: Full SDD for every server/shared part.

## Goal
Players sign in, build or upload a map from the web, keep it private ("Mis mapas"), publish it to a moderated
"Comunidad" catalog, and pick any of these maps on the Create Match screen (spec 046 left room for those tabs).

## Today (constraints)
- Maps are a static catalog read at start from `MBRG_MAPS`; adding one is an operator copy + restart (`docs/deployment.md`).
- The importer (028) is an offline CLI; FR-586 forbids the server/viewer running it or accepting uploads (to be amended).
- No user accounts: identities are operator/client credentials and per-match host/player tokens. Web match creation is anonymous and rate-limited.
- Production is behind a Traefik IP allowlist; viewer and server share one origin (`/api`).

## Proposed order (one spec each, <= 3 milestones)
1. **048 Accounts** — Discord sign-in on the web, server-side sessions, a `me` endpoint, sign-out, account deletion, admin list from env. Smallest piece, and owner, quotas and moderation all key on a user id.
2. **049 Uploaded maps ("Mis mapas")** — a signed-in user uploads a finished package (`map.json` + `ids.png` + `presentation.json`); the server validates it fully, stores it immutably (volume + SQLite), and the catalog becomes dynamic (no restart). The owner can create matches on it. Packages still come from the CLI at this point.
3. **050 In-browser importer** — the 028 pipeline runs in the browser (GeoJSON + a form-based curation: key/name columns, selection, grouping into factions, preview) and hands its package to the 049 upload. No server change. Can run in parallel with 049 once the package-upload contract is fixed.
4. **051 Community catalog** — publish/unpublish, moderation queue, report, admin hide/delete, "Comunidad" tab with search on the Create screen, quotas.
Later (not in this scope): a painted-image editor (route A), opening the bot's `/ff create` to community maps.

Why auth first: it is small, has no geometry risk, and 049/051 cannot be designed without an owner. Importer-first would ship
visible value sooner but delivers nothing "community" and its output has nowhere to go but a download.

## Decisions for the user (recommendation in bold)
- D1 Auth: **Discord OAuth2, scope `identify` only** (users are already on Discord; no passwords or e-mail stored) vs e-mail magic link / Google / passkeys.
- D2 Identity link: **a signed-in web player plays as `discord:<id>`** so web and bot history merge, vs separate web identities.
- D3 Who uploads / publishes: **any signed-in user uploads private maps; publishing needs admin approval** vs open publishing vs an allowlist of creators.
- D4 Storage and limits: **server volume + SQLite, immutable versions; package <= 16 MiB, side <= 4096 px, <= 10,000 territories, 10 maps / 100 MiB per user, 5 uploads per day** (all env-tunable). Accepted, plus a global storage cap (e.g. 5 GiB, env-tunable) set in 049 after measuring the host's free disk.
- D5 Moderation: **pre-moderation while small** (admins = Discord ids in `MBRG_ADMIN_IDS`), plus report + hide later; licence/attribution field required on publish.
- D6 Importer location: **in the browser** (server only validates finished packages, never runs geometry) vs a server worker.
- D7 Access: **keep the IP allowlist until 051 ships**; opening to the public is a separate ops step with a privacy note and content policy.
- D8 Use of community maps: **anyone may create a match on an approved community map**; private maps only by their owner.

## Security risks
- Untrusted uploads: decompression bombs (read PNG header and cap W×H before decoding), JSON size/depth caps, server-chosen ids and paths only (no user file names), full validation with `shared` rules and adjacency re-derived from `ids.png`; the client's report is never trusted.
- Injected text: map/territory/faction names reach the viewer, captures and Discord; escape everywhere, length/charset caps, Discord `allowed_mentions: none`.
- OAuth/session: `state` + PKCE, HttpOnly Secure SameSite cookies, Origin check on cookie-authenticated writes, session rotation on sign-in, expiry and revocation.
- Secrets: Discord client secret and session key only in Coolify env, never in the repo or logs; Discord ids never logged (constitution 5).
- Resource abuse: quotas, upload rate limits, disk cap; huge maps also cost the bot's SwiftShader captures.
- Integrity: a version used by any match is never altered or deleted (map digest); deletion hides it from catalogs only.
- Determinism and anti-spoiler are untouched: no `sim` change; seeds stay server-side.
