# Spec 041 progress

## 2026-11-28 — parts 1 and 2 (bot), tests first
- Part 1 (FR-745..FR-752): `offerFor` gives one select for <= 25 candidates, menus in alphabetical runs for 26..250 (five per private message, ids `mbrg:pick:<kind>:<round>:g<n>`), the search window above 250 (label points to `/ff predict`). `resolveText` answers a miss with the 25 closest names (Damerau-Levenshtein on the whole name or its start) and every menu reply ends with the `/ff predict faction:` pointer. The shell sends the extra messages as follow-ups.
- Part 2 (FR-753..FR-757): the follower waits for the round image at most 6 s (`IMAGE_WAIT_MS`, timer from the receipt of the event), posts the announcement once with the image, text alone on failure or timeout (`image-missing`), a second post without the image when Discord refuses it (`image-post-failed`). The post-then-edit of spec 038 is gone. The countdown of the next message is corrected by how late the bot is against the server's timeline (`lateByMs`, anchors per channel reset on stream drop).
- Tests: `core-predict-menus`, `core-late-countdown`, `bot-flow-round-image` new; `bot-flow`, `core-actions-predict`, `bot-flow-capture` updated. `npm run typecheck` and `npm test` green (7017 tests).
- Untested: real Discord (never driven from automation): five menus + follow-up message, files on the plain-text fallback.
- Part 3 (FR-758..FR-760, capture labels) not started: PR #110 (spec 040) still open and touches the same capture code.
- Branch `feat/041-discord-rounds-ux`. Next: check #110; rebase on `main` once merged, then part 3 in `apps/web`, screenshots, docs, PR.
