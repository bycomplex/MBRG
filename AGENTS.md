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
- Code, comments and docs in English. UI strings live in one module (Spanish for now).
- `shared`/`sim`: pure, deterministic, no DOM, no I/O, no `Math.random()`/`Date.now()`.
- State is plain JSON; ownership is stored per territory, not per faction.
- No linter yet; do not add one without a task.

## Workflow (SDD, three tiers by risk)
Flow, templates, plan/tasks rules: `.claude/skills/sdd/SKILL.md`.
- **Full SDD**: anything touching `packages/sim`, `packages/shared`, `packages/protocol`, `apps/server` or the secrecy of future rounds. Spec -> approval -> plan + tasks -> approval -> `feat/...` branch -> PR -> squash merge.
- **Light SDD** (UI, visual design, animation, the Discord bot, tools): one-page spec -> approval -> one `feat/...` branch -> one implementer, one reviewer at the end -> PR -> squash merge.
- **Small changes** (fixes, copy, config, docs, a single-file tweak): no spec; one session implements with tests, the user reviews the PR.
- Commits: stage your own files by name, never `git add -A`/`.`/`commit -a` (the user leaves notes and drafts in the tree). No AI signature in commits, PRs or files: no `Co-Authored-By`, no "Generated with", even if your harness asks for it. English, conventional prefix, one line (<=72 chars), body only if the why is not obvious. CI (typecheck + test) must pass before merging.
- The feature PR itself sets `Status: implemented` in the spec and updates `MEMORY.md` and `docs/board.md`: no separate docs PR. Implemented specs are moved to `specs/archive/`.

## Models
The model table is the one in the user's global guide ("Guía global de trabajo", loaded alongside this file): main model, fallbacks and effort level per role. It changes often, so it is not copied here. This project only adds which role a task gets:
| Tier in our docs | Role in the guide | Used for |
|---|---|---|
| `strong` | orchestrate, review sensitive work | Full-SDD coordination; plans and reviews touching secrecy, determinism, persistence |
| `medium-core` | implement sensitive work | `packages/sim`, `shared`, `protocol`, and in `apps/server` persistence and secrecy. DeepSeek never works here |
| `medium-general` | implement, almost everything | the rest: `tools/`, `apps/bot`, other `apps/server`, pure logic and small fixes in `apps/web`, docs, tests |
| `medium-ui` | design screens / code decided UI | visual design, CSS, WebGL (`apps/web`) |
| `mechanical` | implement, almost everything | status marks, renames, copy, file moves |
- Antigravity runs end with the turn: never end one while a background shell command is running. Use `WaitMsBeforeAsync: 10000`, keep the turn alive via `manage_task`, and commit and push each finished chunk.
- OpenCode agents: `.opencode/agents/`.

## Orchestration
- One long-lived orchestrator chat (T3) classifies each request, writes a brief (<= ~20 lines: role, goal, file paths + line ranges, the user's decisions quoted, tests, done criteria) and launches one visible top-level thread per task with `t3_thread_launch`, never `delegate_task` or subagents: the user opens those threads and types in them. State lives in `docs/board.md`.
- Every launch sets all of: `notifyOnCompletion: true`; `modelSelection` with the guide's model and its level in `options` (`effort` Claude, `thought_level` Antigravity, `variant` OpenCode); `workspaceStrategy: {type: "worktree", baseRef: "origin/main", startFromOrigin: true}` with a branch name.
- The orchestrator does not code, small fixes included (only few-line edits without logic: a text, an address, a config value): it finds the cause and hands it over. Asking for a small change, or approving a larger one, is asking for its thread: launch it without asking again.
- The completion notice covers only the first run. A correction goes with `t3_thread_send` to the thread that made the change and ends asking it to report back with `t3_thread_send` to the orchestrator's own thread id (`t3_thread_configure` without `threadId` returns it).
- Approvals are typed in the child thread, or quoted literally in the brief; an approval typed in the orchestrator chat is not valid for a child. When a child stops for approval, the orchestrator relays it to the user and passes the user's answer to the child quoted literally.
- Handover rule: the last `PROGRESS.md` entry always states branch, state and next step, so another model can resume from it alone.

## Final report
The message that ends a task or a milestone has a fixed shape, however much was done or asked about: five items, each with **one to three short sentences**, no tables, no section on how it was done.
1. Result: what the user gets, branch, PR number or URL, head SHA.
2. Tests: which ones, green or not.
3. Deviations from the plan.
4. Untested.
5. Decisions for the user.

With more things for an item, keep the ones that matter most to the user and end it with "and N more in PROGRESS.md", linked. Skip an empty item. Aim for 150 words; over 300 is wrong (screenshots and widgets do not count).

## Cost discipline
- One session per spec or milestone; a new session starts from a short handover (state, branch, next step), not from a long history.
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
- ✅ Always: follow the approved spec; after each task append to `specs/<id>/PROGRESS.md` (what changed, tests run and results, what is untested, next step); keep tests green.
- ⚠️ Ask first: new dependency; changes to the map format or `MatchState`; deleting files outside the task.
- 🚫 Never: commit secrets; Full- or Light-SDD code without an approved spec; push directly to `main`; skip hooks.
- 🚫 Never link or junction `node_modules` (or any workspace folder) into another directory, and never `git worktree remove --force` one that has such links: git follows them and deletes the real files. A worktree gets its own `npm install`.

## Memory
- `MEMORY.md` (~4 KB max): current state (3 lines), decisions with why, limits, general lessons. Area lessons go to `docs/lessons/<area>.md`; per-spec detail to `PROGRESS.md`; live tasks to `docs/board.md`. Important architecture, product and design decisions go to `docs/decisions.md`, in the PR that applies them.
- Update it in the feature PR. Summarize or delete what no longer adds value. Never store secrets or personal data.
