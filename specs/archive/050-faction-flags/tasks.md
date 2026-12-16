# Tasks 050 — Faction Flags
Plan: `plan.md`. Spec: `spec.md` (approved 2026-12-16). Status: approved 2026-12-16 (user: "si, apruebo").
One file per milestone; each task is at most 20–30 minutes and ends with tests green, a `PROGRESS.md` entry, and one commit.

## Milestones
| Milestone | File | Content | Tasks |
|---|---|---|---|
| M1 | `tasks-M1.md` | Shared format/validation (`packages/shared`) and server atlas verification, delivery & caching (`apps/server`) | 4 |
| M2 | `tasks-M2.md` | Viewer pure flag helpers, atlas loader, Option 3 HUD (legend, chips, duel callout) & round capture caption (`apps/web`) | 4 |
| M3 | `tasks-M3.md` | Deterministic PNG atlas packer, builder/importer wiring, public-domain flag catalogue + provenance, `world-countries` & `world-1815` builds, visual sign-off | 4 |

12 tasks in 3 milestones.

## Rules for every task
- Delivery: branch `feat/050-faction-flags` from `main`; one PR into `main` at the end; squash merge only on user approval with CI green.
- Commits: English, conventional prefix, one line (<= 72 chars).
- Tests first (red -> green), then code. Run affected tests per task; run `npm run typecheck` and `npm test` at the end of every milestone.
- Zero new runtime or build dependencies (NFR-260).
- Protected, byte-identical across all tasks: `packages/sim`, `packages/protocol`, `maps/dev`, `maps/spain-provinces`, `apps/bot`.
- Pure modules (`packages/shared/src/**`, `apps/web/src/core/**`, `tools/build-map/src/core/**`, `tools/build-map/src/importer/**`): no I/O, no DOM, no `Math.random()`, no `Date.now()`.
- Append a concise handover entry to `specs/archive/050-faction-flags/PROGRESS.md` after each task (what changed, tests run/result, untested items, branch/state/next step).
- One implementer session per milestone; one `strong` reviewer session per milestone.
- Visual tasks (M2/M3): save desktop (1280 px), mobile (390 px), and round-capture screenshots under `.claude/review/050-faction-flags/` (gitignored) and post them with a before/after slider widget.
