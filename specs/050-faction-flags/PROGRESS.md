# Progress 050 — Faction Flags

## 2026-12-16 — Planning approved (spec, plan, tasks)
- **Changed**: Created and got explicit user approval for `specs/050-faction-flags/spec.md` (FR-901..FR-927, NFR-260..NFR-269; D1–D8), `plan.md`, `tasks.md`, and milestone task files `tasks-M1.md`, `tasks-M2.md`, `tasks-M3.md`. No product code written.
- **Tests run**: None (planning phase only).
- **Untested**: All M1–M3 implementation tasks.
- **Handover**: Branch `feat/050-faction-flags` (pushed, no PR). State: spec, plan, and tasks approved. Next step: launch M1 implementer (`medium-core`, `tasks-M1.md`, T1–T4) on `feat/050-faction-flags`, followed by `strong` M1 review.

## 2026-12-16 — M1 T1: flags in presentation types and validation
- **Changed**: `packages/shared`: `FlagFileName`, `FlagsDescriptor`, `PresentationData.flags?`, `FactionPresentation.flag?`; kinds `invalid-flags`, `invalid-flag`, `flag-without-atlas` (appended to `PRESENTATION_KIND_ORDER`); `checkPresentation` validates the descriptor (own-property rule, bounds, grid <= 4096 with `ceil(count/columns)`, 64-hex, no unknown member) and each faction `flag` slot. `flags` is no longer an unknown top-level field; `flag` is allowed on factions only. An invalid descriptor is one `invalid-flags` and slots are then not judged. Tests: new `presentation-flags.test.ts`; the two tests that pin the kind list literally (`names.test.ts`, `package-language.test.ts`) were extended with the three kinds (unavoidable: they pin the whole list).
- **Tests run**: `packages/shared` 451 pass; `npm run typecheck` green; 20 mutants on the bounds, survivors only equivalent ones (`columns` min 0 is caught by the grid check; 4097 is not reachable with these bounds).
- **Untested**: server and HTTP (T3, T4); full `npm test` (end of M1).
- **Handover**: branch `feat/050-faction-flags-impl`. Next: T2 `checkFlagAtlasHeader` in `packages/shared/src/flag-atlas.ts`.

## 2026-12-16 — M1 T2: flag atlas header validator
- **Changed**: `packages/shared/src/flag-atlas.ts` (pure): `checkFlagAtlasHeader(bytes, descriptor)` and `FLAG_ATLAS_MAX_BYTES` (2,097,152), exported from the index with the `FlagAtlasError` type. Order: size (`atlas-too-large`), then magic bytes of `descriptor.file` (`atlas-bad-type`: SVG, HTML, GIF, JPEG, a PNG named `.webp` and the reverse, an animation or unknown first WebP chunk), then `atlas-truncated`, then exact `columns*width` x `ceil(count/columns)*height` (`atlas-bad-dimensions` with `expected`). PNG: signature + IHDR. WebP: RIFF/WEBP, RIFF size must not exceed the file, first chunk VP8 / VP8L / VP8X only. Header only: the SHA-256 is the caller's check. Tests: `flag-atlas.test.ts` (53); pinned export list and the purity scan list extended (`no-regression.test.ts`, `package-purity.test.ts`).
- **Tests run**: `packages/shared` and typecheck green; ~30 mutants, survivors only equivalent ones (top byte >= 0x80 of a PNG size).
- **Untested**: real encoder output (pngjs) and real WebP files (hand-built headers; the server tests use a PNG built with `node:zlib`).
- **Handover**: branch `feat/050-faction-flags-impl`. Next: T3 server catalog (`apps/server/src/service/maps.ts`).

## 2026-12-16 — M1 T3: atlas verification in the server map catalog
- **Changed**: `packages/shared` also exports `isFlagsDescriptor` (the one reading of the descriptor, moved out of `presentation.ts`; `checkPresentation` uses it). `apps/server/src/service/maps.ts`: `FLAG_FILE_NAMES`, `isFlagFileName`, `FlagAtlas`, optional `MapCatalog.flagAtlas(mapId, name)` (`undefined` unlisted map, `'absent'` no atlas of that name declared, `'unreadable'` declared but invalid, else verified bytes + sha256 read once). `load()` parses presentation.json and, when it has an own `flags` member, refuses the package (`map: null`, digest `''`) unless the descriptor is valid and the atlas exists, passes `checkFlagAtlasHeader` and has the declared sha256. `mapDigestBytes` is untouched (3 files). A stray `flags.png` in a package that declares none is never read or served. Tests: `apps/server/test/maps-flags.test.ts` (29) + `helpers/flag-fixtures.ts` (a valid PNG built with `node:zlib`, no image library).
- **Tests run**: `maps-flags` 29, `http-maps`, purity, canonical digests and protected pins green; typecheck green; 11 of 12 mutants killed (the survivor edited a comment).
- **Decisions for review**: presentation.json is parsed on every `load()` (0.1 ms for 22 KB; ~3 ms expected for the 8,778-municipality map) to avoid a text search that `\u0066lags` could evade; a presentation that is not a JSON object is treated as flagless (the catalog never validated presentation before). An invalid descriptor in `flagAtlas()` is `'unreadable'` (503), not 404.
- **Untested**: HTTP delivery (T4).
- **Handover**: branch `feat/050-faction-flags-impl`. Next: T4 route, router allowlist, `?v=` and cache headers.
