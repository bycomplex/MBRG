# MEMORY.md
Durable decisions, limits and lessons (tasks: `specs/<id>/PROGRESS.md`; live: `docs/board.md`; area: `docs/lessons/{web,bot,server,map}.md`). <= 4 KB.

## State
Specs 001–049 archived; 050 merged (#126). PRs target `main`.
Prod: Coolify `factionfall` (factionfall.bycomplex.dev, `/api` + bot, 5 maps, IP allowlist): `docs/deployment.md`.
Spec 052: M1-M3 merged (#136); library #137; region maps + single-country sea on `feat/052-region-maps` (5 commits); next review/merge, flag on country maps, Municipalities+Historical, M4.
Next: viewer V3, painted-image importer, finished-match replay (`docs/board.md`).

## Game
Spectator battle royale on EU4/RISK maps: rounds kill a random faction, a random neighbor absorbs its land, until one remains. Players predict; never control.

## Decisions (why)
- Brand: FactionFall, `/ff`; code, `@mbrg/*`, `MBRG_*`, `mbrg:*` keep MBRG.
- TypeScript everywhere: one deterministic engine. Tag `legacy-v0.1` keeps old code.
- Three.js/WebGL EU4 technique (id texture + owner palette + shader borders): 3D later = camera/material change.
- Map package = `map.json` + `ids.png` + `presentation.json`, built offline by `tools/build-map`; 4-connected adjacency; importers only convert.
- State stores owner per territory (modes = rule changes). Ids 1..16,777,215 (24-bit); round k uses `roundRng(seed, k)`.
- History/ranking (024/027): bot sends SHA-256 community key (never guild id); 7/30d windows.
- Viewer limits (029/033): refuse >65,535 territories/factions; 16-bit owner tables; 20-colour palette + soft-sea + procedural fallback.
- Map build (028/035/036): offline GeoJSON importer, ocean tiles default, Robinson + `minFootprint` for world.
- Captures (038/044): bot shoots `?capture=1` via puppeteer-core + chrome-headless-shell (1x1, 32-cache; `MBRG_VIEWER_URL`+`MBRG_CHROME_PATH`); `fast` lifts to `normal` at >=2000 territories.
- Discord UX (041/045): round post waits <=6 s for image, else edits; 26–250 candidates = menus, >250 = search + closest (`bot.md`).
- Accounts (048): Discord OAuth2 PKCE, `mbrg_session` digest cookie (`MBRG_DISCORD_*`+`MBRG_VIEWER_ORIGIN`); web player `discord:<id>`; same-origin.
- Avatars/Profile (049): live avatar hash enrichment (not in `events`); `GET /account/profile` own-session finished matches.
- Private maps (052): schema v8 + `.pre-v8` copy (7-day delete); child-process validator; quota on success only; off = same bytes; matches bind a version, link-only, edits pend while running.
- Map library (052): 200 countries + 25 regions in `apps/web/public/library`; shared `context.geojson` grey neighbours, automatic sea + tiling (`targetTiles=round(1.5*land)`), no bridges; 160 coastal countries sea, 38 landlocked old, AZ/MW fallback; `contextRotation`; readability 40 px; player names/aliases, `excludeCountries` TF/IO/SH, `zoneOverrides.crimea` stays RU (decision 2026-12-23); insets flush on the outer edge by real geographic direction over open sea (clearance 4% side; canvas widens margin+side preserving main pixel scale/parity); 25 PNG thumbs (480x300 <=10 KB).
- Flags (050): optional atlas in `presentation.json` (64x42, <=2 MiB, SHA-256); Option 3 frame + swatch fallback; `map.json`/`ids.png` unchanged.
- Labels/captures (032–042): in-land tiers, dashed `<=1.2%` islands; captures: faction names, white-outlined annexed `>=3%` + `<absorber> anexa <annexed>`.

## Limits
- Anti-spoiler: future rounds never reach client. Determinism: same seed, same match.
- Out of scope: i18n, painted-image importer (route A), editor, 3D. Node >=24 (`.nvmrc` 24; ask user to raise).

## Lessons (general)
- Region = 4-connected piece, not a colour.
- Mutation checks: affected tests/mutant, full suite in CI; survivor = missing test. Back up, timeout loop, 1 chain/time, non-round constants.
- Windows: use Write/Edit, not heredocs; no backticks/`${}` in `node -e`.
- Perf alone (noisy timings); explicit timeouts near 5 s. Never commit `.vitest/`.
- Approvals in orchestrator chat are invalid for child threads: type in child or quote in brief.
- Never link/junction `node_modules` or workspace folders between worktrees (no `--force` remove).

## Glossary
Territory (unit) · Faction (owner) · Round (1 elimination) · Match (seeded game).
