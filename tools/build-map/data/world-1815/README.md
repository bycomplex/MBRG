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
| `flags.png` | `46592dc13a9f85f0c5a387d9560864edbd8f0fafcf33a725803133f1739dc24e` |
| `presentation.json` | `c272312251377f586a3937772b258c297203cd258e17f63876e946be0b4ad1a7` (production: `b602d000272ec090b90df96e222fe419292110ecfd288f631a48c319725f65a4`) |

`map.json` and `ids.png` are the ones production already serves (checked 2026-12-17 against
`https://factionfall.bycomplex.dev/api/maps/world-1815/`): the geometry, ids and adjacency do not change. Only
`presentation.json` (adds `flags` and 17 per-faction `flag` slots) changes and `flags.png` is new; that still changes the
map digest (see "Deploying the flags").

## Curation

`curation.json` is the production curation `curation.world-1815-7.json` (spec 028/035 hand runs) with two changes of
text only: repo-relative source paths and the new `flags` block (catalogue `../flags-1815`, 17 factions, 15 flags;
rule D8 in `../flags-1815/PROVENANCE.md`). Spec 028 PROGRESS records the decisions behind it (unowned land, own
seas for the Caspian, Aral, Black and Baltic seas, exclave bridges, ocean tiles).

## Deploying the flags (read before touching the production volume)

The map digest (`mapDigestBytes`) covers all three package files, so the flags change it:

| Package | Map digest |
|---|---|
| in production today (no flags) | `d651c49b304c7b8dd0e543bb16d65f0ca2b022d99a4c03e4522c2edd5b557bec` |
| rebuilt with flags | `f51dbec6e154c0d5ba9a4cfa681e8224477d9330dbee80a62f42e1eb6aa609f3` |

A match stores the digest of the map it was created with. After `presentation.json` is replaced in place, every
stored `world-1815` match fails the map check: running ones halt with `map-changed` at their next step and the viewer
refuses all of them ("Los archivos del mapa no coinciden con la huella de la partida"), finished ones included.
Matches created afterwards are fine. **Decision (user, 2026-12-17): replace in place under the same id; the old matches
may stop opening (testing phase).**

Steps (done by the owner; nothing here touches Coolify from the repo):

1. Rebuild (above) or take the folder from `C:/Users/agarc/mbrg-import-data/out/world-1815-<n>`; only two files change:
   `presentation.json` and the new `flags.png` (`map.json` and `ids.png` stay byte-identical).
2. Copy them into the server volume `factionfall-server-data`, folder `maps/world-1815/` (on the host
   `/var/lib/docker/volumes/<volume>/_data/maps/world-1815/`, owned by uid 1000; `docs/deployment.md`, "Volumes").
3. Restart the `factionfall-server` app in Coolify. Nothing else changes: `MBRG_MAPS` and `MBRG_PUBLIC_MAPS` already list
   `world-1815`, the viewer and the bot are untouched (the viewer reads `flags.png` from `/api/maps/world-1815/`), and no
   redeploy of the viewer is needed.
4. Check: `GET /api/maps/world-1815/presentation.json` has `flags`; `GET /api/maps/world-1815/flags.png?v=<sha256 of flags.png>`
   answers 200 with `immutable`; a new match shows the flags.

Without access to the volume: commit the package under `maps/world-1815/` and point `MBRG_MAPS` at `/app/maps/world-1815`
(Coolify env) so the image carries it. Not done here: it puts GPL-3.0-derived data in the repository.
