# Spec 045 — Progress

## 2026-12-04 — Diagnosis and spec draft
- Cause: on the production host a `spain-municipios` round capture takes 5.6-7.8 s; the 6 s wait of 041 FR-754 expires and the late image is discarded (figures in the spec's Context).
- Evidence: `docker logs -t` of the bot container (read only), the live match's public events, and `.claude/review/round-image-missing/host-timing.mjs` piped into the bot container (captures of already applied rounds 2, 7 and 21, run only in the first 20 s of a minute so the bot's own capture was not competed with; no browser of the script left running, nothing written).
- Local rig (gitignored): `.claude/review/round-image-missing/repro.mts <mapId> <mapDir> <rounds> <i> <l1> <l2>` with a viewer build for `http://127.0.0.1:8791` in `dist/`; `spain-municipios` package `mbrg-import-data/out/spain-municipios-5` has production's map digest. Harness trap: polling the server anonymously exhausts the 120/min limit and captures fail with 429; poll with the operator credential.
- A second local run on a loaded dev machine (launch 12 s): captures queued behind each other and most rounds missed; not representative, but it shows the backlog case of the spec's edge cases.
- Tests: none run (no code change). `npm install` done in this worktree.
- Branch `fix/round-image-missing` · State: spec draft, uncommitted, waiting for the user's approval · Next: on approval, tests first, bot change (`io/follower.ts`, `io/capture.ts` to report a reason), repro, PR.

## 2026-12-10 — Approved (option A) and implemented
- User: "Sí, haz la opción A".
- Code (`apps/bot` only): `core/capture.ts` (`Missed`, `ImageMissReason`, `imageLateLine`, `imageMissingLine`), `io/capture.ts` (`request(job, missed?)` tells why there is no image), `io/follower.ts` (`addLateImage`: one edit of the announcement, after it was posted). The bare `image-missing` log line is gone.
- Tests: late image, late failure, refused edit, refused image post, match finished / channel stopped, two late rounds out of order, failed post of a late announcement (`bot-flow-round-image.test.ts`); the reasons of the service (`io-capture.test.ts`). The FR-754 "the late image is never added" test was replaced. The log scan of `bot-scans.test.ts` now also allows the two image-line functions. Tests and code were written in one pass (no red run); 7 mutants checked afterwards, 6 killed at once and the 7th by an added test.
- Repro with the real server, viewer, follower and Chrome (`spain-municipios`, 15 s rounds, fake Discord): at dev-machine speed 5/6 in time and round 3 late, added by edit at 6.9 s; with 4 s added to each shot (a stand-in for the slow host) 6/6 late and 6/6 added at 6.5-7.4 s. No double post.
- Untested: real Discord; the production host with this change.
- Branch `fix/round-image-missing` · State: PR open, waiting for the user's review and word to merge (merging deploys) · Next: merge on the user's word, then one real match on `spain-municipios` and read the `image-late` / `image-missing` lines.

