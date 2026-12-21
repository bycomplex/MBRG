# Plan 052 — Web Map Importer
Status: approved by the user 2026-12-21 ("ya apruebo, ya puedes empezar"). Covers FR-952..FR-986, NFR-279..NFR-290. Tasks: `tasks.md` + `tasks-M1.md`..`tasks-M4.md`.

## Milestones: one branch, one PR and one production deploy each
| | Content | FRs | Visible after the deploy |
|---|---|---|---|
| **M1** Storage and validation | schema v8 (all tables), volume, upload route, off-loop validator, own-map list/read/delete | 952–955, 963–970, 974, 983–986 | nothing (switch off) |
| **M2** Private matches | binding, match-scoped files, exclusions, re-import with pending edit, account deletion, viewer reads by match link | 953, 971–973, 976, 977 | nothing (switch off) |
| **M3** Import and play | browser engine, form, prepare step, conversion, "Mis mapas", Create Match | 956–962, 975 | with the switch on: the whole flow, flagless |
| **M4** Flags | sources, provenance, Commons check, badges | 978–982, 984 | flags |

The spec's M1 is split as the orchestrator proposed (DU1). All v8 tables go in M1, so the irreversible step happens once.

**Hidden until ready.** `MBRG_USER_MAPS` (`0` by default, `1` = on; needs sign-in, else a settings error). Off: account-map routes answer `unknown-path` (`sign-in-disabled` when sign-in is off) and `/config` is byte-identical to today. On: `/config` adds `"userMaps":true`. The strict `/config` readers of viewer and bot learn the optional member in M1, long before anyone switches it on. The switch gates **new** maps, uploads and matches only: existing private matches keep running and stay hidden with it off. It is the first rollback tool. Flagged packages are refused (`flags-not-supported`) until M4.

## Files and responsibilities
- `packages/shared`: `png.ts` (viewer decoder moved here; RGB + RGBA; `inflate(bytes, maxOutput)` injected; size cap checked from the header), `package-check.ts` (moved `checkPackage`), M4 `flag-provenance.ts` + generated catalogue digests. `apps/web/src/core/{png,package}.ts` become re-exports, so no viewer import changes. Discarded: a new package, or the server importing from `apps/web`.
- `packages/protocol`: `upload.ts` (package frame), own-map wire types, new error kinds, `isUserMapId`.
- `apps/server`: `store/*` (v8), `service/user-maps.ts` (quotas, lifecycle), `service/user-map-files.ts` (volume; the only new `fs` user), `service/package-validator.ts` + `validator-child.ts`, `http/upload.ts`, M4 `service/commons.ts`.
- `tools/build-map`: subpath export `@mbrg/build-map/importer` (pure modules only), `convertMap` split from encoding.
- `apps/web`: `core/import-*.ts` (pure models), `ui/import-worker.ts`, `ui/import-*.ts`, `ui/my-maps.ts`, `ui/flag-source.ts`.

## Schema v8 and rollback
Additive; no existing table or row changes.
- `user_maps(id, owner → accounts ON DELETE SET NULL, active_version, pending_version, created_ms, updated_ms, deleted_ms)`
- `user_map_versions(id, map_id, number, name, digest, bytes, territories, factions, flags_sha256, provenance_json, created_ms)`
- `match_map_versions(match_id → matches ON DELETE CASCADE, version_id)`
- `user_map_uploads(owner → accounts ON DELETE CASCADE, accepted_ms)`

**Risk**: a v7 server refuses a v8 file (`unknown-schema-version`), so "redeploy the old image" stops production. Mitigations, in order:
1. Before migrating a file at versions 1–7, `openStore` writes `<db>.pre-v8` with `VACUUM INTO` (once; if it fails, no migration and no start). A merge deploys by itself, so nobody can be relied on to take the copy. The copy holds account data: the runbook deletes it after 7 days.
2. Fix forward: switch off and patch; v8 without user maps behaves as v7.
3. Last resort: `PRAGMA user_version = 7` on the file, then the old image. The cascades above exist for this: the old lobby purge and account deletion do not know the new tables and would otherwise fail on foreign keys. Cost: the old server halts running private matches (`map-changed`) and **lists** private matches, so this is safe only before the switch has ever been on.

## Versions per match (fits `mapForStep`)
A user map id is `u-` + 26 random `[a-z0-9]` characters; settings refuse a predefined id of that shape. `matches.map_id` keeps it and `map_digest` keeps the version's digest, so `MatchState`, `PublicMatch` and the wire do not change. `mapForStep` gets a resolver: for a bound match it reads the bound version's folder, otherwise the static catalogue exactly as now. The digest check stays; a missing file still halts. Immutable versions are cached after verification (4 entries), so a step does not re-parse a large map.

## Upload
`POST /account/maps` and `POST /account/maps/:mapId/versions`, `application/octet-stream`, `Content-Length` required. Frame: magic, header length, JSON `{name, files:[{name,size}]}`, then the bytes. No multipart or ZIP parser.
```
route body kind 'upload': switch, sign-in, session, Origin, rate limit, Content-Length, per-account slot,
  daily quota, map count, global cap -> only then read the body (a refusal closes the connection)
stream to user-maps/staging/<id> (cut at the cap) -> queue -> child validates and writes the files + fsync
rename to user-maps/maps/<mapId>/<versionId>
transaction { re-check quotas; insert version; running(map) = 0 ? active : pending; count the upload }
failure or crash -> remove; start and hourly sweep: staging > 1 h, folders without a row, rows without references
```
The listener's `requestTimeout` is 30 s for **every** request today, which cuts a slow 16 MiB upload. It becomes 65 s; the normal body reader keeps 30 s with its own timer; an upload has 60 s in total. Coolify's Traefik also defaults to [60 s for the whole request](https://doc.traefik.io/traefik/v3.0/routing/entrypoints/), so 16 MiB needs about 2.3 Mbit/s up. Predefined packages are under 300 KB.

## Other key choices (full design in the milestone files)
- **Validator** (`tasks-M1.md`): one child process per job, because worker threads cannot load the repo's TypeScript under `tsx`. Defaults from measurements: heap 384 MB, timeout 15 s, 1 running + 4 waiting. The worst valid package took 1.24 s and 260 MB.
- **Link holders** (`tasks-M2.md`): `GET /matches/:id/map` and `/matches/:id/map/:file`, credential-free (the 96-bit match id is the capability), `private, no-store`. `/maps/u-…` is always `unknown-map`. Creation has its own route, so `POST /matches` stays byte-identical. All 11 viewer files that assume `/maps/:mapId` are listed there.
- **Pending edits** (`tasks-M2.md`): one store function promotes inside the same transaction as every terminal write, and at start.
- **Browser engine** (`tasks-M3.md`): module worker over the CLI's own core, with only the PNG encoding swapped.
- **SVG** (`tasks-M4.md`): decoded only as a detached image from a `blob:` URL, then canvas. Never in the DOM.
- **NFR-285 is not met today**: the reference import takes 7.5–11 s in Node here and browsers were 1.6–2 times slower, against a 15 s budget. 5.5 of 7.6 s are in one function (`assignWater`), which M3 optimises. Measured by script on the production build in headless Chrome (5 runs, median; longest main-thread task <= 100 ms).

## Test strategy
Only affected tests plus new regression tests, per task (user rule, 2026-12-21); lists in the task files. No live network.

## Decisions of the user
- **DU1 (accepted 2026-12-21)**: four milestones; the SDD skill allows three.
- **DU2 (accepted 2026-12-21)**: NFR-284 asks for byte equality with the CLI. `CompressionStream` has no level setting, so `ids.png` compresses differently. Recommended: identical `map.json` and `presentation.json`, identical `ids.png` **pixels**.
- **DU3 (accepted 2026-12-21 with the mockup `mockups/sea-zones.html`)**: FR-959 lists sea zones before conversion, but ocean tiles only exist after it. Recommended: show the seeds before, the tiles in the preview.
- **DU4 (answered 2026-12-21, FR-976 updated)**: every signed-in player who played a private match sees it, with the map's name, in their own profile. Someone else looking at a profile would see only "Mapa privado" and the result; no such view exists today, so 052 builds only the first half.
- **DU5 (left to us 2026-12-21)**: when to switch it on. Decision: after M3 and a real test.
