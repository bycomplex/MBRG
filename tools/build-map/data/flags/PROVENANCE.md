# Faction flag catalogue provenance

This folder holds the curated flag rasters of the predefined maps and their provenance. Every raster is a real national
flag from Wikimedia Commons, verified as Public domain (PD) or CC0 in the Commons file metadata; raw SVG files are never
shipped in a map package.

## Source and method

- Source: Wikimedia Commons (`https://commons.wikimedia.org/`), retrieved 2026-12-16; 16 additional official flags added
  2026-12-27 for the countries and dependencies that the library region maps play but `world-countries` does not contain.
- File selection: the current flag file of each Wikidata country item (`P41` flag image), resolved for the 193 faction
  codes of `world-countries` (`ISO 3166-1 alpha-3`, with `KOS`, `PSX` and `SDS` resolved by their state items).
- Additions (2026-12-27, 209 flags in total): Mónaco (`MCO`, `File:Flag of Monaco.svg`), Vaticano (`VAT`,
  `File:Flag of Vatican City (2023–present).svg`), Santa Elena (`SHN`, `File:Flag of Saint Helena.svg`, the island flag;
  the combined territory item Q192184 points at the Union Jack), Bermudas, Islas Vírgenes Británicas, Sint Maarten, Isla
  Norfolk (CC0), Samoa Americana, Islas Cook, Guam, Islas Marianas del Norte, Nauru, Niue, Polinesia Francesa (CC0), Islas
  Pitcairn and Tuvalu. Every added file was checked against its Wikidata item `P41` and is its own official flag
  (Norfolk Island: adopted under the Norfolk Island Flag and Public Seal Act 1979; French Polynesia: official since 1984).
  Sahara Occidental stays out (disputed, no `P41`). The French collectivities San Bartolomé, San Martín, San Pedro y
  Miquelón and Wallis y Futuna stay out: their only official flag is that of France and their local flags are unofficial
  (the same rule that keeps repeated national flags out of the regional catalogue).
- Licence verification: Wikimedia Commons API `extmetadata` (`LicenseShortName`, `Copyrighted`, `LicenseUrl`) for every
  file; only Public domain or CC0 files are accepted. Oman uses `File:Flag of Oman (3-2).svg` (Public domain) because the
  default file carries OGL-om 1.0. The original 193 entries are Public domain; the additions are 14 Public domain and 2
  CC0 (Norfolk Island, French Polynesia), so no new flag asks for attribution on `credits.html`.
- Attribution: the manifest keeps the cleaned author/credit text of each file (`attribution`), even where the licence
  needs none; the source file page is the `source` URL.
- Builder: `node tools/build-map/data/flags/build-catalogue.mjs` audits the additions through the same Commons API
  licence/tag rules as the regional catalogue builder, downloads thumbnails one at a time with a generic User-Agent,
  caches them in the temporary folder and leaves the original entries and PNGs byte-identical.

## Preprocessing

- Each downloaded raster is fitted into a `64 x 42` pixel RGBA PNG (`fitFlagRgba`): contain fit, aspect ratio preserved,
  transparent padding, never stretched; non-3:2 shapes (square, 2:1, pennant) keep their transparent padding.
- The committed `64 x 42` PNGs are the catalogue files (`<key>.png`); `manifest.json` records for each one: `key`,
  `faction` code, `name`, `file`, `source` URL, `sourceFile`, `licence`, `licenceUrl`, `attribution`, `sha256` (of the
  preprocessed raster bytes), `bytes`, `width` and `height`.
- `tools/build-map/test/flag-catalogue.test.ts` verifies every manifest entry exists, matches its SHA-256, is a valid
  `64 x 42` RGBA PNG and has a PD/CC0 licence, and that `maps/world-countries` packs all 193 factions into one atlas
  (the 16 additions are catalogue flags only and are not part of the `world-countries` package or its mapping).

## Maps

- `world-countries`: `tools/build-map/data/world-countries/flags.json` maps all 193 faction codes to the catalogue keys
  in this folder; the packed atlas is `maps/world-countries/flags.png` (193 slots, 16 columns, 1024 x 546).
- `world-1815`: historical c. 1815 flags (15 flags, 17 factions; sovereign states and empires with a documented, Public domain
  or CC0 flag, or a CC0 drawing of our own) live in their own catalogue `tools/build-map/data/flags-1815/` (see its `PROVENANCE.md`); the mapping is
  `flags.mapping` of `tools/build-map/data/world-1815/curation.json`. The map package itself is built on demand and
  served from the production volume.
- `dev`, `spain-provinces` and `spain-municipios` remain flagless (no atlas, unchanged packages).
