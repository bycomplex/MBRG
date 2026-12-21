# MEMORY.md
Durable decisions, limits and lessons (tasks: `specs/<id>/PROGRESS.md`; live: `docs/board.md`; area: `docs/lessons/{web,bot,server,map}.md`). <= 4 KB.

## State
Specs 001–049 in `specs/archive/`; 050 (flags) PR #126 awaiting approval (`world-1815` follow-up: `docs/board.md`). Branch/PR against `main`.
Prod: Coolify `factionfall` (factionfall.bycomplex.dev, `/api` + bot, 5 maps, IP allowlist): `docs/deployment.md`. Maps: `spain-provinces`, `world-countries`, `world-1815`, `spain-municipios`.
Spec 052 (web importer) M1 server in PR, M2-M4 pending.
Next: viewer V3, in-page map importer, painted-image importer (route A), finished-match replay (`docs/board.md`).

## Game
Spectator battle royale on EU4/RISK maps ("Clásico"): each round a random alive faction dies and a random neighbor takes its territories until one remains. Players predict; never control.

## Decisions (why)
- Brand: FactionFall, `/ff`; code, `@mbrg/*`, `MBRG_*`, `mbrg:*` keep MBRG.
- TypeScript everywhere: one deterministic engine (all packages/apps). Tag `legacy-v0.1` keeps old code.
- Three.js/WebGL EU4 technique (id texture + owner palette + shader borders): 3D later = camera/material change.
- Map package = `map.json` + `ids.png` + `presentation.json`, built offline by `tools/build-map`; 4-connected pixel adjacency; importers only convert. Data in `tools/build-map/data/<map>/`.
- State stores owner per territory (modes = rule changes). Ids 1..16,777,215 (24-bit); round k uses `roundRng(seed, k)`.
- History/ranking (024/027): bot sends SHA-256 community key in body (never guild id); 7/30d windows, floor fixed at page 1.
- Viewer limits (029/033): refuse >65,535 territories/factions; 16-bit owner tables; 20-colour palette + soft-sea + procedural fallback.
- Map build (028/035/036): offline GeoJSON importer, ocean tiles default, Robinson + `minFootprint` for world.
- Captures (038/044): bot screenshots `?capture=1` via puppeteer-core + chrome-headless-shell (1x1, 32-cache; needs `MBRG_VIEWER_URL`+`MBRG_CHROME_PATH`); `fast` lifts to `normal` at >=2000 territories (`web.md`, `bot.md`).
- Discord UX (041/045): round post waits <=6 s for image, else edits; 26–250 candidates = menus, >250 = search + closest (`bot.md`).
- Accounts (048): Discord OAuth2 PKCE, session digests, `mbrg_session` cookie (needs `MBRG_DISCORD_*`+`MBRG_VIEWER_ORIGIN`); web player = `discord:<id>`; same-origin required (`server.md`, `web.md`).
- Avatars/Profile (049): live avatar hash enrichment (not in `events`); `GET /account/profile` own-session finished matches (`server.md`, `web.md`).
- Private maps (052): schema v8 + `.pre-v8` copy (delete after 7 days); child-process validator; quota only on success; off = same bytes (`server.md`).
- Flags (050): optional atlas in `presentation.json` (64x42, <=2 MiB, SHA-256); Option 3 frame + swatch fallback; `map.json`/`ids.png` unchanged (`map.md`, `server.md`, `web.md`).
- Labels/captures (032–042): in-land tiers, dashed `<=1.2%` islands; captures: faction names, white-outlined annexed `>=3%` + `<absorber> anexa <annexed>` (`web.md`).

## Limits
- Anti-spoiler: future rounds never reach client. Determinism: same seed, same match.
- Out of scope: i18n, painted-image importer (route A), editor, 3D. Node >=24 (`.nvmrc` 24; ask user to raise).

## Lessons (general)
- Region = 4-connected piece, not a colour.
- Mutation checks: affected tests/mutant, full suite at end; survivor = missing test. Back up, timeout loop, 1 chain/time, non-round constants.
- Traceability: name an id only in the closing task; remove traced ids in that commit.
- Windows: use Write/Edit, not heredocs; Python text mode needs `newline=''`; no backticks/`${}` in `node -e`.
- Node timings noisy: run perf alone; explicit timeouts near 5 s. Never commit `.vitest/`.
- Approvals in orchestrator chat are invalid for child threads: type in child or quote in brief.
- Never junction/symlink `node_modules`/workspace folders into a worktree; run `npm install` per worktree, delete junctions before `git worktree remove` (never `--force` or `gh pr merge --delete-branch` with links).

## Glossary
Territory (unit) · Faction (owner) · Round (1 elimination) · Match (seeded game).
