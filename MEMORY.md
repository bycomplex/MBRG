# MEMORY.md
Durable decisions, limits and lessons (`specs/<id>/PROGRESS.md`; `docs/board.md`; `docs/lessons/{web,bot,server,map}.md`). <= 4 KB.

## State
Specs 001–050 done. PRs target `main`. Prod: Coolify `factionfall` (factionfall.bycomplex.dev, `/api` + bot, 5 maps, IP allowlist): `docs/deployment.md`.
Spec 052: M1-M4, #145 library, #146 Volver, #147 source, #148 historical + short names, #157 tiny territories live; M4 flags on `feat/052-regional-flags`. Next: V3, painted importer, replay (`docs/board.md`).

## Game
Spectator battle royale on EU4/RISK maps: rounds eliminate a faction, a neighbor absorbs it; players predict only.

## Decisions (why)
- FactionFall, `/ff`; code `@mbrg/*`, `MBRG_*`, `mbrg:*` keep MBRG. TypeScript everywhere: one deterministic engine; tag `legacy-v0.1` keeps old code.
- Three.js/WebGL EU4 technique (id texture + owner palette + shader borders): 3D later = material change.
- Map package = `map.json` + `ids.png` + `presentation.json`, built offline by `tools/build-map`; 4-connected adjacency; importers only convert.
- State stores owner per territory (modes = rule changes). Ids 1..16,777,215 (24-bit); round k uses `roundRng(seed, k)`.
- History/ranking (024/027): SHA-256 community key (never guild id); 7/30d windows.
- Viewer limits (029/033): refuse >65,535 territories/factions; 16-bit owner tables; 20-colour palette + soft-sea + procedural fallback.
- Map build (028/035/036): offline GeoJSON importer, ocean default, Robinson + `minFootprint`.
- Captures (038/044): bot shoots `?capture=1` with puppeteer-core + chrome-headless-shell (1x1, 32-cache; `MBRG_VIEWER_URL`+`MBRG_CHROME_PATH`); `fast` lifts to `normal` at >=2000 territories.
- Discord UX (041/045): round post waits <=6 s for image, else edits; 26-250 = menus, >250 = search + closest (`bot.md`).
- Accounts (048/049): Discord OAuth2 PKCE, `mbrg_session` cookie (`MBRG_DISCORD_*`+`MBRG_VIEWER_ORIGIN`); player `discord:<id>`; avatar hash; `/account/profile`.
- Private maps (052): schema v8 + `.pre-v8` copy (7-day delete); child-process validator; quota on success only; off = same bytes; matches bind version, link-only, edits pend while running.
- Map library (052): 200 countries, 25 regions, 10 historical maps from the CLI generator (byte-reproducible); grey context, auto sea, no bridges; readability 40; optional `params.crop` (absent = same bytes); `source` closed code; short names hand-written. Tiny zones grow to 40 px in stored geometry, European deps GI/GG/JE->GB and AX->FI join their sovereign, uninhabited TF/IO/UM/BV stay out silently, province thumbs added (#157).
- Flags (050, 052 T4.9): atlas in `presentation.json` (64x42, <=2 MiB, SHA-256); `map.json`/`ids.png` unchanged; Option 3 frame/swatch. World (209 flags: 193 world-countries + 16 official tiny-country/dependency flags, 2 CC0; Western Sahara disputed and four French dependencies without own official flag stay out) / 1815 + per-country regional modules (`flags-regions`: 1506 flags, 143 omitted, 117 countries; Spain 62/62, Mexico 32/32, US 51/51, France 14/18): PD/CC0 + CC BY/BY-SA with `credits.html` (587 rows incl. PD-attributed Querétaro), linked from map credit and bot; cells/atlas share licence; uploads PD/CC0 only; matched in own country by zone code/name. 73 new countries from Wikidata matched to library zones (ambiguous/rejected omitted); audited attribution templates; logos removed; de facto flags marked. Library "Con banderas" and picker `Regiones` load only their countries; failed country retried alone; 1815 era only, invented never.
- Labels/captures (032-042): in-land tiers, dashed `<=1.2%` islands; annexed `>=3%` white-outlined + `<absorber> anexa <annexed>`.

## Limits
- Anti-spoiler: future rounds never reach client. Determinism: same seed, same match.
- Out: i18n, painted importer (route A), editor, 3D. Node >=24 (`.nvmrc`; ask user to raise).

## Lessons (general)
- Region = 4-connected piece, not a colour.
- Mutation checks: affected tests/mutant, full suite in CI; survivor = missing test. Backup, timeout loop, 1 chain/time, non-round constants.
- Windows: edit files, not heredocs; no backticks/`${}` in `node -e`.
- Perf alone is noisy; explicit timeouts near 5 s. Never commit `.vitest/`. Orchestrator-chat approvals need quoting in child briefs.
- Never link/junction `node_modules`/workspace folders between worktrees (no `--force` remove).

## Glossary
Territory (unit) · Faction (owner) · Round (1 elimination) · Match (seeded game).
