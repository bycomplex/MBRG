# Faction flag catalogue provenance

This folder holds the curated flag rasters of the predefined maps and their provenance. Every raster is a real national
flag from Wikimedia Commons, verified as Public domain (PD) or CC0 in the Commons file metadata; raw SVG files are never
shipped in a map package.

## Source and method

- Source: Wikimedia Commons (`https://commons.wikimedia.org/`), retrieved 2026-12-16.
- File selection: the current flag file of each Wikidata country item (`P41` flag image), resolved for the 193 faction
  codes of `world-countries` (`ISO 3166-1 alpha-3`, with `KOS`, `PSX` and `SDS` resolved by their state items).
- Licence verification: Wikimedia Commons API `extmetadata` (`LicenseShortName`, `Copyrighted`, `LicenseUrl`) for every
  file; only Public domain or CC0 files are accepted. Oman uses `File:Flag of Oman (3-2).svg` (Public domain) because the
  default file carries OGL-om 1.0. All 193 entries are Public domain.
- Attribution: the manifest keeps the cleaned author/credit text of each file (`attribution`), even where the licence
  needs none; the source file page is the `source` URL.

## Preprocessing

- Each downloaded raster is fitted into a `64 x 42` pixel RGBA PNG (`fitFlagRgba`): contain fit, aspect ratio preserved,
  transparent padding, never stretched; non-3:2 shapes (square, 2:1, pennant) keep their transparent padding.
- The committed `64 x 42` PNGs are the catalogue files (`<key>.png`); `manifest.json` records for each one: `key`,
  `faction` code, `name`, `file`, `source` URL, `sourceFile`, `licence`, `licenceUrl`, `attribution`, `sha256` (of the
  preprocessed raster bytes), `bytes`, `width` and `height`.
- `tools/build-map/test/flag-catalogue.test.ts` verifies every manifest entry exists, matches its SHA-256, is a valid
  `64 x 42` RGBA PNG and has a PD/CC0 licence, and that `maps/world-countries` packs all 193 factions into one atlas.

## Maps

- `world-countries`: `tools/build-map/data/world-countries/flags.json` maps all 193 faction codes to the catalogue keys
  in this folder; the packed atlas is `maps/world-countries/flags.png` (193 slots, 16 columns, 1024 x 546).
- `world-1815`: historical c. 1815 flags (15 flags, 17 factions; sovereign states and empires with a documented, Public domain
  or CC0 flag, or a CC0 drawing of our own) live in their own catalogue `tools/build-map/data/flags-1815/` (see its `PROVENANCE.md`); the mapping is
  `flags.mapping` of `tools/build-map/data/world-1815/curation.json`. The map package itself is built on demand and
  served from the production volume.
- `dev`, `spain-provinces` and `spain-municipios` remain flagless (no atlas, unchanged packages).
