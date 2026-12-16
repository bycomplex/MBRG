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
