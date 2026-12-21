# Progress 052
## 2026-12-21 — Plan and tasks drafted
- Branch `plan/052-web-map-importer`, draft PR. Docs only: no code changed, no repository tests run.
- Measured with throwaway scripts in Node on the development machine: importer 7.5–11.3 s (1,000 units, 2,048 px) and 16.5 s (8,132 units, 4,096 px); validation in a child process 0.5–1.24 s and up to 260 MB. **Not measured**: the production host, any browser, SVG decoding.
- Next step: plan, tasks, DU1–DU5 and the sea-zone mockup approved 2026-12-21 (FR-976 and NFR-284 updated). Merge the plan PR, then M1 on `feat/052-m1-storage`, from `tasks.md` and `tasks-M1.md`.

## 2026-12-21 — M1 T1.1 PNG decoder and package check in `shared`
- Branch `feat/052-m1-storage`. Moved the viewer PNG decoder to `packages/shared/src/png.ts` (RGB ids + RGBA atlas, `readPngHeader`, `withinPngLimits`, size limits checked from the header, `Inflate(zlib, maxOutput)` told the exact size) and `checkPackage` to `package-check.ts`; `apps/web/src/core/{png,package}.ts` re-export, `inflateStream` now honours the bound. `shared/no-regression` and `package-purity` updated for the new exports.
- Tests: new `shared/png`, `web/inflate-bound` (hostile 30,000 px header, inflate bomb, bound passed, RGBA filters, SHA-256 pins of the three `maps/*/ids.png` values taken BEFORE the move). Ran the task's list (18 files, 297 tests) + new files; `npm run typecheck` green. Two mutants (no bound, no limits) killed.
- Untested: browsers' `DecompressionStream` cancel path beyond Node 24.
- Next: T1.2 protocol frame, wire types, error kinds, `userMaps`.

## 2026-12-21 — M1 T1.2 Protocol: frame, wire types, error kinds, `userMaps`
- Branch `feat/052-m1-storage`. New `packages/protocol/src/upload.ts`: `encodeUpload`, `readUploadHeader(prefix, contentLength)` (magic `MBRGMAP1`, 4-byte length, ASCII JSON header, closed refusal items, file allowlist incl. `flags.png` and a placeholder `provenance.json` for M4), `isUserMapId` (`u-` + 26), `isUserMapVersionId` (`v-` + 26), `readUserMapName`. Ten error kinds inserted before `unavailable` (`invalid-package` lists several); `OwnMap`/`OwnMapList` wire types with encoder and reader; optional `userMaps: true` in the config (new `PUBLIC_CONFIG_ALL_KEYS`; `PUBLIC_CONFIG_KEYS` unchanged). Server status table: 422/422/409/503/503/507/409/409/429/409.
- Tests: new `protocol/{upload,own-maps}`, additions to `public-config` and `errors`; updated counts in `server/{http-status,config-unchanged}`. Ran the task's list (18 files, 458 tests) and `npm run typecheck`: green.
- Untested: nothing at the wire level; the `provenance.json` name is a placeholder until M4.
- Next: T1.3 schema v8, pre-migration copy, store methods.

## 2026-12-21 — M1 T1.3 Schema v8, pre-migration copy, store methods
- Branch `feat/052-m1-storage`. `SCHEMA_V8_ADDITIONS` (4 tables, 4 indexes) as in the plan; `openStore` migrates 1-7 to 8 in the same transaction and, before it, writes `<db>.pre-v8` with `VACUUM INTO` a temporary name then renames (once; an existing copy is kept; a failed copy stops the start with `store-failure`, file untouched, connection closed; none for `:memory:`). Store methods: user maps, versions (monotonic numbers), pointers, soft delete, unreferenced-version sweep reads, quota sums (account = active+pending of live maps, global = every version row), upload count and purge. `main.ts --check` expects 8.
- Deviation: none in the schema; the secrecy scanner of `helpers/db-scan.ts` now names `user_maps.pending_version` as the one allowed `pending*` column (a map edit, not a game state).
- Tests: new `server/store-upgrade-v8` (20 tests: v1/v4/v7-fixture upgrades with old rows equal and a valid copy, mid-migration failure leaves v7, failed copy, rollback with the literal v7 purge and account delete, store methods) and a committed `fixtures/v7-database.db` with invented data (ids `100000000000000001`, `FIN0000000000001`). Existing upgrade/open tests now pin 8 (and 9 as the refused version). Ran the task's list (33 files, 351 tests) + typecheck green. Mutants killed: no `ON DELETE CASCADE`, no copy.
- Untested: `VACUUM INTO` on a multi-GB production file (time and disk: 1x the file size, in the runbook T1.9).
- Next: T1.4 settings and volume layout.

## 2026-12-21 — M1 T1.4 Settings and volume layout
- Branch `feat/052-m1-storage`. `Settings.userMaps` (optional, so hand-built test settings mean off; `readSettings` always sets it) with the FR-965 defaults (16 MiB, 4,096 px, 10,000 territories, 9,999 factions, 10 maps and 100 MiB per account, 5 uploads a day, 5 GiB total, validator heap 384 MB, 15 s, queue 4, 6 uploads a minute). Fourteen variables appended to `SETTING_VARIABLES` (now 52; the first 38 unchanged). `MBRG_USER_MAPS` is `0`/`1` (absent or empty = off); on needs sign-in and a folder: by default `user-maps` beside the database, `MBRG_USER_MAPS_DIR` overrides it, a `:memory:` database without it is refused. Every value is validated even while off; a problem names the variable, never the value. A predefined map id shaped `u-` + 26 is refused in `MBRG_MAPS`. The module stays pure (no `node:path`).
- Deviation: the upload rate (`MBRG_LIMIT_UPLOAD`) lives in `userMaps.uploadsPerMinute`, not in `Limits`, so the limits tests and the stream/limit plumbing stay untouched.
- Tests: new `server/server-settings-user-maps` (27 tests: defaults, switch, folder, caps in/out of range, id collision, today's production variables give the same settings plus off); variable counts (38 to 52) updated in `server-settings`, `server-settings-accounts`, `config-unchanged`, `http-lobby-flow`; settings literals gained `userMaps`. Ran those plus `service-settings`, `server-main` (7 files, 111 tests) and `npm run typecheck`: green. Mutant killed: id shape widened.
- Untested: the folder itself is not created yet (T1.6/T1.7).
- Next: T1.5 validator child process and queue.
