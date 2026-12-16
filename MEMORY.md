# MEMORY.md
Durable decisions, limits and lessons; no per-task diary (that is `specs/<id>/PROGRESS.md`; live work is `docs/board.md`). Area lessons: `docs/lessons/{web,bot,server,map}.md`. Keep <= ~4 KB.

## State
Specs 001-048 implemented; 048 (accounts: Discord sign-in, `discord:<id>` web players) code-complete on `feat/048-community-maps-m1` (M1-M3), PR and the production hand run (NFR-237: Discord app + Coolify env, `docs/deployment.md` "Accounts") pending. Spec 050 (faction flags) final strong review passed on `feat/050-faction-flags-impl`, PR into `main` awaiting user approval (spec archived in `specs/archive/050-faction-flags`): `world-countries` has its real flag atlas; `world-1815` mapping and visuals are a follow-up task on `docs/board.md`.
Production: Coolify project `factionfall`, https://factionfall.bycomplex.dev (server under `/api`, bot worker, 5 maps; imported maps on the server volume): `docs/deployment.md`. Private for now: viewer and `/api` allow only listed IPs ("Access restriction" there).
Predefined maps: `maps/spain-provinces` (52 provinces), `maps/world-countries` (193 countries, 8 sea zones, Robinson; data in `tools/build-map/data/world-countries/`).
Next: viewer follow-ups V3, in-page map importer, painted-image importer (route A), replay of finished matches (`docs/board.md`).

## Game
Spectator battle royale on EU4/RISK-style maps ("Clásico"): each round a random alive faction dies; a random neighbor takes all its territories; repeat until one remains. Players predict; they never control.

## Decisions (why)
- Brand: FactionFall ("Map Battle Royale"), Discord slash `/ff`; internal code, packages (`@mbrg/*`), env vars (`MBRG_*`) and custom-ids (`mbrg:*`) keep the MBRG codename.
- TypeScript everywhere: one deterministic engine for browser, server, bot and tests. Tag `legacy-v0.1` keeps the old code.
- Three.js/WebGL, EU4 technique (id texture + owner palette + shader borders): 3D later = camera/material change.
- Map package = `map.json` + `ids.png` + `presentation.json`, built offline by `tools/build-map`; adjacency = 4-connected pixel contact, never hand-written; importers only convert to it. Predefined maps are data-only, each in its own `tools/build-map/data/<map>/` (README = provenance and quirks).
- State stores owner per territory, so modes are rule changes, not model changes. Ids 1..16,777,215 (24-bit texture). Round k uses `roundRng(seed, k)`: any round is computable alone.
- Per-server history (024): the bot sends only a SHA-256 community key (never the guild id), in request bodies. Ranking windows (027): rolling 7/30 days, the floor fixed at the first page.
- Viewer limits (029/033): a package beyond 65,535 territories or 65,535 factions is refused at load naming the limit; owner tables are 16-bit (2 bytes/entry). Faction colouring: 20-colour curated palette (`core/theme.ts`), soft-sea relaxation, deterministic procedural last resort (`core/palette.ts`).
- Map building: 028 offline vector importer (GeoJSON + curation), 035 ocean tiles (on by default), 036 Robinson for the world map (`params.projection`; square stays the importer default) with `minFootprint`.
- Map images (038): the bot screenshots the viewer's capture mode (`?capture=1`) with puppeteer-core + chrome-headless-shell, one at a time, 32-image cache, `/ff mapa` ephemeral. Off without `MBRG_VIEWER_URL` + `MBRG_CHROME_PATH`. 040: camera-scoped label layout. 043: 256-wide 2-D per-entry/faction textures (`tableCell`) so `spain-municipios` (8778) captures under SwiftShader. 044: capture lays out only non-subordinate territories (`captureTerritoryScope`); bot lifts `fast` to `normal` on maps >= 2000 territories (`effectivePace`). 047: `captureVisibilityScope` skips territory layout at `scale <= fadeStart * detail` (opacity 0) and prunes far-zoom factions/tiers whose `factionHeightCap` is below `minPx / scale` (`minVisibleHeight`): wide frames drop from 4.6–5.6 s to 2.5–2.9 s cold on dev (byte-identical PNGs), matching close frames.
- Discord UX (041/045): the round announcement is posted WITH its image, waiting <= 6 s (the next prediction window opens right after `round-applied`); a later image is added by one edit of that message (045: the production host needs 5.6-7.8 s on `spain-municipios`); 26-250 candidates are menus, beyond that search + closest names (`world-1815` starts with 301 factions: search until round 52); captures draw faction names only.
- Accounts (048): Discord OAuth2 `identify` + PKCE, server-side sessions (digests), cookie `mbrg_session` (`SameSite=Lax`, Path = prefix of the redirect URI). Off unless all four `MBRG_DISCORD_*`/`MBRG_VIEWER_ORIGIN` vars are set. A web player signed in is `discord:<id>`, the bot's player. Credentialed calls need viewer and server on ONE origin (the server never sends `Allow-Credentials`). Schema v6 is not reversible without `user_version=5`.
- Faction flags (050): optional `flags` descriptor in `presentation.json` and per-faction `flag` slot; atlas (`flags.png`/`flags.webp`, 64x42 cells, <=2 MiB, exact grid, SHA-256 in presentation) verified at build/load and served at `/maps/:id/<file>?v=<sha256>` (immutable only when `v` matches the bytes, else 1 h); viewer loads it once (verified/decoded, silent swatch fallback), shows Option 3 flag frame hugging each flag's own opaque atlas bounds (up to 24x16 inner in a 28x20 slot; 2 px faction-colour border, 3 px radius; square/2:1/pennant keep their shape), eliminated grayscale, mixed-map aligned 28x20 swatch, legacy 12x12 on flagless maps, duel callout and round-capture caption both sides (up to 42x28 inner in a 46x32 slot); catalogue `tools/build-map/data/flags/` = 193 PD Wikimedia flags with `manifest.json`/`PROVENANCE.md`; builder/importer optional `flags` mapping packs the atlas atomically. `world-countries` atlas 65,958 B; `map.json`/`ids.png` unchanged.
- Readable labels (032): in-land abbreviation tiers, screen-space height bounds, per-role overlap resolution, hover/tap full name. 037: at close zoom faction labels follow the province placement rules. 039: subordinate (conquered) territory labels render at 45% opacity at province zoom and ramp to 100% at close zoom in the viewer; round captures pin the absorber faction label and frame by main pieces (excluding tiny distant outlier islands); tiny pure-island territories (`<= 1.2%` map side) get Pacific-style dashed maritime borders in viewer and capture. 041: captures drop conquered labels and the label dimming. 042 (user: option 2): a round capture frames the annexed land (`transferred`) at least 3 % of the map wide, outlines it in white, pins the absorber name, draws every other name at 40 % or not at all (never half-faded) and adds a bottom caption `<absorber> anexa <annexed>`; a locator map was tried and dropped. Every name in a capture is a faction name.

## Limits
- Anti-spoiler: future rounds never reach the client. Determinism: same seed, same match.
- Out of scope: i18n, painted-image importer (route A), editor, 3D. Node >=24 (`.nvmrc` 24): any raise goes to the user.

## Lessons (general)
- Region = 4-connected piece, not a colour.
- Mutation checks: affected tests per mutant, full suite once at the end; a surviving mutant = a missing test. Back up the file before reverting, timeout the loop, one chain at a time, non-round constants.
- Traceability: name an id only in the task that closes it; each task removes the ids it traces in its own commit.
- Windows: write source with Write/Edit, not Python/bash heredocs (CRLF; escapes get eaten); Python text mode needs `newline=''`; no backticks or `${}` in `node -e`.
- Node timings are noisy: run perf tests alone; tests near 5 s need explicit timeouts. Never commit untracked `.vitest/`.
- Approvals typed in the orchestrator chat are not valid for child threads: type them in the child or quote them in the brief.
- Never junction/symlink `node_modules` or workspace folders into a worktree. Each worktree runs its own `npm install` (which makes junctions under `node_modules/@mbrg`); delete those links before removing it, and never `git worktree remove --force` or `gh pr merge --delete-branch` while it exists.

## Glossary
Territory (map unit, province) · Faction (owner of territories) · Round (one elimination) · Match (seeded full game).
