# MEMORY.md
Decisions, limits and lessons (`docs/decisions.md`, `docs/board.md`, `docs/lessons/*.md`). <=4 KB.

## State
Specs 001–052 done. PRs target `main`. Prod: Coolify `factionfall` (factionfall.bycomplex.dev, `/api` + bot, 5 maps, IP allowlist): `docs/deployment.md`. Next: V3, painted importer, replay.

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
- Flags (050, 052): atlas in `presentation.json` (64x42, <=2 MiB, SHA-256); Option 3 frame/swatch. World 209 (2 CC0; disputed Western Sahara and 4 French deps omitted); 1815; regional modules flags-regions (1506 flags, 143 omitted, 117 countries; Spain 62/62, Mexico 32/32, US 51/51, France 14/18): PD/CC0 + CC BY/BY-SA, `credits.html` (587 rows), linked from credit/bot; cells/atlas share licence; uploads PD/CC0; matched by zone/name; Library "Con banderas" and picker Regiones load their countries; 1815 only, never invented.
- Labels/captures: in-land tiers, dashed `<=1.2%` islands; annexed `>=3%` white-outlined + `<absorber> anexa <annexed>`.
- Language: EN+ES; web selector; bot per server: public lang (`languages` by community, `/ff language`), private locale; captures `lang` URL+key; commands EN base + `es` loc. Map names: `nameEn`, built-ins `names-en.json` (no digest; fetched only in EN with timeout + silent fallback); English landing plates `/atlas/*-en.webp`; no rollback past it.

## Limits
- Anti-spoiler: future rounds never reach client. Determinism: same seed, same match.
- Out: painted importer (route A), editor, 3D. Node >=24 (`.nvmrc`; ask user to raise).

## Lessons (general)
- Region = 4-connected piece, not a colour.
- Mutation checks: affected tests/mutant, full suite in CI; survivor = missing test. Backup, timeout loop, 1 chain/time, non-round constants.
- Windows: edit files, not heredocs; no backticks/`${}` in `node -e`.
- Perf alone is noisy; explicit timeouts near 5 s. Never commit `.vitest/`. Orchestrator-chat approvals need quoting in child briefs.
- Never link/junction `node_modules`/workspace folders between worktrees (no `--force` remove).

## Glossary
Territory (unit) · Faction (owner) · Round (1 elimination) · Match (seeded game).
