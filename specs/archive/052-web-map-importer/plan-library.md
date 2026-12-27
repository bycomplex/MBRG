# Plan: map library, delivery 1 (Countries + Invented)

Goal: create a private map without looking for files: pick, name it, "Create map". Municipalities and Historical go in delivery 2; flags (M4) come later.

Closed decisions:
- Everything goes through what already exists: `runJob` convert in the worker (apps/web/src/core/import-engine.ts) and the same upload. No changes to server, protocol, sim, shared, map format or new dependencies.
- Fixed side 2048. The player only decides the name and who plays.
- Data: Natural Earth 10m admin 1, public domain. Countries or territories with 4 zones or more (about 200). Zone names in Spanish (`name_es`, else `name`).

## Part A (this delivery)

A1. Offline tool in tools/build-map (code in English, thin CLI and pure tested logic) that reads `ne_10m_admin_1_states_provinces.geojson` and writes `apps/web/public/library/index.json` and one file per country. Source path by argument; the 40 MB original does NOT go into the repo. Copy already downloaded:
`C:/Users/agarc/AppData/Local/Temp/claude/2c94a9acfcfb13fb/57e9509b-c34b-40c1-a7cc-df71ebdd8b4e/scratchpad/ne/a1.geojson`
(source: github.com/nvkelso/natural-earth-vector). Write `PROVENANCE.md` with URL, date, sha256 and licence.
- index: id, Spanish country name, number of zones, number of regions and bytes. File: zones (key, name, region) + geometry + the fixed part of the curation (params, insets, exclude). No generation dates: same input, same bytes.
- Reduce geometry by rounding to a per-country grid and removing repeated points: shared borders stay identical. Do NOT simplify polygon by polygon, that opens gaps. Budget: 12 MB total uncompressed and 250 KB gzip per country. If needed, integer delta coordinates that the browser decodes.
- Regions: only if ALL zones have a region and between 2 and zones-1 groups come out.

A2. Insets: zones very far from the main body (Canarias) go into a compact inset next to it, with the `insets` the importer already supports (tools/build-map/src/importer/views.ts, FR-601). The tool computes group and position at 2048 px without covering land or overlapping. Today the browser forbids `insets` (apps/web/src/core/import-curation.ts, `checkBrowserCuration`): allow them only at that point and leave context, flags and tiling names forbidden. A zone with small loose far pieces (Easter Island in Valparaíso) loses those pieces.

A3. Verification: the tool really converts every country with `convertMap`, adjusts `exclaveReach`/`minPieceSize` if needed and, if a zone still does not fit, leaves it in `exclude` with its name in the file so the screen can warn about it. A country that does not convert does not enter the index and is reported. Spread countries across parallel processes without saturating the machine.

A4. apps/web/src/core/map-library.ts (pure, no DOM): types; reading and validation of the index and of a country; search by name without accents or case; and `libraryRequest(map, { name, grouping: 'zones' | 'regions' })`, returning `{ file, name, curation }` for `runJob` convert. Faction colours with the existing utility (autoAssignColors or its palette).

A5. apps/web/src/core/invented-map.ts (pure, deterministic by seed, no Math.random or Date.now): N territories (16, 24, 36, 48, 64) and seed -> the same map shape as A4. Many small cells with shared vertices, coast by noise, only the main landmass, territories growing from seeds and staying contiguous; join them with `territoryBy` or by merging cells. Invented names, pronounceable in Spanish and unique. Coordinates in degrees near the equator.

## Part B (another thread)

The mockup screen, over A4 and A5.

## Tests

- Unit tests of A1, A2, A4 and A5.
- Regression that `checkBrowserCuration` still rejects context, flags and tiling names.
- Real conversion with `runJob` of Spain, one with many islands and one invented, checked with `checkPackage`. The 200 countries are checked on generation, not in CI.
- Before every commit: `npm run typecheck` and the affected tests.
- apps/web rules `strings-language`, `purity`, `importer-bundle`, `build-output` and `anti-spoiler` stay green.
- Look at a preview of Spain, France, Chile, United States and Indonesia and save them in `.claude/review/052-library/`.

Limits: DeepSeek does not touch packages/* or apps/server. Git: commits in English, no AI signatures, only own files; push the branch. End with an entry in specs/archive/052-web-map-importer/PROGRESS.md.
