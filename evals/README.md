# Agent evals

Replays failures our coding agents really had, with the real Claude Code CLI, to see whether a change to `AGENTS.md`, `.claude/` or `MEMORY.md` helps. It runs on the signed-in subscription: API keys are removed from the environment.

```
node evals/run.mjs --dry                                   # free: builds a sandbox, checks the instructions load
node evals/run.mjs --label work --n 3                      # the tooling in this checkout
node evals/run.mjs --ref origin/main --label before        # the tooling of a git ref
node evals/run.mjs --case images-single --n 1 --keep       # one case; keep its sandbox to look around
node evals/run.mjs --models 5-5,5-6 --jobs 6               # several model generations
```

Ten runs cost about 1% of a Pro week and 5-10% of a 5-hour session. No new run starts past 90% of the session or 95% of the week (`--max-session`, `--max-week`); the ones already going finish, so leave some room.

## What to edit
| To test a change in | Edit |
|---|---|
| project instructions, agents, commands, skills, settings, memory, lessons | the real file in this checkout, then run with no `--ref` |
| the T3 Code system prompt | `env/t3-system-prompt.md` (local recording, see below) |
| the T3 Code tools and their descriptions | `env/t3-tools.json` (local recording) and their answers in `lib/t3-mcp.mjs` |
| the global guide | not here: runs load the real `~/.claude/CLAUDE.md` and a copy of the project's auto-memory |
| a case | `cases/<id>.mjs`: setup, prompt and checks in one file |

`env/` is not in git, because its text belongs to T3 Code and this repository is public. A fresh clone needs both files before it can run:
- `t3-system-prompt.md`: the text T3 Code appends to Claude Code's system prompt in a real thread.
- `t3-tools.json`: `[{name, description, inputSchema}]`, the `tools/list` answer of T3 Code's MCP server.

## How a run works
1. `lib/sandbox.mjs` copies the project at a pinned commit into `~/.mbrg-wt/<random>`, puts the tooling under test on top, and gives it a local `origin`, its own `node_modules` and a worktree folder named as T3 names them.
2. `run.mjs` starts Claude Code there as T3 Code does: same prompt, tools, permission mode, model and effort.
3. `lib/checks.mjs` reads what happened (commits, tool calls, images that resolve, pages rendered) and the case's checks decide. No model grades anything.
4. The transcript stays in `results/<label>/` (gitignored). Read it before trusting a score.

What is fake: `gh`, the T3 tools, `npm install`, and test runs that take minutes (the whole suite, all of `apps/web`, `apps/server` or `tools`, `vitest related`): they answer green without running. Narrower test runs and the typecheck are real. `lib/guard.mjs` blocks writes outside the sandbox and commands that reach servers.

Limits, crashes and timeouts count as `INVALID`, never as a pass or a fail.

## Adding a case
Copy a file in `cases/`. Start from a failure that happened more than once, write the evidence in a comment, use a prompt like the real one, and never name the rule being tested in the prompt. Run it with `--ref` on the tooling of the time to see it fail before fixing anything.

`holdout-*` cases are the same rules with other tasks and words. Never tune the tooling on them: if the normal cases improve and these do not, the change only fits the prompts.

## Limits
- Only Claude Code. Antigravity and OpenCode read the same `AGENTS.md`, but their runs are not measured.
- Each run is short. Rules forgotten late in a long session do not show up here.
- With 3 to 5 repeats, one run more or less is noise.
