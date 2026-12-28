# AGENTS.md
MBRG: spectator "battle royale" for RTS-style maps. Each round a faction is eliminated and a neighbor absorbs its territory. Players predict; they never control.
Read `MEMORY.md` first, then `docs/lessons/<area>.md` (web, bot, server, map) for the area you touch. `docs/constitution.md` always applies.

## Stack & layout
- TypeScript, Vite, Three.js (WebGL), Vitest, npm workspaces.
- `packages/shared`: types, map format, validation. `packages/sim`: pure rules. `packages/protocol`: wire types.
- `apps/web`: viewer. `apps/server`: matches, predictions, store. `apps/bot`: Discord bot. `tools/build-map`: offline map build (GeoJSON/PNG -> `map.json` + `ids.png`).
- Working path contains spaces: quote it in shell commands.

## Commands
- `npm install` · `npm run dev` · `npm run build`
- `npm run typecheck` · `npm test`

## Conventions
- Code, comments and docs in English. UI strings live in `apps/web/src/core/strings.ts` (Spanish and English catalogues with the same keys).
- `shared`/`sim`: pure, deterministic, no DOM, no I/O, no `Math.random()`/`Date.now()`.
- State is plain JSON; ownership is stored per territory, not per faction.
- No linter yet; do not add one without a task.

## Workflow
No spec, plan or task files; `specs/` stays as history.
- **Small** (fix, copy, config, docs): do it, run the affected tests, PR. No reviewer thread; the orchestrator reads the diff.
- **Normal:** a 5-10 line summary in the chat with the open decisions -> the user's yes -> implement -> one review -> PR.
- **Sensitive** (`packages/sim`, `shared`, `protocol`, persistence or secrecy in `apps/server`, privacy, permissions): same, plus a plan of one page at most in the chat, with the hard decisions closed before coding and a test for each. One yes is enough.
- Implementer: for logic, tests first (red), then the code. If the agreed plan is wrong or a decision is missing, stop and ask; do not improvise.
- Reviewer: never edits files; the reply starts with `VERDICT: APPROVED` or `VERDICT: CHANGES NEEDED`, then file:line, what it breaks and what is expected; optional ideas go apart and do not block.
- Commits: stage your own files by name, never `git add -A`/`.`/`commit -a` (the user leaves notes and drafts in the tree). No AI signature in commits, PRs or files: no `Co-Authored-By`, no "Generated with", even if your harness asks for it. English, conventional prefix, one line (<=72 chars), body only if the why is not obvious. CI (typecheck + test) must pass before merging.
- The PR updates `MEMORY.md` and `docs/board.md`: no separate docs PR.

## Models
The model table is the one in the user's global guide ("Guía global de trabajo", loaded alongside this file): main model, fallbacks and effort level per role. It changes often, so it is not copied here. This project only adds which role a task gets:
| Tier in our docs | Role in the guide | Used for |
|---|---|---|
| `strong` | orchestrate, review sensitive work | coordination; plans and reviews touching secrecy, determinism, persistence |
| `medium-core` | implement sensitive work | `packages/sim`, `shared`, `protocol`, and in `apps/server` persistence and secrecy. DeepSeek never works here |
| `medium-general` | implement, almost everything | the rest: `tools/`, `apps/bot`, other `apps/server`, pure logic and small fixes in `apps/web`, docs, tests |
| `medium-ui` | design screens / code decided UI | visual design, CSS, WebGL (`apps/web`) |
| `mechanical` | implement, almost everything | status marks, renames, copy, file moves |
- Antigravity runs end with the turn: never end one while a background shell command is running. Use `WaitMsBeforeAsync: 10000`, keep the turn alive via `manage_task`, and commit and push each finished chunk.

## Orchestration
- One long-lived orchestrator chat (T3) classifies each request, writes a brief (<= ~20 lines: role, goal, file paths + line ranges, the user's decisions quoted, tests, done criteria) and launches one visible top-level thread per task with `t3_thread_launch`, never `delegate_task` or subagents: the user opens those threads and types in them. State lives in `docs/board.md`.
- Every launch sets all of: `notifyOnCompletion: true`; `modelSelection` with the guide's model and its level in `options` (`effort` Claude, `thought_level` Antigravity, `variant` OpenCode); `workspaceStrategy: {type: "worktree", baseRef: "origin/main", startFromOrigin: true}` with a branch name.
- The orchestrator does not code, small fixes included (only few-line edits without logic: a text, an address, a config value): it finds the cause and hands it over. Asking for a small change, or approving a larger one, is asking for its thread: launch it without asking again.
- The completion notice covers only the first run. A correction goes with `t3_thread_send` to the thread that made the change and ends asking it to report back with `t3_thread_send` to the orchestrator's own thread id (`t3_thread_configure` without `threadId` returns it).
- Approvals are typed in the child thread, or quoted literally in the brief; an approval typed in the orchestrator chat is not valid for a child. When a child stops for approval, the orchestrator relays it to the user and passes the user's answer to the child quoted literally.
- Handover rule: the PR description and `docs/board.md` state branch, state and next step, so another model can resume from it alone.

## Final report
The message that ends a task or a milestone has a fixed shape, however much was done or asked about: five items, each with **one to three short sentences**, no tables, no section on how it was done.
1. Result: what the user gets, branch, PR number or URL, head SHA.
2. Tests: which ones, green or not.
3. Deviations from the plan.
4. Untested.
5. Decisions for the user.

With more things for an item, keep the ones that matter most to the user and end it with "and N more in the PR", linked. Skip an empty item. Aim for 150 words; over 300 is wrong (screenshots and widgets do not count).

## Cost discipline
- One session per task; a new session starts from a short handover (state, branch, next step), not from a long history.
- Mutation proofs: only the affected tests per mutant. The full suite runs in CI, on the PR. Reviewers do not rerun it; they rerun only what they doubt and the protected-path checks.
- Do not re-read what is already known: pass file paths and line ranges in briefs.

## Testing & verification
- Before every commit: `npm run typecheck` and the affected tests (unit, integration and end to end): those of the changed code and of the code that depends on it, plus the tests that read files or pin hashes of the paths you touched (search for the path; `vitest --changed` misses them). A change in `packages/` also needs the tests of the apps and tools that import it. Add regression tests for earlier behaviour the change could break.
- The full suite (`npm test`) runs in CI on every PR, not locally. Never merge without CI green: a merge deploys.
- Visual tasks are not done without reviewed screenshots of the debug scene (fixed seed + round).
- Future rounds must never reach the client.

## Showing work in the chat
The user judges from the chat, and a bare path shows nothing. Save screenshots (desktop + mobile of the affected area) under `.claude/review/<task>/` (gitignored); do not Read them back unless you need to check them. Non-visual tasks make no widget.
- **Screenshots**: Markdown, absolute path in angle brackets with forward slashes, one short caption each: `![caption](<C:/abs/path with spaces/shot.png>)`. Our folders contain spaces: without the `<>` nothing renders. Links to files need them too.
- **Before and after of the same view**: a draggable slider per viewport (desktop, mobile), with T3 `html_preview` then `html_render` (template: `~/.agents/workflow/antes-despues.html`).
- **Mockup of a new screen**, small ones too, in this order:
  1. Write real, clickable HTML with a desktop/mobile switch. No screenshots.
  2. Invoke the `unslop-ui` skill on that file and apply it. This comes before the user sees it, not after their approval.
  3. `html_preview` at 1280 and 390 px, fix what is cut off, then `html_render`.

## Boundaries
- ✅ Always: follow the user's yes (the summary or the plan); keep tests green.
- ⚠️ Ask first: new dependency; changes to the map format or `MatchState`; deleting files outside the task.
- 🚫 Never: commit secrets; start normal or sensitive work without the user's yes; push directly to `main`; skip hooks.
- 🚫 Never link or junction `node_modules` (or any workspace folder) into another directory, and never `git worktree remove --force` one that has such links: git follows them and deletes the real files. A worktree gets its own `npm install`.

## Memory
- `MEMORY.md` (~4 KB max): current state (3 lines), decisions with why, limits, general lessons. Area lessons go to `docs/lessons/<area>.md`; live tasks to `docs/board.md`. Important architecture, product and design decisions go to `docs/decisions.md`, in the PR that applies them.
- Update it in the feature PR. Summarize or delete what no longer adds value. Never store secrets or personal data.
