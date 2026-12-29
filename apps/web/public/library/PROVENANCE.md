# Provenance: map library (spec 052)

- Dataset: Natural Earth 1:10m Admin 1 - States, Provinces (ne_10m_admin_1_states_provinces.geojson)
- URL: https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_1_states_provinces.geojson
- Download date: 2026-12-22
- SHA-256 of the source file: 22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5
- Licence: Public domain (Natural Earth; https://www.naturalearthdata.com/about/terms-of-use/)
- Country names: stored in tools/build-map/data/library/countries.json
- English names: `name_en` of the source for zones; countries, regions and groups from tools/build-map/data/library/english.json
- Generator: tools/build-map/src/cli/library.ts (generated files; do not edit by hand)

## Historical maps (Cliopatria)

- Dataset: Cliopatria, Seshat Global History Databank (Seshat-Global-History-Databank/cliopatria, commit 04b4e06b)
- Repository: https://github.com/Seshat-Global-History-Databank/cliopatria
- Download: https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/04b4e06b/cliopatria.geojson.zip
- Download date: 2026-12-23
- SHA-256 of the source archive (cliopatria.geojson.zip): 20d8e38baf8ea958d149883bc9b8e10f72c703bfdc79cb655b4fe16534c2f003
- SHA-256 of the Cliopatria GeoJSON: b099e8dd5efb1e7572b3ad59f5b69e2229fcd1688a46aaaefcb45cd99eb6d8d9
- Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)
- DOI: 10.1038/s41597-025-04516-9
- Attribution: Cliopatria, Seshat Global History Databank (CC BY 4.0, doi:10.1038/s41597-025-04516-9); filtered and simplified.
- Changes: discarded Type=RELATION rows and parent aggregate POLITY rows in parentheses targeted by MemberOf; kept active leaf polities for each map year; clipped them to the reviewed frame; dropped small far pieces; rounded geometry to a per-map grid; converted with the map importer (automatic sea, grey context, insets and crop); absorbed small coastal context-land slivers touching or near a faction into that faction (historical option); Spanish faction names, short labels (stored as sn), source-row ignores/merges and notes from tools/build-map/data/library/historical.json; PNG thumbnails rendered from the converted raster.
- Table: tools/build-map/data/library/historical.json (English names: english.json)
- Generator: tools/build-map/src/cli/library.ts historical (generated files; do not edit by hand)
