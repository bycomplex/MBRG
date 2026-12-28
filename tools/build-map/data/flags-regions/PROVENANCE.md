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
- Additional countries (2026-12-27): newly covered countries come only from Wikidata rows with an ISO 3166-2 code
  and a current P41 flag image (items without a P576 dissolution date) that match a library country zone or region by
  name within the same country. Of 981 matching rows, 24 ambiguous groups (a row matching several targets or several
  rows matching one target) and the rejected licence/logo/coat/historical rows go to the omitted list, never the
  catalogue. After the visual review of five continent sheets (world-africa, world-america, world-asia, world-europa,
  world-oceania) 894 flags in 73 new countries remain (1506 flags, 143 omitted, 117 countries in total). The review
  removed logos and wordmark flags (Denmark regions, Bahrain governorates, South Korea and Taiwan provinces, Gombe,
  Borno, Kano, Niger, Sarangani), coat-of-arms-only files (Cape Verde Sal, Egypt Beni Suef), historical/proposed/
  fictitious files and repeated national flags, and moved the identical Ajman/Dubai flag to the ambiguous omitted list.
  Low resolution GIF/JPG flags were rasterised from 500 px thumb.wikimedia.org thumbnails and converted to PNG locally
  with headless Chrome before the builder fitted them (the converted PNGs are in the temporary raster cache).
- Every entry in `manifest.json` records: `key`, `id` (`region:<ISO3>:<slug>`), `country` (ISO3), `zoneCode` when the entry
  corresponds to a zone key of the library, `name` (Spanish name used by the library), `nameLocal`, `qid` (Wikidata item),
  `evidence`, `source` (Commons file page), `sourceFile`, `sourceSha1`, `sourceTimestamp`, `licence`, `licenceUrl`,
  `attribution`, `attributionRequested` when the Commons page only asks for attribution, `sha256` of the committed 64 x 42
  PNG, `bytes`, `width` and `height`. `sources.json` holds the complete candidate list and the pre-audit omissions.
- `names-en.json` holds the English name of every entry and country (hand-reviewed): the `name_en` of its Natural Earth
  zone (public domain), written by hand where there is no zone or the source label is unclear or repeated.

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
| ALB | Albania | 10 | 0 |
| ARE | Emiratos Árabes Unidos | 3 | 3 |
| ARM | Armenia | 1 | 0 |
| AZE | Azerbaiyán | 1 | 0 |
| BIH | Bosnia y Herzegovina | 9 | 2 |
| BLR | Bielorrusia | 5 | 2 |
| BOL | Bolivia | 9 | 0 |
| BWA | Botsuana | 2 | 0 |
| COD | República Democrática del Congo | 1 | 0 |
| CPV | Cabo Verde | 11 | 2 |
| CRI | Costa Rica | 6 | 1 |
| CZE | Chequia | 14 | 0 |
| DOM | República Dominicana | 1 | 0 |
| ECU | Ecuador | 23 | 0 |
| EGY | Egipto | 21 | 1 |
| EST | Estonia | 14 | 1 |
| ETH | Etiopía | 10 | 0 |
| FIN | Finlandia | 15 | 0 |
| FSM | Micronesia | 3 | 0 |
| GAB | Gabón | 1 | 0 |
| GEO | Georgia | 2 | 0 |
| GHA | Ghana | 2 | 3 |
| GMB | Gambia | 1 | 0 |
| GNB | Guinea-Bisáu | 1 | 0 |
| GTM | Guatemala | 16 | 1 |
| HND | Honduras | 9 | 0 |
| HRV | Croacia | 18 | 1 |
| HUN | Hungría | 41 | 1 |
| IDN | Indonesia | 28 | 0 |
| IND | India | 1 | 0 |
| KAZ | Kazajistán | 2 | 1 |
| KGZ | Kirguistán | 7 | 1 |
| LBR | Liberia | 15 | 0 |
| LIE | Liechtenstein | 11 | 0 |
| LKA | Sri Lanka | 5 | 0 |
| LTU | Lituania | 6 | 4 |
| LVA | Letonia | 11 | 5 |
| MDA | Moldavia | 30 | 0 |
| MKD | Macedonia del Norte | 64 | 7 |
| MLT | Malta | 63 | 4 |
| MMR | Myanmar (Birmania) | 13 | 0 |
| MNE | Montenegro | 16 | 0 |
| MNG | Mongolia | 20 | 2 |
| MOZ | Mozambique | 4 | 0 |
| MUS | Mauricio | 1 | 0 |
| MYS | Malasia | 16 | 0 |
| NGA | Nigeria | 9 | 5 |
| NIC | Nicaragua | 14 | 0 |
| NOR | Noruega | 10 | 1 |
| NZL | Nueva Zelanda | 3 | 0 |
| PAK | Pakistán | 5 | 0 |
| PAN | Panamá | 9 | 1 |
| PHL | Filipinas | 52 | 1 |
| PLW | Palaos | 15 | 0 |
| PNG | Papúa Nueva Guinea | 18 | 0 |
| PRY | Paraguay | 18 | 0 |
| ROU | Rumanía | 9 | 0 |
| SDN | Sudán | 5 | 3 |
| SDS | Sudán del Sur | 9 | 1 |
| SLB | Islas Salomón | 10 | 0 |
| SLV | El Salvador | 11 | 0 |
| SMR | San Marino | 9 | 0 |
| SUR | Surinam | 1 | 0 |
| SVK | Eslovaquia | 8 | 0 |
| SVN | Eslovenia | 9 | 0 |
| SWE | Suecia | 14 | 0 |
| THA | Tailandia | 64 | 1 |
| TTO | Trinidad y Tobago | 2 | 0 |
| UMI | Islas menores alejadas de EE. UU. | 1 | 1 |
| URY | Uruguay | 17 | 0 |
| UZB | Uzbekistán | 1 | 0 |
| VUT | Vanuatu | 6 | 0 |
| ZAF | Sudáfrica | 2 | 4 |
| TWN | Taiwán | 0 | 19 |
| MAR | Marruecos | 0 | 1 |
| BHS | Bahamas | 0 | 1 |
| LCA | Santa Lucía | 0 | 1 |
| AND | Andorra | 0 | 3 |
| KEN | Kenia | 0 | 1 |
| UGA | Uganda | 0 | 1 |
| ISL | Islandia | 0 | 1 |
| BHR | Baréin | 0 | 4 |
| DNK | Dinamarca | 0 | 5 |
| KOR | Corea del Sur | 0 | 14 |
| **Total** | | **1506** | **143** |

Licence breakdown of the 1506 flags: 853 Public domain, 9 CC-BY-2.5, 7 CC-BY-3.0, 15 CC-BY-4.0, 2 CC-BY-SA-1.0, 55 CC-BY-SA-2.5, 290 CC-BY-SA-3.0, 208 CC-BY-SA-4.0, 67 CC0. Attribution entries on `credits.html`: 587 (586 CC BY / CC BY-SA and 1 public-domain attribution request).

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
- **Emiratos Árabes Unidos (ARE)**: Fuyaira (rejected Fuyaira: historical/fictional category); Ajman (ambiguous: Ajman and Dubai use the same flag image (identical cell), so both stay out of the catalogue (2026-12-27)); Dubái (ambiguous: Ajman and Dubai use the same flag image (identical cell), so both stay out of the catalogue (2026-12-27)).
- **Bosnia y Herzegovina (BIH)**: Brčko (rejected Brčko: repeated national flag; national flag category); Herzegovina Occidental (rejected Herzegovina Occidental: historical/fictional category).
- **Bielorrusia (BLR)**: Provincia de Minsk (ambiguous: one Wikidata row (BY-MI Provincia de Minsk, Flag of Minsk Voblast.svg) matches several library targets (zone Minsk (municipio); zone Minsk (región))); Minsk (ambiguous: one Wikidata row (BY-HM Minsk, Flag of Minsk, Belarus.svg) matches several library targets (zone Minsk (municipio); zone Minsk (región))).
- **Cabo Verde (CPV)**: Mosteiros (rejected Mosteiros: historical/fictional category); Sal (rejected: coat of arms/logo, not a flag (reviewed on the visual sheet 2026-12-27)).
- **Costa Rica (CRI)**: San José (rejected San José: fictitious/proposed template; historical/fictional category).
- **Egipto (EGY)**: Beni Suef (rejected: coat of arms on a blank background, not a flag (reviewed on the visual sheet 2026-12-27)).
- **Estonia (EST)**: Järva (ambiguous: multiple Wikidata rows match this zone (EE-52 Condado de Järva Flag of et-Järva maakond.svg; EE-255 Municipio de Järva Järva valla lipp.svg)).
- **Ghana (GHA)**: Brong-Ahafo (rejected Brong-Ahafo: fictitious/proposed template; historical/fictional category); Ashanti (rejected Ashanti: historical/fictional category); Oriental (rejected Oriental: fictitious/proposed template; historical/fictional category).
- **Guatemala (GTM)**: Jalapa (licence audit: licence "GFDL" not accepted).
- **Croacia (HRV)**: Zagreb (condado) (ambiguous: multiple Wikidata rows match this zone (HR-01 Zagreb Flag of Zagreb County.svg; HR-21 Zagreb Flag of Zagreb.svg)).
- **Hungría (HUN)**: Veszprém (condado) (ambiguous: multiple Wikidata rows match this zone (HU-VE Veszprém FLAG-Veszprém-megye.svg; HU-VM Veszprém Flag of Veszprém.svg)).
- **Kazajistán (KAZ)**: Almaty (ambiguous: multiple Wikidata rows match this zone (KZ-19 provincia de Almatý Flag of Almaty Region.svg; KZ-75 Almaty Flag of Almaty.svg)).
- **Kirguistán (KGZ)**: Osh (ambiguous: multiple Wikidata rows match this zone (KG-O Provincia de Osh Flag of Osh.svg; KG-GO Osh Flag of Osh.svg)).
- **Lituania (LTU)**: Klaipėda (ambiguous: multiple Wikidata rows match this zone (LT-21 Distrito de Klaipėda Flag of Gargždai.gif; LT-KL Provincia de Klaipėda LTU Klaipėdos apskritis flag.svg)); Telšiai (ambiguous: multiple Wikidata rows match this zone (LT-TE Provincia de Telšiai Telšiai County flag.svg; LT-51 Distrito Municipio de Telšiai Flag of Telsiai.gif)); Tauragė (ambiguous: multiple Wikidata rows match this zone (LT-TA Provincia de Tauragė Taurage County flag.svg; LT-50 Distrito de Tauragė Flag of Taurage.svg)); Kaunas (ambiguous: multiple Wikidata rows match this zone (LT-KU Provincia de Kaunas LTU Kauno apskritis flag.svg; LT-16 Distrito Municipio de Kaunas Kauno r. vėliava.png)).
- **Letonia (LVA)**: Riga (ambiguous: one Wikidata row (LV-RIX Riga, Flag of Riga.svg) matches several library targets (zone Riga; region Riga)); Jēkabpils (municipio) (ambiguous: multiple Wikidata rows match this zone (LV-JKB Jēkabpils Jēkabpils flag.svg; LV-042 municipio de Jēkabpils Jēkabpils novada karogs.svg)); Valmiera (ambiguous: multiple Wikidata rows match this zone (LV-VMR Valmiera Valmiera flag.svg; LV-113 Municipio de Valmiera Valmieras novada karogs.svg)); Jelgava (municipio) (ambiguous: multiple Wikidata rows match this zone (LV-JEL Jelgava Jelgava flag.svg; LV-041 municipio de Jelgava Jelgavas novada karogs.svg)); Rēzekne (municipio) (ambiguous: multiple Wikidata rows match this zone (LV-REZ Rēzekne Flag of Rēzekne.svg; LV-077 municipio de Rēzekne Flag of Rēzeknes novads.svg)).
- **Macedonia del Norte (MKD)**: Municipalidad de Demir Hisar (rejected Municipalidad de Demir Hisar: historical/proposed text); Municipalidad de Drugovo (rejected Municipalidad de Drugovo: historical/fictional category); Municipalidad de Vrapčište (rejected Municipalidad de Vrapčište: historical/proposed text); Municipalidad de Vraneštica (rejected Municipalidad de Vraneštica: historical/fictional category); Municipalidad de Oslomej (rejected Municipalidad de Oslomej: historical/fictional category); Municipalidad de Novo Selo (rejected Municipalidad de Novo Selo: historical/fictional category); Municipalidad de Zajas (rejected Municipalidad de Zajas: historical/fictional category).
- **Malta (MLT)**: Kalkara (rejected Kalkara: historical/fictional category; closed year range); Safi (licence audit: licence "FAL" not accepted); Paola (rejected Paola: historical/fictional category; closed year range); Żebbuġ (ambiguous: one Wikidata row (MT-65 Żebbuġ, Flag of Żebbuġ, Gozo.svg) matches several library targets (zone Zebbug; zone Żebbuġ)).
- **Mongolia (MNG)**: Orhon (rejected Orhon: historical/fictional category); Bulgan (rejected Bulgan: historical/fictional category).
- **Nigeria (NGA)**: Zamfara (rejected Zamfara: historical/fictional category); Borno (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Estado de Kano (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Gombe (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Níger (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)).
- **Noruega (NOR)**: Svalbard (rejected Svalbard: repeated national flag; national flag category).
- **Panamá (PAN)**: Los Santos (rejected Los Santos: historical/fictional category).
- **Filipinas (PHL)**: Sarangani (rejected: seal and province name on a blank field (logo-like), not a flag (reviewed on the visual sheet 2026-12-27)).
- **Sudán (SDN)**: Nilo Azul (ambiguous: one Wikidata row (SD-NB Nilo Azul, Flag of Blue Nile State.png) matches several library targets (zone Nilo Azul; region Nilo Azul)); Jartum (ambiguous: one Wikidata row (SD-KH Jartum, Flag of Khartoum Wilayah.png) matches several library targets (zone Jartum; region Jartum)); Kasala (ambiguous: one Wikidata row (SD-KA Kasala, Flag of Kassala State.png) matches several library targets (zone Kasala; region Kasala)).
- **Sudán del Sur (SDS)**: Alto Nilo (ambiguous: one Wikidata row (SS-NU Alto Nilo, Flag of Upper Nile State.png) matches several library targets (zone Alto Nilo; region Alto Nilo)).
- **Tailandia (THA)**: Saraburi (rejected Saraburi: historical/fictional category).
- **Islas menores alejadas de EE. UU. (UMI)**: Atolón Johnston (rejected Atolón Johnston: national flag category).
- **Sudáfrica (ZAF)**: Estado Libre (rejected Estado Libre: fictitious/proposed template; historical/fictional category); Noroeste (rejected Noroeste: fictitious/proposed template; historical/fictional category); Occidental del Cabo (rejected Occidental del Cabo: fictitious/proposed template; historical/fictional category); Oriental del Cabo (rejected Oriental del Cabo: fictitious/proposed template; historical/fictional category).
- **Taiwán (TWN)**: Changhua (licence audit: Public domain blocked by Category:Attribution only license, Template:Attribution, Template:Attribution only license, Template:Copyrighted-Layout); Hsinchu (condado) (rejected Hsinchu (condado): closed year range); del Nantou (licence audit: licence "Attribution" not accepted); Kaohsiung (licence audit: Public domain blocked by Category:Attribution only license, Template:Attribution, Template:Attribution only license, Template:Copyrighted-Layout); Taipéi (licence audit: Public domain blocked by Template:Cc-by-sa-layout/styles.css); Chiayi (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); del Chiayai (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); del Taitung (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Hualien (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Islas Pescadores (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Keelung (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Kinmen (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Miaoli (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Nuevo Taipéi (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Pingtung (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Tainan (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Taoyuan (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Yilan (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Yunlin (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)).
- **Marruecos (MAR)**: Río de Oro-Dajla (rejected Río de Oro-Dajla: closed year range).
- **Bahamas (BHS)**: Freeport (licence audit: licence "FAL" not accepted).
- **Santa Lucía (LCA)**: Castries (rejected Castries: repeated national flag; national flag category).
- **Andorra (AND)**: Ordino (rejected Ordino: hypothetical); San Julián de Loria (rejected San Julián de Loria: hypothetical); Escaldes-Engordany (rejected Escaldes-Engordany: hypothetical).
- **Kenia (KEN)**: Nairobi (ambiguous: multiple Wikidata rows match this zone (KE-30 Nairobi Flag of Nairobi.svg; KE-110 Nairobi Flag of Nairobi.svg)).
- **Uganda (UGA)**: Distrito de Mbarara (ambiguous: one Wikidata row (UG-410 Distrito de Mbarara, Mbarara Municipal Flag.png) matches several library targets (zone Mbarara (condado); zone Mbarara (distrito))).
- **Islandia (ISL)**: Reikiavik (ambiguous: multiple Wikidata rows match this zone (IS-0 Reikiavik Flag of Reykjavik, Iceland.svg; IS-RKV Reikiavik Flag of Reykjavik, Iceland.svg)).
- **Baréin (BHR)**: Capital (rejected: governorate logo/seal, not a flag (reviewed on the visual sheet 2026-12-27)); Muharraq (rejected: governorate logo/seal, not a flag (reviewed on the visual sheet 2026-12-27)); Norte (rejected: governorate logo/seal, not a flag (reviewed on the visual sheet 2026-12-27)); Sur (rejected: governorate logo/seal, not a flag (reviewed on the visual sheet 2026-12-27)).
- **Dinamarca (DNK)**: Capital (rejected: regional logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Dinamarca Meridional (rejected: regional logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Jutlandia Central (rejected: regional logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Jutlandia Septentrional (rejected: regional logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Selandia (rejected: regional logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)).
- **Corea del Sur (KOR)**: Busan (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Chungcheong del Norte (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Chungcheong del Sur (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Daegu (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Daejeon (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Gangwon (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Gyeonggi (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Gyeongsang del Norte (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Gyeongsang del Sur (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Incheon (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Jeolla del Norte (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Sejong (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Seúl (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)); Ulsan (rejected: logo/wordmark flag with institution name (reviewed on the visual sheet 2026-12-27)).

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
