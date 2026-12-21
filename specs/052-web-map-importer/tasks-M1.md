# Tasks 052 M1 — Storage and validation
Rules and models: `tasks.md`. Branch `feat/052-m1-storage`. All tasks `medium-core` except T1.9. 🔒 = protected path.
Affected tests are run with `npx vitest run <files>`. **[hand]** marks a test that reads files, globs sources or starts a process, which an import-graph selection (`vitest --changed`) can miss. Regression = tests to **add**. Paths are short: `server/` = `apps/server/test/`, `web/` = `apps/web/test/`, `shared/` and `protocol/` = `packages/*/test/`, `map/` = `tools/build-map/test/`, `bot/` = `apps/bot/test/`.

## Off-loop validator: measured defaults
Measured here (Ryzen 3 3100, Node 24, repo decoder and checks), one child process per job, start included:

| Package | Time | Peak RSS |
|---|---|---|
| 1,000 units, 2,048 px | 0.50–0.59 s | 133 MB |
| 8,132 units, 4,096 px | 1.14–1.24 s | 260 MB |

- **Child process, not a worker thread.** Under `tsx` a worker cannot resolve the repo's extensionless imports (tried: `ERR_MODULE_NOT_FOUND`). `resourceLimits` also ignores typed arrays, where the pixels live, and a kill stops native inflate. Started with an **empty environment**, so it holds no secrets.
- `MBRG_VALIDATOR_HEAP_MB` **384**: a hostile 16 MiB JSON alone took 210 MB of heap. Pixel buffers are bounded by the header check: 50 + 50 + 67 MB at 4,096². Expected worst case about 600 MB RSS; M1 checks the host has it free.
- `MBRG_VALIDATOR_TIMEOUT_SECONDS` **15**: 12 times the worst valid run, for a slower shared host. Then SIGKILL and `validator-timeout`.
- `MBRG_VALIDATOR_QUEUE` **4** waiting, **1** running: bounds memory to one job and the wait to about 60 s. The fifth gets `validator-busy`. At most 5 uploads in flight in total.
- `MBRG_LIMIT_UPLOAD` **6** per minute per account and per source: rejected uploads use no daily quota, so this bounds abuse.

## Tasks
- [x] **T1.1 🔒 Move the PNG decoder and package check to `shared`.** FR-964, NFR-283
  - Decoder for RGB (ids) and RGBA (flags), bounded inflate, maximum side checked before inflating. Re-exports in `apps/web`.
  - Done when: a 1 KB file that declares 30,000 px or inflates past its size is refused before any large allocation.
  - Run: `web/{png,package,capture-load,live-runner,label-input,regions,scene}`, `shared/{id-image,flag-atlas}`, **[hand]** `shared/{package-purity,package-language,no-regression}`, `web/{purity,libraries,no-regression}`, `map/{builder-purity,libraries}`.
  - Regression: every map in `maps/` decodes to the same pixels and errors as before the move (pinned SHA-256 of the values).
- [x] **T1.2 🔒 Protocol: frame, wire types, error kinds, `userMaps`.** FR-953, FR-963, FR-966
  - `encodeUpload`/`readUploadHeader`; `isUserMapId`; own-map list and item; kinds `invalid-package` (several items), `flags-not-supported`, `upload-in-progress`, `validator-busy`, `validator-timeout`, `storage-full`, `account-storage-full`, `map-limit`, `upload-quota`, `map-edit-pending`. Optional `userMaps` in the config.
  - Done when: hostile frames (repeated name, path in a name, sizes that do not add up, unknown file, `flags.webp`, SVG) are refused by kind.
  - Run: `protocol/{errors,public-config,ids,encode,decode,read}`, **[hand]** `protocol/{purity,manifest}`, `server/{http-status,config-unchanged,wire-compat-008,core-memo,service-public-config,http-config}`, `web/{play-forms,play-net}`.
  - Regression: a config without `userMaps` encodes to the same bytes and is read by viewer and bot; the order of the existing error kinds is unchanged.
- [x] **T1.3 🔒 Schema v8, pre-migration copy, store methods.** FR-970, NFR-290
  - The four tables with their cascades; `<db>.pre-v8` by `VACUUM INTO`; methods for maps, versions and uploads; `main.ts --check` expects 8.
  - Done when: v1, v4 and v7 files reach v8 with every old row equal; a failure in the middle leaves v7; a failed copy leaves the file untouched and the store closed.
  - Run: `server/store-*` that import `schema` or `sqlite`, **[hand]** `server/{store-upgrade-v3,store-upgrade-v4,store-upgrade-v5,store-upgrade-v6,store-upgrade-v7,store-open,store-purity,service-v1-database,platform-runner,platform-sqlite,service-db-secrecy,service-durability}`.
  - Regression: a committed **v7 fixture database** (finished match, open lobby, account, results); **rollback test**: a v8 file with a private lobby, set to `user_version = 7`, still purges and deletes accounts with the v7 statements.
- [x] **T1.4 Settings and volume layout.** FR-954, FR-965, FR-969
  - `MBRG_USER_MAPS`, `MBRG_USER_MAPS_DIR` (default: `user-maps` beside the database), every cap, validator setting and `MBRG_LIMIT_UPLOAD`. Invalid values are named and stop the start.
  - Done when: all defaults equal FR-965; on without sign-in, or with `:memory:` and no folder, is refused.
  - Run: `server/{server-settings-accounts,service-settings}`, **[hand]** `server/{server-settings,server-main}`.
  - Regression: today's production variables give the same settings plus "off"; a predefined id shaped `u-…` is refused.
- [x] **T1.5 🔒 Validator child process and queue.** FR-964, FR-965, NFR-279
  - The child validates and writes; the parent owns queue, timeout, kill and exit codes. Empty environment.
  - Done when: tests cover valid, every invalid kind, timeout, out of memory, crash, full queue and shutdown with a job running; the event loop is never held over 50 ms during a 4,096 px job.
  - Run: new files, **[hand]** `server/{core-purity,http-purity,server-log-scan,token-scan}`.
  - Regression: a running match steps on time while a 4,096 px package validates; `flags.png` packages get `flags-not-supported`.
- [x] **T1.6 🔒 Upload body in the pipeline.** FR-955, FR-963, FR-967, NFR-280
  - Body kind `upload`; every refusal before reading; 60 s total; listener at 65 s, normal bodies keep 30 s.
  - Done when: a slow, cut or oversized body and each refusal (signed out, wrong origin, quota, slot) leave no staging file and close the connection.
  - Run: `server/{http-body,http-body-wire,http-body-member,http-limits,http-client-error,http-accounts,http-account-secrecy}`, **[hand]** `server/{http-pipeline,server-settings,http-purity}`.
  - Regression: a slow **normal** body still gets 408 at 30 s; 4,097 bytes is still `too-large`; headers still time out at 10 s.
- [x] **T1.7 🔒 User-map service and routes.** FR-952–954, FR-966–969, FR-974
  - Create, list, read files and delete, with quotas, sweeps and closed log events.
  - Done when: quota is charged only on success; a kill between rename and commit is cleaned at the next start; another account and an unknown map get the same bytes back.
  - Run: `server/{http-accounts,http-profile,http-status,store-accounts}`, **[hand]** `server/{server-log-scan,http-maps,maps-flags}`.
  - Regression: with the switch off, `GET /config`, `/matches` and `/maps/*` replies are byte-identical to pinned ones.
- [x] **T1.8 Measure NFR-285 (server).** NFR-285
  - `apps/server/scripts/validator-perf.ts`: 20 uploads in sequence, 1,000 territories.
  - Done when: median <= 2 s and p95 <= 5 s here; the listing p95 <= 200 ms with 10 maps. The host figure and its free memory are taken after the deploy.
  - Run: **[hand]** `server/hand-run-script`. Regression: none (no product code).
- [x] **T1.9 Runbook, lessons, handover.** `medium-general`
  - `docs/deployment.md`: variables, volume, rollback, deletion of the copy, needed disk (5 GiB) and memory.
  - Run: **[hand]** `map/{importer-docs,importer-tiling-proofs}` (they read `docs/`).

**Deploy check**: free disk and memory on the host before the merge; after it, `/config` unchanged, `user_version` 8, `.pre-v8` present, one Discord match runs.
