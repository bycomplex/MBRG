# Tasks 052 — Web Map Importer
Plan: `plan.md`. Spec: `spec.md` (approved). Status: draft 2026-12-21, awaiting approval. 35 tasks; read only the active milestone's file.

| Milestone | File | Tasks | Implementer | Reviewer |
|---|---|---|---|---|
| M1 Storage and validation | `tasks-M1.md` | 9 | `medium-core` | `strong` |
| M2 Private matches | `tasks-M2.md` | 8 | T2.1–T2.6 `medium-core`; T2.7–T2.8 `medium-general` | `strong` |
| M3 Import and play | `tasks-M3.md` | 10 | T3.1–T3.4, T3.9 `medium-general`; the rest `medium-ui` | `strong` |
| M4 Flags | `tasks-M4.md` | 8 | per task | `strong` |

Models (AGENTS.md table): `medium-core` and `medium-general` = `claude-sonnet-5-5`; `medium-ui` = `antigravity/gemini-4-neon` (`medium`); `mechanical` = `antigravity/gemini-4-hydrogen` (`low`); `strong` = `claude-opus-5-5`, fallback `antigravity/gemini-4-neon`. DeepSeek never touches a 🔒 task.

## Rules for every task
- One branch and one PR per milestone, from `main`; squash merge only with the user's approval. **A merge deploys to production**: do the milestone's deploy check, and start the next milestone after it.
- `MBRG_USER_MAPS` stays off in production until the user says otherwise.
- Tests first. **Run only the affected tests listed in the task, and add its regression tests** (user rule, 2026-12-21). No full suite per task or milestone. If the work touches a file the list does not foresee, add the tests that depend on it and note it in `PROGRESS.md`. `npm run typecheck` before every commit.
- Do not use `vitest related` on `packages/shared` or `packages/protocol`: both have a single index, so it selects nearly everything. Use the lists.
- A new source file is also covered by the source scans of its package (marked **[hand]**): run them whenever a file is added.
- Mutation proofs on 🔒 tasks: affected tests only.
- Never change: `packages/sim`, `maps/*`, `MatchState`, the three-file format, `apps/bot/src`. No new third-party dependency.
- Logs hold closed events only: no Discord id, map name, path or token.
- After each task: one commit (<= 72 characters) and one `PROGRESS.md` entry with branch, state, tests run, what is untested and next step.
- Visual tasks: screenshots under `.claude/review/052-<milestone>/`, posted with the before/after slider.

## Requirements held by every milestone
- FR-983, NFR-289 (predefined maps, bot, CLI unchanged): the "Regression" line of each task; T2.8 for the bot, T3.1 for the CLI.
- NFR-282 (core and secrecy): no edit under `packages/sim`; **[hand]** `server/{protected-files,seed-golden}` and `web/anti-spoiler` in any task that touches a file they read.
- NFR-287 (language): **[hand]** `web/strings-language` and the language scans of the package touched.
- NFR-288 (tests and visuals): fakes only, no live Commons call; T4.8 maps every requirement to its test.
