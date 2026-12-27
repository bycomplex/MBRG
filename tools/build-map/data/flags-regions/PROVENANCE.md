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
- Every selected entry was checked against its Wikidata item and its current flag image property `P41`, not merely a Commons
  file name. Where `P41` was absent but the current flag is documented in the Spanish Wikipedia infobox or a Commons gallery,
  that file is used and recorded in `evidence`; historical P41 statements were not used.
- Second Commons search (2026-12-27): 27 of the entries whose original file was refused by the licence audit were replaced
  with PD/CC0 or attributed files of the same jurisdiction, recording in `evidence` the Commons description, gallery or page
  relation used to keep the design. Candidates that were incorrect, historical, proposals, logos or another jurisdiction were
  rejected.
- Attribution user templates audited (2026-12-27): `User:Tom-L/attribution` (Flanders) is only an author link and category,
  with no condition, so `File:Flag of Flanders.svg` is accepted as CC0. `User:Heraldry/Attribution` only asks for attribution
  of the author when the file is shared or derived (no NC/ND/share-alike or other restriction): it is accepted with the
  file's real licence, CC-BY-SA-3.0 for the GFDL-self migrated Heraldry files (Chihuahua, Durango, Colima, Oaxaca, Guerrero,
  Aguascalientes, Baja California, Campeche, Coahuila, Hidalgo, Michoacán, Morelos, Nayarit, Nuevo León, Puebla, San Luis
  Potosí, Sinaloa, Tabasco and the gallery states) and Public domain for Querétaro, whose attribution request is shown on
  `credits.html` even though it is PD.
- Gallery pass (2026-12-27): Mexico follows the Commons gallery "Flags of states of Mexico" and each file page note
  ("used by the government ... though not adopted by law" or Category:De facto flags). The 16 omitted states and the five
  attribution files (Chihuahua, Durango, Colima, Oaxaca, Guerrero; Querétaro with its PD attribution row) complete all 32
  Mexican states; every non-official one is marked unofficial/de facto in `evidence`, and files tagged fictitious by Commons
  are kept out when no real use is documented. Tabasco uses its P41 `File:Flag of Tabasco.svg`; Tamaulipas keeps the 2024
  official coat-of-arms flag under the Ley sobre el Escudo y el Himno de Tamaulipas. Portugal's gallery "Flags of districts of
  Portugal" lists municipality flags (the file descriptions say municipality), so its 18 districts stay omitted. In Chile,
  Arica y Parinacota is only the regional government logo with institution name and is now omitted.
- Logos and alternates (2026-12-27): Guadalupe and Países del Loira no longer use their Regional Council logos with text:
  they use the documented local/de facto flags (Unofficial flag of Guadeloupe (local), FOTW/xrmap; Cultural flag of
  Pays-de-la-Loire, CC0, target of Unofficial flag of Pays-de-la-Loire). Occitania uses the official symbol flag
  (`File:Flag of Occitanie.svg` -> `File:Flag of Région Occitanie (symbol only).svg`); Lazio uses the textless version of
  its regional flag; Gran Este, the logos of Hauts-de-France and Île-de-France and the proposed designs of Réunion stay
  omitted. French Guiana uses its local flag adopted by the General Council on 29 January 2010; Mayotte uses the local
  unofficial representative flag (marked unofficial). Niigata uses the PD-ineligible 600x400 PNG, Mississippi the CC0
  255x153 PNG (current 2021 flag); Hiroshima (no machine-readable licence) and Shiga/Tochigi (PD-Japan-organization with
  Category:Works copyrighted in the U.S.) have no other free file on Commons and stay omitted.
- Every entry in `manifest.json` records: `key`, `id` (`region:<ISO3>:<slug>`), `country` (ISO3), `zoneCode` when the entry
  corresponds to a zone key of the library, `name` (Spanish name used by the library), `nameLocal`, `qid` (Wikidata item),
  `evidence`, `source` (Commons file page), `sourceFile`, `sourceSha1`, `sourceTimestamp`, `licence`, `licenceUrl`,
  `attribution`, `attributionRequested` when the Commons page only asks for attribution, `sha256` of the committed 64 x 42
  PNG, `bytes`, `width` and `height`. `sources.json` holds the complete candidate list and the pre-audit omissions.

## Licence audit and preprocessing

- Accepted Wikimedia Commons files: licence summary `Public domain`, `CC0`, plain `CC BY` or `CC BY-SA` (not NC/ND,
  including dual GFDL + CC BY-SA). As in `flags-1815`, the builder also reads every category and template of each file. A
  PD/CC0 file carrying CC BY(-SA), GFDL, GPL, OGL, attribution, share-alike, copyrighted, fair use or non-free wording is
  refused, except the two audited attribution templates above; a CC BY / CC BY-SA file carrying NC/ND, GPL, OGL,
  copyrighted, fair use, non-free or a custom attribution restriction is refused. Files whose summary is PD/CC0 but whose
  tags name a CC BY / CC BY-SA licence are accepted under the CC licence found in the tags (plain CC BY preferred, newest
  version). Uncertain files are left out and listed under `omitted` with the reason; no flag is drawn or invented here. A
  logo with an institution name is not a flag; non-official flags are accepted only when real use is documented and they
  are explicitly marked as unofficial/de facto in `evidence`.
- `node tools/build-map/data/flags-regions/build-catalogue.mjs` queries the Commons API in batches of at most 50 titles, one
  request at a time, respecting `Retry-After`, with a generic User-Agent without user data or the project name. Raw replies
  and downloaded rasters are cached in a temporary folder outside the repository (`os.tmpdir()/flag-regions-data/commons`).
- Each SVG/PNG is rasterised by Commons through the API 640 px thumbnail URL (`iiurlwidth=640`; Commons may return a
  standard larger bucket), then fitted into a 64 x 42 RGBA PNG: contain fit, aspect ratio preserved, transparent padding,
  area-averaged downscale. Cells with more than 160 colours are reduced to a 160-colour median-cut palette (most cells
  have fewer colours and stay exact); the committed PNGs are RGBA (`<key>.png`). The generated per-country regional modules
  store each cell as an indexed-colour PNG with that palette (expanded back to an RGBA PNG by the viewer loader); no
  third-party SVG reaches the viewer package.
- Regenerate the viewer and server outputs with `npm run flag-catalogue -w @mbrg/build-map`. That writes one lazy module
  per country under `apps/web/src/core/flag-catalogue-regions/`, the generated loader map and country list,
  `apps/web/public/credits.html` (attribution flags, including the PD Querétaro attribution row), and appends the regional
  raw RGBA digests to `packages/shared/src/flag-catalogue-digests.ts`; the world and 1815 data and digest blocks stay
  byte-identical.

## Counts by country

| ISO3 | Country / territory | Flags | Omitted |
|---|---|---:|---:|
| ESP | España | 62 | 0 |
| USA | Estados Unidos | 51 | 0 |
| DEU | Alemania | 16 | 0 |
| ITA | Italia | 20 | 0 |
| FRA | Francia | 14 | 4 |
| GBR | Reino Unido | 3 | 1 |
| PRT | Portugal | 2 | 18 |
| CHE | Suiza | 26 | 0 |
| AUT | Austria | 9 | 0 |
| NLD | Países Bajos | 15 | 0 |
| BEL | Bélgica | 3 | 0 |
| POL | Polonia | 16 | 0 |
| UKR | Ucrania | 25 | 0 |
| RUS | Rusia | 85 | 0 |
| CAN | Canadá | 13 | 0 |
| MEX | México | 32 | 0 |
| BRA | Brasil | 27 | 0 |
| ARG | Argentina | 24 | 0 |
| COL | Colombia | 33 | 0 |
| VEN | Venezuela | 25 | 0 |
| CHL | Chile | 14 | 2 |
| PER | Perú | 25 | 1 |
| AUS | Australia | 8 | 3 |
| JPN | Japón | 44 | 3 |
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
| **Total** | | **612** | **32** |

Licence breakdown of the 612 flags: 412 Public domain, 9 CC-BY-2.5, 4 CC-BY-3.0, 14 CC-BY-4.0, 2 CC-BY-SA-1.0, 12 CC-BY-SA-2.5, 73 CC-BY-SA-3.0, 70 CC-BY-SA-4.0, 16 CC0. Attribution entries on `credits.html`: 185 (184 CC BY / CC BY-SA and 1 public-domain attribution request).

## Omitted

Omitted regions have no current official flag in the cited source, no `P41` flag image, no distinct documented flag in
use, or a file refused by the licence audit.

- **Francia (FRA)**: Altos de Francia (regional logo with institution name (Région Hauts-de-France), not a flag (reviewed 2026-12-27); Commons gallery lists no official flag); Isla de Francia (regional logo with institution name (Région Île-de-France), not a flag (reviewed 2026-12-27); Commons gallery lists no official flag); Reunión (no distinct official or documented-in-use regional flag; Commons gallery lists only proposed designs (VAR/ARF), not adopted (reviewed 2026-12-27)); Gran Este (regional logo with text (La Région Grand Est), not a flag (reviewed 2026-12-27); Commons gallery lists no official flag, only logo or proposed designs).
- **Reino Unido (GBR)**: Irlanda del Norte (no current official flag since 1972 (no P41 on Wikidata)).
- **Portugal (PRT)**: Aveiro (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Beja (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Braga (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Braganza (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Castelo Branco (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Coímbra (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Évora (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Faro (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Guarda (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Leiría (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Lisboa (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Oporto (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Portalegre (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Santarém (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Setúbal (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Viana do Castelo (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Vila Real (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)); Viseu (no official district flag (no P41 on Wikidata); Commons gallery Flags of districts of Portugal lists municipality flags (the file descriptions say municipality), not documented district flags (reviewed 2026-12-27)).
- **Chile (CHL)**: O'Higgins (logo, not a flag (reviewed on the review sheet)); Arica y Parinacota (regional government logo with institution name (GOBIERNO REGIONAL / ARICA Y PARINACOTA), not a flag (reviewed 2026-12-27); other Commons file is an undocumented textless derivative).
- **Perú (PER)**: Lima (departamento) (logo, not a flag (reviewed on the review sheet)).
- **Australia (AUS)**: Isla de Lord Howe (no separate official flag (no P41 on Wikidata)); Isla Macquarie (no separate official flag (no P41 on Wikidata)); Territorio de Jervis Bay (no separate official flag (no P41 on Wikidata)).
- **Japón (JPN)**: Hiroshima (no machine-readable licence on Commons (none of Public domain, CC0, CC BY or CC BY-SA)); Shiga (also carries a non-PD/CC0 licence (Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S.)); Tochigi (also carries a non-PD/CC0 licence (Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S.)).

## Tests

- `tools/build-map/test/flags-regions-catalogue.test.ts` verifies the manifest, every raster SHA-256 and 64 x 42 cell, the
  raw RGBA digest accepted by the server, `checkFlagProvenance`, unique ids, names, country/zone keys, the audited
  attribution/gallery decisions and the size budget.
- `tools/build-map/test/flag-catalogue-data.test.ts` regenerates the regional data, combined digests and credits, and keeps
  the world/1815 data and digest blocks byte-identical.
- `apps/web/test/flag-catalogue.test.ts` decodes every regional cell and checks the per-country lazy loader;
  `import-library-flags`, `import-flags-ui` and `flag-catalogue-retry` cover the viewer loading/retry/race paths;
  `importer-bundle` confirms that no regional module is part of the initial page load.

Generated: 2026-12-27.
