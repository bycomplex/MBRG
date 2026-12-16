# Tasks 048 — M3 Web and docs
- [x] **T11. Account module.** FR-825, FR-826, FR-827 (web side), FR-839
  - Done when: `account.ts` unit tests with a fake `fetch` cover signed-out, signed-in, sign-out, delete and disabled; only account calls and the signed-in join send credentials.
- [x] **T12. Header control, delete confirmation, failure message.** FR-835, FR-836, FR-838
  - Done when: Landing and Create Match show the control only when `signIn` is on; screenshots (desktop + mobile, signed out and signed in) under `.claude/review/048/` are reviewed.
- [x] **T13. Join prefill.** FR-837
  - Done when: a signed-in Join shows the display name and joins as `discord:<id>`; a signed-out Join is unchanged (screenshot + test).
- [x] **T14. Docs and hand run.** (docs done 2026-12-14; real production hand run passed 2026-12-15) NFR-237, done criteria
  - Done when: `docs/deployment.md` lists the variables and the Discord redirect setup with placeholders; `MEMORY.md`, `docs/board.md` and `Status: implemented` updated in the PR; the user's production hand run is recorded in PROGRESS.md.
