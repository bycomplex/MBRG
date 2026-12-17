# `world-1815` (imported map, not committed as a package)

The historical "world in 1815" map (301 factions, 905 entries incl. sea tiles, Equal Earth, 4096 px). It lives only on
the production volume (`/data/maps/world-1815`, `MBRG_MAPS`); this folder holds everything needed to rebuild it
byte for byte.

## Source (not committed: GPL-3.0, 2.4 MB)

- `aourednik/historical-basemaps`, `geojson/world_1815.geojson`, repository commit
  `f4720f25b9f797939bf8cf4e05683391fe43f148` (2026-04-13). `master` has moved on since, so pin the commit:
  `https://raw.githubusercontent.com/aourednik/historical-basemaps/f4720f25b9f797939bf8cf4e05683391fe43f148/geojson/world_1815.geojson`
  - SHA-256 `fb654f734583f550904cfa45f361e395c1a488c4960050da2632cb2ac7d1cd1e`, 436 features.
- Keyed copy: `node key-source.mjs source/world_1815.geojson source/world_1815.keyed.geojson` adds a `fid` ("f000"...)
  to each feature. SHA-256 `4a636f0d7dd2f8149f73afb802eae141ab4539448b27277badeec3821a987eee`.
- Both go in `source/` (gitignored). The sea-tile names come from `../marine-ne/` (committed).

## Rebuild

```
cd tools/build-map
npx tsx src/cli/import.ts import --curation=data/world-1815/curation.json --out=<new folder>
```

About 70 s on the development machine. Expected digests (SHA-256):

| File | SHA-256 |
|---|---|
| `map.json` | `b656e4781457a4c43a3d17b6e34a55bf4fe2e5c8131aedfffaedd42cf62645ee` |
| `ids.png` | `be3927a68ab75d9f2e8c89c995e4c2bbea8b6949f53d8378eb191594dc10971c` |
| `flags.png` | `3f02d930f6cd1849d13522960f4a4e14179934a2dac7b2e40f69832201b96130` |
| `presentation.json` | `4bcf130563ab276ae1be0029fe2c95503b2036ba5d968cf30f21f5db15307b4f` (production: `b602d000272ec090b90df96e222fe419292110ecfd288f631a48c319725f65a4`) |

`map.json` and `ids.png` are the ones production already serves (checked 2026-12-17 against
`https://factionfall.bycomplex.dev/api/maps/world-1815/`): the geometry, ids and adjacency do not change. Only
`presentation.json` (adds `flags` and 15 per-faction `flag` slots) changes and `flags.png` is new; that still changes the
map digest (see "Deploying the flags").

## Curation

`curation.json` is the production curation `curation.world-1815-7.json` (spec 028/035 hand runs) with two changes of
text only: repo-relative source paths and the new `flags` block (catalogue `../flags-1815`, 15 factions, 13 flags;
rule D8 in `../flags-1815/PROVENANCE.md`). Spec 028 PROGRESS records the decisions behind it (unowned land, own
seas for the Caspian, Aral, Black and Baltic seas, exclave bridges, ocean tiles).

## Deploying the flags (read before touching the production volume)

The map digest (`mapDigestBytes`) covers all three package files, so the flags change it:

| Package | Map digest |
|---|---|
| in production today (no flags) | `d651c49b304c7b8dd0e543bb16d65f0ca2b022d99a4c03e4522c2edd5b557bec` |
| rebuilt with flags | `4591e9eb2bbd8406704f059820785ab53e6f9558bddab33da48a28ecb69a1a92` |

A match stores the digest of the map it was created with. After `presentation.json` is replaced in place, every
stored `world-1815` match fails the map check: running ones halt with `map-changed` at their next step and the viewer
refuses all of them ("Los archivos del mapa no coinciden con la huella de la partida"), finished ones included.
Matches created afterwards are fine. Options:

1. Replace in place when no `world-1815` match is running and the old finished ones may stop opening (copy
   `presentation.json` and `flags.png` into `/data/maps/world-1815/`, restart the server app).
2. Keep the old package and add the rebuilt one under a new id (for example `world-1815-banderas`) in
   `MBRG_MAPS`/`MBRG_PUBLIC_MAPS`, plus its entry in `apps/web/src/core/map-catalog.ts`; old matches keep opening.
