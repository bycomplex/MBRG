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
