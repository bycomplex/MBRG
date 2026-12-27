# Regional flag catalogue provenance (`flags-regions`)

Regional and subnational flags for the built-in catalogue of the flag picker and library maps (spec 052 T4.9, FR-978,
FR-982, FR-990). The general rules are those of `../flags/PROVENANCE.md` and `../flags-1815/PROVENANCE.md`; this folder is
separate because its rasters cover first-level regions, provinces, states and non-sovereign territories, not one flag per
sovereign country.

## Selection and sources

- Selection: Spain (17 communities, Ceuta, Melilla and 50 provinces, merged where a uniprovincial community and its province
  share the same name, flag and zone), United States (50 states and DC), first-level regions of Germany, Italy, France, the
  United Kingdom (four nations), Portugal, Switzerland, Austria, the Netherlands, Belgium, Poland, Ukraine, Russia, Canada,
  Mexico, Brazil, Argentina, Colombia, Venezuela, Chile, Peru, Australia and Japan as represented by zones/regions of
  `apps/web/public/library/countries/*.json`, and the territories that appear without a flag in the countries-by-region maps.
- Every selected entry was checked against its Wikidata item and its current flag image property `P41`, not merely a
  Commons file name. Where `P41` was absent but the current flag is documented in the Spanish Wikipedia infobox, that file
  is used and recorded in `evidence`; historical P41 statements were not used.
- Second Commons search (2026-12-27): the 182 entries whose original `P41` file was refused by the licence audit were
  searched again by Commons categories and title tokens. 27 were replaced with PD/CC0 files of the same jurisdiction,
  recording in `evidence` the Commons description or page relation used to keep the design (no-coat variants, documented de
  facto flags, vectorisations or parent files, official versions); candidates that were incorrect, historical, proposals,
  logos or another jurisdiction were rejected.
- Attribution pass (2026-12-27, user decision): the catalogue now also accepts plain CC BY and CC BY-SA flags, which ask
  for attribution but not for a non-commercial, no-derivatives or other restricted use. Files whose API summary said
  `Public domain` or `CC0` for an old design while the modern drawing is CC BY / CC BY-SA in its categories or templates
  are included under that CC licence, never as PD/CC0. Everything on the credits page names the author, licence and
  Commons source; the 64 x 42 cells and the atlases that contain CC BY / CC BY-SA cells are distributed under the same
  licence (the rest of the game is not). Direct user uploads still accept only PD, CC0 and own-work CC0.
- Spanish gallery review and P41 restores (2026-12-27, user decision): Spanish entries follow the Commons galleries
  "Flags of provinces of Spain", "Flags of autonomous communities of Spain" and "Flags of municipalities of Spain"
  (official flags with coat where that is the gallery flag; Andalucía and Extremadura stay without coat; six city flags
  used for their provinces; unofficial Lleida; 62 of 62 Spanish jurisdictions). Outside Spain, the P41 file was restored
  for Canada (Manitoba), Colombia (Risaralda, Norte de Santander, Casanare), France (Bourgogne-Franche-Comté, Bretagne,
  Guadeloupe, Pays de la Loire) and Peru (Callao) because its CC BY / CC BY-SA licence now passes the audit; Tabasco's
  P41 File:Flag of Tabasco.svg still fails (User:Heraldry/Attribution) and keeps Mexico stateflags Tabasco.svg. No logo or
  French tricolour was re-added.
- Each entry in `manifest.json` records: `key`, `id` (`region:<ISO3>:<slug>`), `country` (ISO3), `zoneCode` when the entry
  corresponds to a zone key of the library, `name` (Spanish name used by the library), `nameLocal`, `qid` (Wikidata item),
  `evidence`, `source` (Commons file page), `sourceFile`, `sourceSha1`, `sourceTimestamp`, `licence`, `licenceUrl`,
  `attribution`, `sha256` of the committed 64 x 42 PNG, `bytes`, `width` and `height`. `sources.json` holds the complete
  candidate list and the pre-audit omissions.

## Licence audit and preprocessing

- Accepted Wikimedia Commons files: licence summary `Public domain`, `CC0`, plain `CC BY` or `CC BY-SA` (not NC/ND,
  including dual GFDL + CC BY-SA). As in `flags-1815`, the builder also reads all Commons categories and templates of each
  file. A PD/CC0 file carrying CC BY(-SA), GFDL, GPL, OGL, attribution, share-alike, copyrighted, fair use or non-free
  wording is refused; a CC BY / CC BY-SA file carrying NC/ND, GPL, OGL, copyrighted, fair use, non-free or a custom
  attribution restriction is refused. Files whose summary is PD/CC0 but whose tags name a CC BY / CC BY-SA licence are
  accepted under the CC licence found in the tags (plain CC BY preferred, newest version). Uncertain files are left out and
  listed under `omitted` with the reason; no flag is drawn or invented here. A logo is not a flag.
- `node tools/build-map/data/flags-regions/build-catalogue.mjs` queries the Commons API in batches of at most 50 titles, one
  request at a time, respecting `Retry-After`, with a generic User-Agent without user data or the project name. Raw replies
  and downloaded rasters are cached in a temporary folder outside the repository (`os.tmpdir()/flag-regions-data/commons`).
- Each SVG/PNG is rasterised by Commons through the API 640 px thumbnail URL (`iiurlwidth=640`; Commons may return a
  standard larger bucket), then fitted into a 64 x 42 RGBA PNG: contain fit, aspect ratio preserved, transparent padding,
  area-averaged downscale. Eight earlier replacements were rasterised locally from the original Commons file bytes (PNG
  originals directly; SVGs in headless Chrome at 960 px wide); the API metadata and original SHA-1 are unchanged. Cells
  with more than 160 colours are reduced to a 160-colour median-cut palette (most cells have fewer colours and stay
  exact); the committed PNGs are RGBA (`<key>.png`). The generated regional lazy chunk stores each cell as an
  indexed-colour PNG with that palette (and expands it to the RGBA PNG in `loadRegionalFlagCatalogue`); no third-party SVG
  reaches the viewer package.
- Regenerate the viewer and server outputs with `npm run flag-catalogue -w @mbrg/build-map`. That writes
  `apps/web/src/core/flag-catalogue-regions-data.ts` (compact rows reconstructed into `RegionalCatalogueFlag` objects and
  loaded lazily), `apps/web/src/core/flag-catalogue-regions-countries.ts`, `apps/web/public/credits.html` (the static
  attribution page with author, licence, Commons source and the 64 x 42 resize notice), appends the regional raw RGBA
  digests to `packages/shared/src/flag-catalogue-digests.ts` and keeps the world and 1815 data blocks byte-identical.

## Counts by country

| ISO3 | Country / territory | Flags | Omitted |
|---|---|---:|---:|
| ESP | España | 62 | 0 |
| USA | Estados Unidos | 50 | 1 |
| DEU | Alemania | 16 | 0 |
| ITA | Italia | 20 | 0 |
| FRA | Francia | 13 | 5 |
| GBR | Reino Unido | 3 | 1 |
| PRT | Portugal | 2 | 18 |
| CHE | Suiza | 26 | 0 |
| AUT | Austria | 9 | 0 |
| NLD | Países Bajos | 15 | 0 |
| BEL | Bélgica | 2 | 1 |
| POL | Polonia | 16 | 0 |
| UKR | Ucrania | 25 | 0 |
| RUS | Rusia | 85 | 0 |
| CAN | Canadá | 13 | 0 |
| MEX | México | 10 | 22 |
| BRA | Brasil | 27 | 0 |
| ARG | Argentina | 24 | 0 |
| COL | Colombia | 33 | 0 |
| VEN | Venezuela | 25 | 0 |
| CHL | Chile | 15 | 1 |
| PER | Perú | 25 | 1 |
| AUS | Australia | 8 | 3 |
| JPN | Japón | 43 | 4 |
| FRO | Islas Feroe | 1 | 0 |
| IMN | Isla de Man | 1 | 0 |
| GRL | Groenlandia | 1 | 0 |
| ALA | Islas Aland | 1 | 0 |
| JEY | Jersey | 1 | 0 |
| GGY | Guernsey | 1 | 0 |
| GIB | Gibraltar | 1 | 0 |
| PRI | Puerto Rico | 1 | 0 |
| ABW | Aruba | 1 | 0 |
| CUW | Curazao | 1 | 0 |
| AIA | Anguila | 1 | 0 |
| CYM | Islas Caimán | 1 | 0 |
| MSR | Montserrat | 1 | 0 |
| TCA | Islas Turcas y Caicos | 1 | 0 |
| VIR | Islas Vírgenes de EE. UU. | 1 | 0 |
| FLK | Islas Malvinas | 1 | 0 |
| SGS | Islas Georgias del Sur y Sandwich del Sur | 1 | 0 |
| HKG | RAE de Hong Kong (China) | 1 | 0 |
| MAC | Macao | 1 | 0 |
| NCL | Nueva Caledonia | 1 | 0 |
| **Total** | | **587** | **57** |

Licence breakdown of the 587 flags: 407 Public domain, 13 CC0, 167 CC BY / CC BY-SA (15 CC-BY-4.0, 9 CC-BY-2.5,
3 CC-BY-3.0, 73 CC-BY-SA-4.0, 53 CC-BY-SA-3.0, 12 CC-BY-SA-2.5, 2 CC-BY-SA-1.0). All 62 Spanish entries (17 communities,
Ceuta, Melilla and 50 provinces, merged where a uniprovincial community and its province share the same name, flag and
zone) are included: city flags used for the province (Alicante, Cuenca, Girona, Castelló, A Coruña, Zamora), the unofficial
Lleida flag, the Valencian Community flag used for Valencia and the remaining regional flags are stated in each entry's
`evidence`.

## Omitted

Omitted entries have no current official flag in the cited source, no `P41` flag image, are a logo / not a distinct flag, or
still carry a licence this catalogue does not accept (NC/ND, copyrighted, custom attribution restriction, or unknown). The
manifest lists every one with its reason.

- **No official flag / no separate flag / logo or repeated national flag**: Australia 3, Chile 1 (O'Higgins, logo), Francia 5,
  Reino Unido 1 (Irlanda del Norte), México 16, Perú 1 (Lima departamento, logo), Portugal 18 districts.
- **Licence still not accepted**: Bélgica 1 (Flandes, custom attribution), Japón 4 (Hiroshima missing licence; Shiga,
  Tochigi and Niigata marked copyrighted in the U.S.), México 6 (Chihuahua, Durango, Colima, Oaxaca, Guerrero, Querétaro:
  custom attribution), Estados Unidos 1 (Misisipi, Copyrighted free use).

## Tests

- `tools/build-map/test/flags-regions-catalogue.test.ts` verifies the manifest, every raster SHA-256 and 64 x 42 cell,
  licences and canonical licence URLs, the raw RGBA digest accepted by the server, `checkFlagProvenance`, unique ids,
  names, country/zone keys and the size budget.
- `tools/build-map/test/flag-catalogue-data.test.ts` regenerates the regional data, generated credits page, combined
  digests and keeps the world/1815 data and digest blocks byte-identical.
- `apps/web/test/flag-catalogue.test.ts` decodes every regional cell, checks the lazy loader and checks attribution
  metadata and catalogue provenance; `importer-bundle` confirms the regional chunk is not part of the initial page load.

Generated: 2026-12-27.
