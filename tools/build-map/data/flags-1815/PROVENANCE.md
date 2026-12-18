# c. 1815 flag catalogue provenance (`world-1815`)

Historical flags for the factions of the `world-1815` map (spec 050 follow-up). The general rules are those of
`../flags/PROVENANCE.md`; this folder is separate because its flags are historical, one per polity, not per modern
country.

## Rule D8 (what gets a flag)

- Only flags that are historically documented for c. 1815 (in use in 1815, or in a period that contains it) and that are
  Public domain or CC0 on Wikimedia Commons, or a plain geometric flag drawn by us and dedicated to CC0 (`origin:
  "own-work"` in the manifest; no third-party image, so no attribution or share-alike licence reaches this catalogue or
  the maps built from it). The manifest entry records the period and the evidence for each one.
- Only sovereign states and major empires/confederacies. Colonies, princely states, German micro-states and the
  Aboriginal/hunter-gatherer groups stay flagless (aligned swatch in the viewer).
- Portugal uses `Flag of Portugal 1707.svg` (CC0). `Flag of Portugal (1750).svg` and its variant, although tagged Public
  domain by the API, are CC BY-SA 4.0 vectors (Commons category `CC-BY-SA-4.0`) and were rejected by the licence audit.
- A candidate is left out when its c. 1815 flag cannot be verified or has no Public domain / CC0 Commons file:
  - **Spain** (included as own work, `esp`): the 1785 naval ensign (Real Decreto of 28 May 1785) is red-yellow-red in
    the proportion 1:2:1 and is drawn here without the arms (`drawSpain1785` in `build-catalogue.mjs`, CC0). It was not
    taken from Commons because the file of that ensign is CC BY-SA, the Public domain five-stripe file (`Flag of Spain
    1785.svg`) is the merchant ensign (adoption date disputed, 1785 or 1927) and the CC0 `Naval Ensign of Spain.png`
    shows the modern coat of arms. Every other 1785-1873 file is CC BY or CC BY-SA; photographs of the museum ensigns
    were discarded for style.
  - **Prussia, Bavaria, Württemberg, Hanover, Baden, Tuscany, Sardinia, Hawaii, Siam**: checked on Commons; the 1815 files
    are CC BY-SA, or the Public domain ones are dated outside 1815 (Baden 1891, Hanover 1837, Sardinia 1783-1802, Hawaii
    1816, Prussia 1892 with the eagle) or carry no date and no documentation (Bavaria, Tuscany, Siam).
  - **Two Sicilies, Persia, Egypt, Haiti, Paraguay**: not pursued; their flag c. 1815 is ambiguous (the Two Sicilies were
    only united in 1816, Haiti was split into two states, the others have no clear national flag of the period).
  - **Switzerland**: the white cross on red became the federal flag only in 1841-1848.
  - **Japan, Manchu Empire, Korea, Nepal and other Asian/African polities**: no national flag in the modern sense c. 1815.

## Source and method

- Own-work flags: `node build-catalogue.mjs --own-only` redraws them and merges them into `manifest.json` without network access.
- Source: Wikimedia Commons (`https://commons.wikimedia.org/`), file metadata read from the Commons API
  (`LicenseShortName`, author) on the date in `manifest.json`; `build-catalogue.mjs` refuses any file whose licence is
  not Public domain or CC0.
- Licence audit: the API summary alone is not enough (a file can show "Public domain" for an old original while the vector
  is CC BY-SA). The builder also reads the Commons categories and templates of every file and refuses any carrying CC BY(-SA),
  GFDL, GPL, OGL or a similar licence (`manifest.json` `licenceAudit`).
- Each SVG is rasterised by Commons at 640 px wide (`Special:FilePath?width=640`) and fitted into a `64 x 42` RGBA PNG:
  contain fit, aspect preserved, transparent padding (the Papal square flag and the Maratha swallow-tail keep their
  shape), area-averaged downscale. The committed PNGs are the catalogue files (`<key>.png`).
- `manifest.json` records for each flag: `key`, the `world-1815` faction keys that use it (`factions`), `name`,
  `period`, `evidence`, `source`, `sourceFile`, `sourceSha1` and `sourceTimestamp` (of the Commons file), `licence`,
  `licenceUrl`, `attribution`, and the `sha256` of the committed 64 x 42 PNG.
- Notes: the Netherlands file uses modern colour shades for the same red-white-blue tricolour; the Ottoman file is the
  1793-1844 red flag with the eight-pointed star (the Commons file date field is unreliable; the 1793 decree and the 1844
  change to five points are documented by FOTW/Flagspot and Wikipedia); the Russian file is the St Andrew naval ensign
  (same design 1712-1917); the French flag is the plain white flag of the 1814-1830 Restoration.

## Mapping

`../world-1815/curation.json` (`flags.mapping`) maps 17 faction keys to these 15 flags. Factions sharing a flag share an
atlas slot: `United Kingdom` and `United Kingdom of Great Britain and Ireland` (`gbr`), `Netherlands` and
`United Kingdom of Netherlands` (`nld`).

`tools/build-map/test/flags-1815-catalogue.test.ts` verifies the manifest, every raster SHA-256, the licence policy, the
mapping and the packed atlas bytes.
