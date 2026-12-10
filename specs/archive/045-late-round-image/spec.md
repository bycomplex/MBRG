# Spec 045 — A late round image is still added
Status: implemented (approved 2026-12-10, user: "Sí, haz la opción A")
Tier: Light SDD (`apps/bot` only; no server, protocol, sim, shared, viewer or map change, no new dependency). Depends on 038/041 (round images), 044 (capture time). Supersedes the last clause of spec 041 FR-754. Ids: FR-786..FR-792, NFR-220..NFR-221 (highest in use: FR-785, NFR-219).

## Context: why rounds go out without image
Production match of 2026-12-04 (`spain-municipios`: 8778 territories, 52 factions, `normal` pace), evidence read from the bot's timestamped container log, the match's public events and captures timed inside the bot container:
- 17 of the first 29 rounds had no image. Every `image-missing` line is 6.1-6.2 s after the server's `round-applied`: the 6 s wait of FR-754 ran out.
- No `capture-timeout`, `capture-failed`, `capture-refused`, `capture-oversize`, `image-post-failed` or `stream-dropped` in the log: the captures succeed, later than 6 s, and FR-754 throws the image away.
- Capture time on the host (cold browser): round 2 5.6 s, round 7 6.7 s, round 21 7.8 s. Browser launch is 0.15 s and all downloads end within 0.6 s of navigation; 4.8-7.2 s is the viewer computing and drawing under SwiftShader. A warm browser gives the same times (5.2 / 6.6 / 7.5 s), so pre-launching or keeping the browser open fixes nothing.
- Not the cause: the forced-absorber path (round 1 was forced and missed the same deadline; it asks for its image like any round), the anti-spoiler guard, browser restarts, rate limits.
- Local reproduction (real server, built viewer, real follower and capture service, 15 s rounds): `spain-provinces` 10/10 with image (1.6-3.5 s); `spain-municipios` on a quiet dev machine 8/10 (2.8-5.5 s; round 9 took 16.7 s, round 10's capture failed).
This is spec 044's open risk (NFR-216: the host is slower than the dev machine). A 6 s limit that drops the image cannot be met reliably there, so the behaviour approved in 041 has to change.

## Goal
Every applied round whose capture succeeds ends up with its image, in its one announcement, without holding the next prediction window any longer than today.

## Options
- **A (proposed): wait 6 s as today, and add a late image by editing that same message.** Rounds that make 6 s look as today. A slow round shows text first and the picture lands in it a moment later (host: about 0-2 s after, sometimes more): the message grows and the channel shifts, which 041 set out to avoid; it now happens only to slow rounds, instead of them having no picture.
- B: raise the wait to 10 s. No edit, but the next prediction window loses 4 more seconds on slow rounds (about 25 s left after a round at this pace) and slower captures are still lost.
- C: make the capture faster than 6 s on the host. A further layout/render profiling task with no guarantee: it needs roughly 30 % less in-page time on the rounds measured.

## Functional requirements (option A)
- FR-786: WHEN the round image is ready within 6 s of the receipt of `round-applied`, THE SYSTEM SHALL post the announcement once with it, as FR-753 says today.
- FR-787: IF it is not ready then, THEN THE SYSTEM SHALL post the announcement as text and go on with the following events at once, exactly as today.
- FR-788: WHEN the capture of FR-787 later gives an image, THE SYSTEM SHALL add it to that round's own announcement by one edit of that message, keeping its text and embed; it SHALL NOT post a new message. This also holds if the match has finished or the channel has stopped following meanwhile (the message is that of a round already announced).
- FR-789: IF the capture gives nothing (its own 20 s limit, failure, refusal, over size, shutdown) or the edit is refused, THEN the announcement SHALL stay as text: no retry, no error text in the channel.
- FR-790: THE SYSTEM SHALL add a late image only after the announcement was posted, and never when the post with the image of FR-786 was refused and repeated without it (FR-755).
- FR-791: FOR every announcement posted without its image, THE SYSTEM SHALL log one line when the outcome is known: `image-late round=<k> map=<id> ms=<elapsed>` when the edit adds it, else `image-missing round=<k> map=<id> reason=<timeout|failed|refused|oversize|closed|post-refused|edit-failed> ms=<elapsed>`; elapsed counts from the receipt of the event.
- FR-792: THE capture limits, queue, cache, `/ff mapa`, the countdown correction of FR-756 and the pace rule of 044 SHALL be unchanged.

## Non-functional requirements
- NFR-220: Anti-spoiler unchanged: the late image is of the round of the message it joins, already revealed (FR-719); nothing new is asked of the server.
- NFR-221: The log line holds no match id, channel, user, guild, key, token, address or server text.

## Edge cases
- Two slow rounds in a row: each image joins its own message, whatever order they finish in.
- Captures slower than the round interval queue up (one at a time): images arrive later, each in its own message; a capture over 20 s is dropped and logged.
- Bot restart while a capture is pending: that round stays text (nothing is persisted).
- Message deleted or permission lost before the edit: `edit-failed`.

## Out of scope
- Faster captures on the host (option C), images for rounds already posted without one, retries of a failed capture.

## Done criteria
- Tests first against the fake server and fake capture: in time (one post, no edit); late (text post, next events not held, one edit on that message, no second post); late then failed; edit refused; refused image post gives no late edit; match finished / channel stopped before the image; two late rounds finishing out of order; each log line and reason; strings/log scans. The FR-754 test "the late image is never added" is rewritten.
- `npm run typecheck` and full `npm test` green in the foreground; repro run on `spain-municipios` showing a late edit.
- PR sets `Status: implemented`, archives the spec, updates `docs/board.md`, `docs/lessons/bot.md`, `MEMORY.md`. Merging deploys: only on the user's word.

## Decision
Option A (user, 2026-12-10).
