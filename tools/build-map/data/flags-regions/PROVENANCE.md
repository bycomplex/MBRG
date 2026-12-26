# Regional flag catalogue provenance (`flags-regions`)

Regional and subnational flags for the built-in catalogue of the flag picker (spec 052 T4.9, FR-978, FR-982). The general
rules are those of `../flags/PROVENANCE.md` and `../flags-1815/PROVENANCE.md`; this folder is separate because its rasters
cover first-level regions, provinces, states and non-sovereign territories, not one flag per sovereign country.

## Selection and sources

- Selection: Spain (17 communities, Ceuta, Melilla and 50 provinces, merged where a uniprovincial community and its province share
  the same name, flag and zone), United States (50 states and DC), first-level regions of Germany, Italy, France, the United
  Kingdom (four nations), Portugal, Switzerland, Austria, the Netherlands, Belgium, Poland, Ukraine, Russia, Canada, Mexico,
  Brazil, Argentina, Colombia, Venezuela, Chile, Peru, Australia and Japan as represented by zones/regions of
  `apps/web/public/library/countries/*.json`, and the territories that appear without a flag in the countries-by-region maps.
- Every selected entry was checked against its Wikidata item and its current flag image property `P41`, not merely a Commons
  file name. Where `P41` was absent but the current flag is documented in the Spanish Wikipedia infobox, that file is used and
  recorded in `evidence` (Alicante and Las Palmas provinces, Grand Est, Tamaulipas, Distrito Capital/Caracas); Jujuy uses the
  article flag rather than the unofficial P41 vector. Historical P41 statements were not used (for example Madrid province until
  1983, old flags of Buryatia and Mordovia, the old flag of Pays de la Loire and the old flag of Lleida).
- Second Commons search (2026-12-27): the 182 entries whose original `P41` file was refused by the licence audit were searched
  again by Commons categories and title tokens. 27 were replaced with PD/CC0 files of the same jurisdiction, recording in
  `evidence` the Commons description or page relation used to keep the design (no-coat variants of the same flag, documented
  de facto flags, vectorisations or parent files, official versions); candidates that were incorrect, historical, proposals,
  logos or another jurisdiction were rejected. Replacements: Argentina, Canada (1 each), Colombia (3), Spain (17), France (4),
  Mexico (1), Peru (1). The rest of the 182 stay omitted with their licence reason.
- Each entry in `manifest.json` records: `key`, `id` (`region:<ISO3>:<slug>`), `country` (ISO3), `zoneCode` when the entry
  corresponds to a zone key of the library, `name` (Spanish name used by the library), `nameLocal`, `qid` (Wikidata item),
  `evidence`, `source` (Commons file page), `sourceFile`, `sourceSha1`, `sourceTimestamp`, `licence`, `licenceUrl`,
  `attribution`, `sha256` of the committed 64 x 42 PNG, `bytes`, `width` and `height`. `sources.json` holds the complete
  candidate list and the pre-audit omissions.

## Licence audit and preprocessing

- Only Wikimedia Commons files whose API licence summary is `Public domain` or `CC0` are accepted. As in `flags-1815`, the
  builder also reads all Commons categories and templates of each file and refuses any file that carries CC BY(-SA), GFDL,
  GPL, OGL, attribution, share-alike, copyrighted, fair use or non-free wording. Uncertain files are left out and listed
  under `omitted` with the reason; no flag is drawn or invented here. A logo is not a flag.
- `node tools/build-map/data/flags-regions/build-catalogue.mjs` queries the Commons API in batches of at most 50 titles, one
  request at a time, respecting `Retry-After`, with a generic User-Agent without user data or the project name. Raw replies
  and downloaded rasters are cached in a temporary folder outside the repository (`os.tmpdir()/flag-regions-data/commons`).
- Each SVG/PNG is rasterised by Commons through the API 640 px thumbnail URL (`iiurlwidth=640`; Commons may return a
  standard larger bucket), then fitted into a 64 x 42 RGBA PNG: contain fit, aspect ratio preserved, transparent padding,
  area-averaged downscale. Eight replacements whose thumbnail downloads were rate-limited by Wikimedia (`esp-pontevedra,
  esp-segovia, fra-borgona-franco-condado, fra-bretana, fra-guadalupe, fra-paises-del-loira, mex-tabasco, per-callao`) were
  rasterised locally from the original Commons file bytes (PNG originals directly; SVGs in headless Chrome at 960 px wide)
  and then fitted by the same builder routine; the API metadata and original SHA-1 are unchanged. Cells with more than 160 colours are
  reduced to a 160-colour median-cut palette (most cells have fewer colours and stay exact); the committed PNGs are RGBA
  (`<key>.png`). The generated regional lazy chunk stores each cell as an indexed-colour PNG with that palette (and expands
  it to the RGBA PNG in `loadRegionalFlagCatalogue`), which keeps the chunk under the 600 KB uncompressed budget without
  touching the cell bytes the shared decoder and digest use. No third-party SVG reaches the viewer package.
- Regenerate the viewer and server outputs with `npm run flag-catalogue -w @mbrg/build-map`. The new regional data lives in
  `apps/web/src/core/flag-catalogue-regions-data.ts` (compact rows reconstructed into `RegionalCatalogueFlag` objects and loaded
  lazily by `loadRegionalFlagCatalogue` in `apps/web/src/core/flag-catalogue.ts`, which expands the indexed PNG cells to
  RGBA PNG) and its raw RGBA digests are appended to
  `packages/shared/src/flag-catalogue-digests.ts`; the world and 1815 data blocks stay byte-identical.

## Counts by country

| ISO3 | Country / territory | Flags | Omitted |
|---|---|---:|---:|
| ESP | España | 28 | 34 |
| USA | Estados Unidos | 50 | 1 |
| DEU | Alemania | 15 | 1 |
| ITA | Italia | 15 | 5 |
| FRA | Francia | 10 | 8 |
| GBR | Reino Unido | 3 | 1 |
| PRT | Portugal | 1 | 19 |
| CHE | Suiza | 26 | 0 |
| AUT | Austria | 9 | 0 |
| NLD | Países Bajos | 13 | 2 |
| BEL | Bélgica | 2 | 1 |
| POL | Polonia | 7 | 9 |
| UKR | Ucrania | 18 | 7 |
| RUS | Rusia | 68 | 17 |
| CAN | Canadá | 13 | 0 |
| MEX | México | 7 | 25 |
| BRA | Brasil | 20 | 7 |
| ARG | Argentina | 10 | 14 |
| COL | Colombia | 26 | 7 |
| VEN | Venezuela | 16 | 9 |
| CHL | Chile | 4 | 12 |
| PER | Perú | 10 | 16 |
| AUS | Australia | 5 | 6 |
| JPN | Japón | 42 | 5 |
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
| **Total** | | **438** | **206** |

## Omitted

Omitted regions have no current official flag in the cited source, no `P41` flag image, or a file refused by the licence audit.

- **España (ESP)**: Castellón (no official provincial flag (es.wikipedia article bandera=no; no P41)); La Coruña (no official or unofficial provincial flag (es.wikipedia article; no P41)); Lérida (no official provincial flag (es.wikipedia article bandera=no; P41 is the old historical flag)); Santa Cruz de Tenerife (no official provincial flag identified (no P41; article has no flag)); Valencia (no official provincial flag (es.wikipedia article bandera=no; no P41)); Zamora (no official provincial flag (es.wikipedia article; no P41 on Wikidata)); Castilla y León (licence "CC BY 3.0" is not Public domain or CC0); País Vasco (licence "CC BY-SA 2.5" is not Public domain or CC0); Albacete (licence "CC BY-SA 4.0" is not Public domain or CC0); Alicante (licence "CC BY-SA 4.0" is not Public domain or CC0); Ávila (licence "CC BY-SA 4.0" is not Public domain or CC0); Badajoz (licence "CC BY-SA 3.0" is not Public domain or CC0); Cádiz (licence "CC BY-SA 4.0" is not Public domain or CC0); Ciudad Real (licence "CC BY-SA 4.0" is not Public domain or CC0); Córdoba (licence "CC BY-SA 3.0" is not Public domain or CC0); Cuenca (licence "CC BY-SA 4.0" is not Public domain or CC0); Gerona (licence "CC BY-SA 3.0" is not Public domain or CC0); Granada (licence "CC BY-SA 3.0" is not Public domain or CC0); Guipúzcoa (licence "CC BY-SA 4.0" is not Public domain or CC0); Huelva (licence "CC BY-SA 3.0" is not Public domain or CC0); Huesca (licence "CC BY-SA 3.0" is not Public domain or CC0); Jaén (licence "CC BY 2.5" is not Public domain or CC0); Málaga (licence "CC BY-SA 4.0" is not Public domain or CC0); Melilla (licence "CC BY-SA 3.0" is not Public domain or CC0); Orense (licence "CC BY-SA 3.0" is not Public domain or CC0); Salamanca (licence "CC BY-SA 3.0" is not Public domain or CC0); Sevilla (licence "CC BY-SA 4.0" is not Public domain or CC0); Soria (licence "CC BY-SA 4.0" is not Public domain or CC0); Tarragona (licence "CC BY-SA 3.0" is not Public domain or CC0); Teruel (licence "CC BY-SA 4.0" is not Public domain or CC0); Toledo (licence "CC BY-SA 3.0" is not Public domain or CC0); Valladolid (licence "CC BY-SA 3.0" is not Public domain or CC0); Vizcaya (licence "CC BY-SA 4.0" is not Public domain or CC0); Zaragoza (licence "CC BY-SA 4.0" is not Public domain or CC0).
- **Estados Unidos (USA)**: Misisipi (licence "Copyrighted free use" is not Public domain or CC0).
- **Alemania (DEU)**: Baviera (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)).
- **Italia (ITA)**: Apulia (licence "CC BY-SA 3.0" is not Public domain or CC0); Cerdeña (licence "CC BY-SA 3.0" is not Public domain or CC0); Emilia-Romaña (licence "CC BY-SA 4.0" is not Public domain or CC0); Toscana (licence "CC BY-SA 3.0" is not Public domain or CC0); Véneto (licence "CC BY-SA 3.0" is not Public domain or CC0).
- **Francia (FRA)**: Altos de Francia (logo, not a flag (reviewed on the review sheet)); Guayana Francesa (French tricolour, not a distinct regional flag (reviewed on the review sheet)); Isla de Francia (logo, not a flag (reviewed on the review sheet)); Mayotte (logo, not a flag (reviewed on the review sheet)); Reunión (French tricolour, not a distinct regional flag (reviewed on the review sheet)); Gran Este (licence "CC BY 4.0" is not Public domain or CC0); Occitania (licence "CC BY-SA 4.0" is not Public domain or CC0); Provenza-Alpes-Costa Azul (licence "CC BY-SA 3.0" is not Public domain or CC0).
- **Reino Unido (GBR)**: Irlanda del Norte (no current official flag since 1972 (no P41 on Wikidata)).
- **Portugal (PRT)**: Aveiro (Portuguese district has no official flag (no P41 on Wikidata)); Beja (Portuguese district has no official flag (no P41 on Wikidata)); Braga (Portuguese district has no official flag (no P41 on Wikidata)); Braganza (Portuguese district has no official flag (no P41 on Wikidata)); Castelo Branco (Portuguese district has no official flag (no P41 on Wikidata)); Coímbra (Portuguese district has no official flag (no P41 on Wikidata)); Évora (Portuguese district has no official flag (no P41 on Wikidata)); Faro (Portuguese district has no official flag (no P41 on Wikidata)); Guarda (Portuguese district has no official flag (no P41 on Wikidata)); Leiría (Portuguese district has no official flag (no P41 on Wikidata)); Lisboa (Portuguese district has no official flag (no P41 on Wikidata)); Oporto (Portuguese district has no official flag (no P41 on Wikidata)); Portalegre (Portuguese district has no official flag (no P41 on Wikidata)); Santarém (Portuguese district has no official flag (no P41 on Wikidata)); Setúbal (Portuguese district has no official flag (no P41 on Wikidata)); Viana do Castelo (Portuguese district has no official flag (no P41 on Wikidata)); Vila Real (Portuguese district has no official flag (no P41 on Wikidata)); Viseu (Portuguese district has no official flag (no P41 on Wikidata)); Madeira (licence "CC BY-SA 1.0" is not Public domain or CC0).
- **Países Bajos (NLD)**: Saba (licence "CC BY-SA 3.0" is not Public domain or CC0); San Eustaquio (licence "CC BY-SA 4.0" is not Public domain or CC0).
- **Bélgica (BEL)**: Flandes (also carries a non-PD/CC0 licence (User:Tom-L/attribution, User:Tom-L/attribution)).
- **Polonia (POL)**: Voivodato de Varmia y Masuria (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Voivodato de Pomerania (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Voivodato de Baja Silesia (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Voivodato de Pomerania Occidental (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Voivodato de Gran Polonia (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Voivodato de Łódź (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0)); Voivodato de Mazovia (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Voivodato de Santa Cruz (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Lublin (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)).
- **Ucrania (UKR)**: Rivne (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Chernivtsi (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Jmelnitski (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Odesa (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Sumy (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Lugansk (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Jersón (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)).
- **Rusia (RUS)**: Chukotka (licence "CC BY-SA 3.0" is not Public domain or CC0); Múrmansk (licence "CC BY-SA 4.0" is not Public domain or CC0); Nóvgorod (licence "CC BY-SA 4.0" is not Public domain or CC0); Pskov (licence "CC BY-SA 4.0" is not Public domain or CC0); San Petersburgo (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Kaluga (licence "CC BY-SA 4.0" is not Public domain or CC0); Rostov (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Bélgorod (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Penza (licence "CC BY-SA 4.0" is not Public domain or CC0); Vorónezh (licence "CC BY-SA 4.0" is not Public domain or CC0); Komi (licence "CC BY-SA 4.0" is not Public domain or CC0); Altái (territorio) (licence "CC BY-SA 3.0" is not Public domain or CC0); Kémerovo (licence "CC BY-SA 4.0" is not Public domain or CC0); Amur (licence "CC BY-SA 4.0" is not Public domain or CC0); Óblast Autónomo Hebreo (also carries a non-PD/CC0 licence (Category:CC-BY-SA-1.0, Category:Files tagged CC-by-sa-old, Category:CC-BY-SA-1.0, Category:Files tagged CC-by-sa-old)); Jabárovsk (licence "CC BY-SA 4.0" is not Public domain or CC0); Sebastopol (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)).
- **México (MEX)**: Aguascalientes (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Baja California (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Campeche (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Chiapas (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Coahuila de Zaragoza (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Estado de México (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Hidalgo (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Michoacán (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Morelos (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Nayarit (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Nuevo León (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Puebla (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); San Luis Potosí (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Sinaloa (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Sonora (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Zacatecas (no official state flag identified (no P41 on Wikidata; es.wikipedia article has no flag)); Chihuahua (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)); Durango (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)); Colima (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)); Oaxaca (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)); Guanajuato (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Guerrero (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)); Querétaro (also carries a non-PD/CC0 licence (User:Heraldry/Attribution, User:Heraldry/Attribution)); Estado de Veracruz (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Yucatán (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)).
- **Brasil (BRA)**: Estado de São Paulo (also carries a non-PD/CC0 licence (Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-SA-2.5)); Río Grande del Sur (also carries a non-PD/CC0 licence (Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5)); Paraná (also carries a non-PD/CC0 licence (Category:CC-BY-2.5, Category:CC-BY-SA-2.5, Category:CC-BY-2.5, Category:CC-BY-SA-2.5)); Ceará (also carries a non-PD/CC0 licence (Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5)); Alagoas (also carries a non-PD/CC0 licence (Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5)); Estado de Río de Janeiro (also carries a non-PD/CC0 licence (Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5)); Río Grande del Norte (also carries a non-PD/CC0 licence (Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5, Category:CC-BY-2.5)).
- **Argentina (ARG)**: Santa Cruz (licence "CC BY 4.0" is not Public domain or CC0); Chubut (licence "CC BY 4.0" is not Public domain or CC0); Mendoza (also carries a non-PD/CC0 licence (Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0)); Neuquén (licence "CC BY 4.0" is not Public domain or CC0); Buenos Aires (also carries a non-PD/CC0 licence (Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0)); La Pampa (licence "CC BY 4.0" is not Public domain or CC0); Río Negro (licence "CC BY 4.0" is not Public domain or CC0); Córdoba (licence "CC BY 4.0" is not Public domain or CC0); Catamarca (licence "CC BY 4.0" is not Public domain or CC0); Salta (licence "CC BY 4.0" is not Public domain or CC0); Chaco (licence "CC BY 4.0" is not Public domain or CC0); Formosa (licence "CC BY 4.0" is not Public domain or CC0); Corrientes (also carries a non-PD/CC0 licence (Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0)); Buenos Aires (ciudad) (licence "CC BY 2.5 ar" is not Public domain or CC0).
- **Colombia (COL)**: Amazonas (licence "CC BY-SA 4.0" is not Public domain or CC0); Cundinamarca (licence "CC BY-SA 4.0" is not Public domain or CC0); Caquetá (licence "CC BY-SA 3.0" is not Public domain or CC0); Magdalena (licence "CC BY-SA 3.0" is not Public domain or CC0); Sucre (licence "CC BY-SA 3.0" is not Public domain or CC0); Guaviare (licence "CC BY-SA 4.0" is not Public domain or CC0); Vaupés (licence "CC BY-SA 3.0" is not Public domain or CC0).
- **Venezuela (VEN)**: Falcón (licence "CC BY-SA 3.0" is not Public domain or CC0); Barinas (licence "CC BY-SA 3.0" is not Public domain or CC0); Bolívar (licence "CC BY-SA 3.0" is not Public domain or CC0); Estado Vargas (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0-migrated, Category:GFDL, Category:CC-BY-SA-3.0-migrated, Category:GFDL)); Capital (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Dependencias Federales (licence "CC BY 3.0" is not Public domain or CC0); Guárico (licence "CC BY-SA 4.0" is not Public domain or CC0); Monagas (licence "CC BY-SA 4.0" is not Public domain or CC0); Miranda (licence "CC BY-SA 3.0" is not Public domain or CC0).
- **Chile (CHL)**: O'Higgins (logo, not a flag (reviewed on the review sheet)); Ñuble (licence "CC BY-SA 4.0" is not Public domain or CC0); Magallanes y de la Antártica Chilena (licence "CC BY-SA 3.0" is not Public domain or CC0); Arica y Parinacota (licence "CC BY-SA 4.0" is not Public domain or CC0); Antofagasta (licence "CC BY-SA 4.0" is not Public domain or CC0); Santiago (licence "CC BY-SA 4.0" is not Public domain or CC0); Valparaíso (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:GFDL, Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:GFDL)); La Araucanía (licence "CC BY-SA 4.0" is not Public domain or CC0); Los Ríos (licence "CC BY-SA 4.0" is not Public domain or CC0); Biobío (licence "CC BY-SA 4.0" is not Public domain or CC0); Los Lagos (licence "CC BY-SA 4.0" is not Public domain or CC0); Maule (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:GFDL, Category:CC-BY-SA-4.0,3.0,2.5,2.0,1.0, Category:GFDL)).
- **Perú (PER)**: Lima (departamento) (logo, not a flag (reviewed on the review sheet)); Piura (licence "CC BY-SA 4.0" is not Public domain or CC0); Tumbes (licence "CC BY-SA 4.0" is not Public domain or CC0); Apurímac (licence "CC BY-SA 4.0" is not Public domain or CC0); Arequipa (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:GFDL, Category:CC-BY-SA-3.0, Category:GFDL)); Cusco (licence "CC BY-SA 4.0" is not Public domain or CC0); Puno (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Moquegua (licence "CC BY-SA 4.0" is not Public domain or CC0); Tacna (also carries a non-PD/CC0 licence (Category:CC-BY-SA-3.0, Category:CC-BY-SA-3.0, Category:CC-BY-SA-3.0, Category:CC-BY-SA-3.0)); La Libertad (also carries a non-PD/CC0 licence (Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0, Category:CC-BY-4.0)); Ucayali (licence "CC BY-SA 4.0" is not Public domain or CC0); Amazonas (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Ayacucho (licence "CC BY-SA 3.0" is not Public domain or CC0); Lima (distrito capital) (licence "CC BY 3.0" is not Public domain or CC0); Huancavelica (licence "CC BY-SA 4.0" is not Public domain or CC0); Junín (licence "CC BY-SA 4.0" is not Public domain or CC0).
- **Australia (AUS)**: Isla de Lord Howe (no separate official flag (no P41 on Wikidata)); Isla Macquarie (no separate official flag (no P41 on Wikidata)); Territorio de Jervis Bay (no separate official flag (no P41 on Wikidata)); Nueva Gales del Sur (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:GFDL, Category:CC-BY-SA-4.0, Category:GFDL)); Victoria (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)); Queensland (also carries a non-PD/CC0 licence (Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0, Category:CC-BY-SA-4.0)).
- **Japón (JPN)**: Hiroshima (licence "" is not Public domain or CC0); Kagawa (licence "CC BY-SA 3.0" is not Public domain or CC0); Shiga (also carries a non-PD/CC0 licence (Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S.)); Tochigi (also carries a non-PD/CC0 licence (Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S.)); Niigata (also carries a non-PD/CC0 licence (Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S., Category:Works copyrighted in the U.S.)).

## Tests

- `tools/build-map/test/flags-regions-catalogue.test.ts` verifies the manifest, every raster SHA-256 and 64 x 42 cell, the
  raw RGBA digest accepted by the server, `checkFlagProvenance`, unique ids, names, country/zone keys and the size budget.
- `tools/build-map/test/flag-catalogue-data.test.ts` regenerates the regional data, combined digests and keeps the world/1815
  data and digest blocks byte-identical.
- `apps/web/test/flag-catalogue.test.ts` decodes every regional cell and checks the lazy loader; `importer-bundle` confirms
  that the regional chunk is not part of the initial page load.

Generated: 2026-12-26.
