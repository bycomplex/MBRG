# Plan: Municipalities and Historical library tabs (delivery 2)

Status: approved plan; historical maps implemented on `feat/052-historical-maps`. **Municipalities are discarded** (user, 2026-12-24: *"municipios yo no lo haría sincremente, ahi que cada uno cree sus mapas, con paises y regiones vamos sobrados y meter algunso historicos estará bien también"*): only the nine historical maps in sections 3, 5 and 6 are delivered. Inputs (including Cliopatria) were downloaded once, sequentially, on 2026-12-23 outside the repo. Historical-basemaps (GPL-3.0) is not used. Reuse delivery 1: offline compact data -> existing browser convert (`runJob`), upload and validator.

## 1. Municipalities: geoBoundaries gbOpen (DISCARDED)

**Discarded** by the user on 2026-12-24: municipalities are left for users to import themselves; countries, regions and the historical maps are enough. The research below is kept only as a record and no municipality files, generator, budget or UI tab are built in this delivery.

Metadata from `geoboundaries.org/api/current/gbOpen/<ISO>/<ADM>/` (buildDate Nov 2, 2026), files from `gjDownloadURL`. Reduced = compact-library encoding (main-cluster grid, delta varints); KiB (gzip 9). All listed licenses allow commercial use with attribution (or CC0/PD). Out: **CHL ADM2 (56, ODbL)**; **ESP ADM2 (52, INE custom license)** not used. Generator must whitelist licenses and reject ODbL/SA/NC/ND/unknown.

| Country | gbOpen level (unit) | Zones | Raw | Reduced | License (exact) | Attribution source (exact) |
|---|---|---:|---:|---:|---|---|
| Spain | ADM3 (MUNICIPIOS) | 8,205 | 142.2 MiB | 4,036 KiB (1,003) | Creative Commons Attribution 4.0 International (CC BY 4.0) | Open Data ESRI, IGN Central Registry of Cartography Area |
| Portugal | ADM2 (concelhos) | 311 | 0.4 MiB | 45 KiB (23) | CC0 1.0 Universal (CC0 1.0) Public Domain Dedication | Wikipedia (verify; see risk) |
| France | ADM3 (Arrondissement) | 320 | 180.7 MiB | 1,715 KiB (296) | Etalab Open License 2.0 | Institut national de l'information g├®ographique et foresti├¿re (IGN-F) |
| Italy | ADM3 (provinces) | 107 | 38.7 MiB | 672 KiB (112) | Creative Commons Attribution 3.0 License | ISTAT, National Institute of Statistics |
| Germany | ADM3 (districts/cities) | 428 | 22.1 MiB | 1,002 KiB (268) | Data license Germany - Attribution - Version 2.0 | Federal Agency for Cartography and Geodesy |
| Mexico | ADM2 (municipios) | 2,457 | 142.0 MiB | 1,699 KiB (382) | Creative Commons Attribution 4.0 (CC BY 4.0) | World Bank |
| Argentina | ADM2 (departments) | 525 | 66.5 MiB | 595 KiB (135) | Creative Commons Attribution 3.0 Intergovernmental Organisations (CC BY 3.0 IGO) | Instituto Geografico Nacional and UNHCR, OCHA ROLAC |
| Colombia | ADM2 | 1,122 | 200.9 MiB | 2,361 KiB (395) | Creative Commons Attribution 4.0 International (CC BY 4.0) | Departamento Administrativo Nacional de Estadistica |
| Chile | ADM3 (Communes) | 345 | 163.8 MiB | 1,083 KiB (196) | Creative Commons Attribution 3.0 Intergovernmental Organisations (CC BY 3.0 IGO) | La Biblioteca del Congreso Nacional de Chile (BCN), OCHA ROLAC |
| Brazil | ADM2 (municipalities) | 5,570 | 72.5 MiB | 2,654 KiB (556) | Creative Commons Attribution 3.0 Intergovernmental Organisations (CC BY 3.0 IGO) | Instituto Brasileiro de Geografia e Estat├¡stica (IBGE), OCHA ROLAC |
| USA | ADM2 (Counties) | 3,233 | 10.0 MiB | 706 KiB (254) | Public Domain | United States Census Bureau, MAF/TIGER Database |

Only ES, PT (ADM2), MX, CO, CL, BR are municipality-equivalent. FR ADM3 = arrondissements (no communes in gbOpen), IT = provinces, DE = districts/cities, AR = departments, US = counties; PT ADM3 = 2,905 freguesias (CC0, 154.8 MiB raw, 2,290 KiB reduced). AR metadata says 526 units, file has 525. Duplicate names: US 1,311, BR 273, MX 139, AR 81, CO 75, DE 27, ES 19, PT 5, CL 1 (FR/IT 0): add parent suffix. gbOpen ADM3 lacks a parent code (`shapeID, shapeName, shapeISO, shapeGroup, shapeType` only): splitting needs an offline spatial join to ADM1/ADM2. Portugal ADM2 cites Wikipedia and a COVID-19 PNG as license source: verify before publishing.

## 2. Limits and measured cases

Code limits: browser `BROWSER_CAPS = 40 MiB, 50,000 features, 2,000,000 positions` (`apps/web/src/core/import-messages.ts:6`), side <= 4,096 (`:8`); browser allows one context and insets for library maps (`import-curation.ts:233`). Server defaults: upload <= 16 MiB, side <= 4,096, <= 10,000 territories, <= 9,999 factions, 384 MB heap, 15 s timeout (`apps/server/src/service/settings.ts:182-194`; `package-validation.ts:90-123`); faction cap 9,999 (`importer/curation.ts:477`).

Measured with real `runJob` (`apps/web/src/core/import-engine.ts`) and `validatePackage` in Node 24 on this PC while other jobs ran (indicative times; no Chrome/Web Worker run):

| Case | Zones | Synthetic GeoJSON (positions) | Convert | Upload | Validator | Result |
|---|---:|---|---:|---:|---:|---|
| Small: Portugal ADM2 | 311 | 0.2 MiB (7,850) | 6.6 s | 161 KB | 200 ms | OK 311/311, minPieceSize 16 |
| Medium: Mexico ADM2 | 2,457 | 11.1 MiB (574,388) | 5.7 s | 873 KB | 468 ms | OK 2,457/2,457, minPieceSize 1, 1 warning |
| Large: Spain ADM3 | 8,205 | 24.1 MiB (1,291,124) | first attempt > 180 s, aborted | - | - | must split |

Extras: Colombia 1,122 -> 6.1 s, 443 KB, validator 617 ms, OK (minPieceSize 16); USA 3,233 -> 43.8 s (40.9 s self-check), 1.1 MB, validator 1,247 ms, OK, 7 excluded, minPieceSize 1, 4 insets; Brazil 5,570 -> first attempt > 120 s, aborted. Spain build also took 4.2 s parse/reduce + 5.3 s inset planning before conversion.

Verdict: whole = PT ADM2, CL ADM3, FR ADM3, IT ADM3, DE ADM3, AR ADM2, CO ADM2, MX ADM2, US ADM2. Split: **Spain ADM3 by province (52 ADM2 parts)** and **Brazil ADM2 by state (27 ADM1 parts)**; also split USA by state (50 parts, max 254 counties) and Mexico by state (32) if 1-px zones / 44 s are unacceptable. Raw gbOpen files exceed browser caps except IT/DE/US/PT ADM2 (ES 3.39M positions, PT ADM3 3.68M, FR 4.40M, CL 3.75M, CO 5.03M, MX 3.28M): library must pre-compact. The 11 reduced files total ~16.2 MiB, above the current 12 MiB budget: give these sections separate budgets. Blocking generator bug: `assignLibraryColors` (`tools/build-map/src/library/colors.ts`) crashes above 1,220 factions (candidate palette finite, undefined colour), failing MX/US/BR/ES before conversion.

## 3. Historical: Cliopatria (CC BY 4.0)

Source: `Seshat-Global-History-Databank/cliopatria`, commit `04b4e06b`, zip SHA-256 `20d8e38b...f003` (47,151,553 B), 13,246 features, years -3400..2024, license CC BY 4.0, DOI 10.1038/s41597-025-04516-9. Drop `Type=RELATION` (377) and parent aggregate POLITY rows in parentheses targeted by `MemberOf` (1,365 rows, 43 aggregates) -> 11,504 leaf features / 1,551 names; otherwise parents and members overlap exactly.

Measured on a 0.5-degree land raster from `apps/web/public/library/context.geojson`: active leaf polities at year; frame = covered-cell bbox; gap = uncovered land in frame; overlap = land in frame with >=2 polities; share = largest faction's share of covered cells. Tiny polities <0.5 degrees may be missed; historical conversion is not yet measured.

| Year | Zone (bbox) | Factions | Gap | Overlap | Largest share |
|---:|---|---:|---:|---:|---|
| 1200 | Europa [-23.5,34,45,70] | 75 | 15.4% | 0% | 10.7% Holy Roman Empire |
| 1500 | Europa [-23.5,34,45,71] | 59 | 5.7% | 0.02% | 18.7% Kalmar Union |
| 1900 | Europa [-23.5,34,45,71] | 25 | 1.3% | 0% | 41.8% Russian Empire |
| 700 | Mediterr├íneo [-10,24,46,48] | 16 | 25.7% | 0% | 54.2% Umayyad Caliphate |
| 1100 | Asia del Sur [60,6,95,38] | 20 | 10.6% | 0% | 23.3% Tibetans |
| 1700 | Asia del Sur [60,6,95,38] | 17 | 4.3% | 0% | 53.6% Mughal Empire |
| 1500 | Asia Oriental [95,18,142,55] | 13 | 14.3% | 0% | 42.2% Ming Dynasty |
| 2000 | Asia Oriental [95,18,150,55] | 13 | 0.4% | 0% | 54.5% China |
| 1300 | Sudeste Asi├ítico [95,-8.5,121.5,23] | 18 | 32.0% | 0% | 21.2% Khmer Empire |
| 1900 | Sudam├®rica [-82,-55.5,-35,12.5] | 13 | 0.5% | 0% | 45.1% Brazil |
| 2000 | ├üfrica [-15.5,-35,51,12] | 39 | 1.1% | 0% | 13.2% DR Congo |
| 2000 | Oriente Medio y Norte de ├üfrica [25,12,65,42] | 31 | 0.4% | 0% | 19.1% Saudi Arabia |

Avoid Africa/Americas/Oceania before ~1800 (5-20% coverage), North America/Oceania (nearly empty), Mesoamerica before 1550 (2-3 polities). Names are English; years are inclusive integer ranges.

## 4. Azgaar: real export tested

Real exports from Azgaar v1.163.2 (default map, headless Chrome). **Celdas** = 5,330 polygons, 1.9 MB (1,531 ocean, 95 lake, 3,704 land; 3,542 in 11 states ids 1-11, 162 unclaimed; properties include numeric `id,state,province,culture` and `type`; no place/state names). Through `runJob` at 2048 px: `select state 1..11`, `columns.key=id`, `columns.name=type`, `territoryBy=state`, manual faction names -> **converts**: 11 territories/factions, 4.9 s, package ~45 KB. One territory per cell fails (`unreachable-exclave`/tiny cells). **Zonas** = 14 event/disaster zones (19 KB), not polities; fails at pixels (`unreachable-exclave` on 11/14 at reach 64). User steps: Azgaar `Herramientas -> Exportar -> Exportar a GeoJSON -> Celdas` (not Zonas); importer `Tengo mi propio archivo`, key `id`, name `type`, filter `state >= 1`, faction and territory grouping `state` (or dissolve states in QGIS), rename factions manually; large maps may hit 50k features/2M positions. Product change needed: guide/hint only.

## 5. Credits

Show dynamic credit in library screen before "Crear mapa" (current `lib-credit-line`, `ui/import-library.ts:2067`, `strings.ts:785`): per selected index entry `credit` (exact source, license, license URL), plus source line in tab header; for CC BY/Etalab/DL-DE-BY state that data was modified (simplified/grouped). Keep full per-source provenance (URLs, snapshot date, SHA-256, license, attribution, changes) in `apps/web/public/library/PROVENANCE.md`; generator writes it from reviewed manifests and fails on missing/forbidden license. Samples: geoBoundaries `"<boundarySource> via geoBoundaries gbOpen <ISO> <LEVEL> (<year>), <license>."`; Cliopatria `"Cliopatria, Seshat Global History Databank (CC BY 4.0, doi:10.1038/s41597-025-04516-9); filtered and simplified."` Decide whether credit also appears in saved map/match.

## 6. Proposed file split

Offline (`tools/build-map/src/library/`): `geo-boundaries.ts`, `historical.ts`, `credits.ts` (license allowlist); tables `data/library/municipalities.json`, `data/library/historical.json`; CLI `cli/library-municipalities.ts`, `cli/library-historical.ts` (or subcommands). Outputs: `apps/web/public/library/municipalities/{index.json,<ISO2>.json,<ISO2>-<part>.json}`, `.../historical/{index.json,<year>-<zone>.json}`, `PROVENANCE.md` sections, separate budgets. Web: pure readers `core/municipalities-library.ts`, `core/historical-library.ts` (return `LibraryMap`, reuse `libraryRequest`), UI tabs in `ui/import-library.ts`, strings in `core/strings.ts`; fix `colors.ts` first. Tests: `tools/build-map/test/library-{municipalities,historical}.test.ts`, `apps/web/test/map-library-{municipalities,historical}.test.ts`, UI credit/tab tests, license scan.

## 7. Risks and decisions

Decisions (user, 2026-12-23):

1. ~~Include countries whose data has no municipalities, under the real name of the level ("EE. UU. por condados", "Francia por distritos").~~ **Discarded with municipalities (2026-12-24).**
2. ~~Spain by autonomous community, with the option to go down to one province. Brazil by state. Mexico whole and by state.~~ **Discarded with municipalities (2026-12-24).**
3. Historical: the nine combinations before 2000; the three modern ones (year 2000) are dropped because Regions covers them. Names in Spanish.
4. Attribution licences (CC BY, Etalab, DL-DE-BY) are accepted for map data, with visible credit. Flags stay PD/CC0 only.
5. Credit during a match: one small line at the bottom right of the map, above the panel (above the tabs on phones). Pressing it shows data source, licence and changes made. In Discord, once in the message that opens the match; not on round images.
6. ~~Azgaar: a short guide with the steps, no special path.~~ **Discarded with municipalities (2026-12-24).**

Open (historical delivery): credit inside the historical map files travels with the source field handled by the map-source thread; stored colours are generated by the library CLI now. Municipalities questions are closed/discarded.

Risks: license metadata errors (Portugal) and CC BY change/attribution duty; colour crash >1,220 zones; slow conversion >3k zones and tiny/duplicate zones; Cliopatria sparsity and vanishing tiny polities. Unmeasured: real Chrome/Web Worker, historical conversions, remaining whole-country conversions.
