# Lessons: server, protocol, persistence (`apps/server`, `packages/protocol`)
Read before touching the server, the protocol, scoring or the store.

## Decisions
- `tsx` + `@types/node` are dev deps of `apps/server`; engines >=24, `.nvmrc` 24 (any raise goes to the user).
- Only `store/` uses `node:sqlite`; only `scheduler.ts` has timers; one transaction per decision, publish after commit.
- Playable matches (spec 011): operator matches have no lobby; forced round phase 2 = min(L1, F), A earlier; client namespace `player` is reserved; the plain token lives only in the 24 h memo row (the table keeps the digest); public matches are never `manual` (the hand run uses a long clock timing + host `advance`); only named players appear in who-guessed-right; open-lobby cap at creation, public-running cap at start.
- Server default forced phase is 5 s (`DEFAULT_FORCED_PHASE_SECONDS`); the test server uses `MBRG_FORCED_PHASE_SECONDS=10` and the user keeps 10 s for now. Making 10 s the default needs a Full-SDD spec.
- A relative `MBRG_MAPS` path resolves from `apps/server` (npm workspace cwd): use an absolute path or the server answers `map-validation`/`invalid-map`.
- `startServer` of the test helpers builds TWO fake schedulers on the same fake clock: the hub's (exposed as `harness.scheduler`, heartbeats only) and the service's (`harness.base.scheduler`, where the match steps are armed). Driving the clock through the wrong one moves nothing; the e2e harness (spec 023) uses `base.scheduler`.

## Lessons: tests and traceability
- Twins keep ONE secret (the commitment is public) and differ by round seeds, so they run in process.
- Fake-random secrets force round 1 (d = 1): old fixtures that predict an absorber or rely on L1 need a secret in 00-1f.
- A test file must not declare a function named like an import (`join`). The event encoder refuses extra members, so a secret cannot ride in an event.
- A write-order bug is caught only by pinning the order of writes per transaction. A fault test needs a failure INSIDE the transaction (`failWrite`) to see a publication moved before the commit.
- A self-tracing test file is excluded from `tracedIds`: closing ids named only there need `TRACED_HERE`. A test that closes an id only the ledger file names needs that id in the self-traced list. Partial ids need part-named titles.
- Use a box object for values assigned in `store.transaction` callbacks. Tests must not depend on the SQLite warning.
- `withTempDir` is sync only (use `withTempDirAsync`, and close servers/readers INSIDE its body before it removes a database file on Windows). Child-process tests kill by PID in `finally`.
- A claimed "(HTTP)" part needs a wire test. A mutation pattern can match the wrong statement: check the failing files name the intended one. A mutation test of a refusal path needs an assertion on the OTHER key too.
- In-memory stores cannot be read back: wrap the store to record writes, and read a closed file database.
- A defence-in-depth check (service re-checks what the route checked) hides a removed route check: test each layer with a stub that accepts anything.
- A golden generator must not share code with the code under test. A golden re-pin is verified by a script comparing old and new JSON (only numbers, digests, added events). Scripts with backticks or `${}` go in an `.cjs` file in the scratchpad, not `node -e`/heredoc.

## Lessons: HTTP, stream, scoring
- Bound EVERY request body and send `Connection: close` on a reply while a body over 4,096 is unread; answer Node's own 431/400/408 in a `clientError` handler. The log has closed error fields only (no message, no stack).
- `main.ts` exits through a flush; shutdown logic is in `http/shutdown.ts` with injected deps; a `res` 'close' hook closes connections that go idle. A pipelined request behind an in-flight one reaches a kept-alive connection during shutdown.
- A hub's open is ONE synchronous turn (read, register, write); the gauge place is taken at stage 1 and released in a `finally` unless the hub took it.
- Windows: 1,000 sockets opened at once overflow the listen backlog: open in batches of 100. Kill tests use `process.execPath` + `--import tsx` and a blocking listener (`fixtures/kill-child.ts`), never POSIX tools.
- Scoring: the core stays pure; `performStep` returns `scored` descriptors (n, d, winner) and the shell scores stored predictions inside the decision transaction; `persist` calls `putResults` only for a phase with rows (a no-prediction match keeps its old write sequence).

## Lessons: per-server history (spec 024)
- The server never learns a Discord server id: the bot sends the community key (lowercase hex SHA-256 of the id) only in request BODIES; the key is read by the history read alone (source scan pins the files that name `communities`). A new read of it needs its own spec and its own scan.
- Finish instant = `matches.last_step_ms` of a finished match; a step run on time keeps its SCHEDULED instant (up to `TOLERANCE_MS` before the commit), so a match is listed only once SETTLED (`last_step_ms < now - TOLERANCE_MS`). That is what keeps a walk's snapshot exact.
- The snapshot guarantee breaks if the wall clock jumps BACKWARD by more than `TOLERANCE_MS` in the middle of a walk (a match finishing then could carry an instant older than the walk's head, and join or skip the walk). Accepted: a stepped clock is an operator fault, a slewed one is fine; any change to the settled bound must keep "a later finish always sorts newer than the head".
- Statement-count tests count Store method calls (a Proxy), the SQL per method is pinned by the query-plan test; a test that plays a full match takes an explicit 120 s timeout (the suites run in parallel).
- The ranking (spec 025) takes its head from the same settled read (`historyAfter` with `now - TOLERANCE_MS`) and needs no bound of its own: a later finish carries an instant `>= clock - TOLERANCE_MS`, strictly newer than a settled head, so it can never tie with it; only matches already stored at the first read can tie, and those are in the snapshot from page 1 (`ranking-snapshot.test.ts`). The proof of a snapshot test needs a match INSIDE the tolerance at the first read: without it the settle rule is not exercised.

## Lessons: ranking by time window (spec 027)
- The floor of a windowed walk is the server clock at its first page and travels in the cursor (6-part key): two fresh walks read at different clock instants have different cursors by design, so a twin test compares a walk with itself and reduces the cursor to order, head and period index.
- The floor filters rows AFTER the index walk: a windowed page costs as much as an all-time page of the same community (the statements and their number are equal, the plans index-only). A stored per-window aggregate is the later spec if a community outgrows read-time work.
- A repeated `period` member in the raw body is refused by name at the body-level repeat guard (`http/body.ts`), like `joinPolicy` and `community`; the parsed reader cannot see a raw duplicate.

## Lessons: accounts, avatars, maps
- Accounts (048): Discord OAuth2 `identify` + PKCE, server-side sessions (digests), cookie `mbrg_session` (`SameSite=Lax`, Path = prefix of the redirect URI). Off unless all four `MBRG_DISCORD_*`/`MBRG_VIEWER_ORIGIN` vars are set. A web player signed in is `discord:<id>`, the bot's player. Credentialed calls need viewer and server on ONE origin (the server never sends `Allow-Credentials`). Schema v6 is not reversible without `user_version=5`.
- Avatars & Profile (049): live Discord avatar hash enrichment from `accounts` on public match reads and SSE replays (never persisted in `events`, so updates/deletion apply at once); schema v7 additive index `results_by_player (player_id, match_id)`; `GET /account/profile` own session only (`401 unauthorized`), finished matches only.
- Faction flags (050): flag atlas is served at `/maps/:id/<file>?v=<sha256>` (immutable only when `v` matches the bytes, else 1 h).

## Lessons: private user maps, server side (spec 052 M1)
- Off by default (`MBRG_USER_MAPS`): off, the four `/account/maps` routes are not in the table (`unknown-path`), `/config` and every public reply are byte-identical, startup events unchanged. Settings are read and checked even while off.
- Upload = a route body kind (`upload`): every refusal (session, origin, rate, `Content-Length`, cap, slot, quotas, validator room) happens BEFORE the first body byte and closes the connection. Listener `requestTimeout` 65 s; normal bodies keep their own 30 s timer (platform's 408 bytes); an upload has 60 s in total. Coolify's Traefik also cuts at 60 s.
- Validation never runs on the main loop: one child process per job (`--import tsx`, `--max-old-space-size`, `env: {}`, IPC for the verdict, never stdout), parent queue = 1 running + N waiting. Out of memory means `package-too-heavy` (the package's fault); crash, garbage or shutdown means `unavailable`; timeout is SIGKILL + `validator-timeout`.
- The daily quota is charged ONLY inside the commit transaction (`insertUpload`), which re-checks every quota with the real size; folder moves first (rename into `maps/<mapId>/<versionId>`), the row second; a failure removes the folder. A kill between the two leaves a folder with no row: the start sweep removes it (it skips the versions being committed).
- Another account's map, a deleted one, an unknown or malformed id, and `flags.png` all answer the same `unknown-map` bytes (no oracle). Files are served `private, no-store`, read through ids only; the map's name is never part of a path.
- Account deletion sets `owner` NULL (`ON DELETE SET NULL`); the sweep (start + hourly) removes such maps, their unreferenced versions and the folders without rows. A version a match is bound to is never deleted (`deleteMapVersion` refuses).
- Source scans over all of `src/**` (`service-seam`, `service-steps`, `config-secrecy`, `store-purity`, `core-purity`, `http-purity`) and the pins (`config-unchanged` hashes `protected-files.json`) must be run when a source file or a pinned file changes; the task lists do not name them. Timers only through `startTimer` in `scheduler.ts`; nothing but `main.ts` writes to the process output.
- Tests: `inProcessValidator()` runs the child's own `runJob` in the test process (fast, with hooks to stall, refuse or fill the queue); the real child is covered by `validator-child.test.ts` and one end-to-end test. `apps/server/scripts/validator-perf.ts` is the by-hand measurement (not in CI).
- Adding a file under `packages/shared/src` or `packages/sim/src` (or editing one) needs the pins updated: `protected-files.json` (count and hashes; `index.ts` changes its hash with every export) and the hash of that JSON pinned in `server/{config-unchanged,client-only-compat,client-name-compat}`. Run `server/{protected-files,lobby-secrecy,client-name-compat,client-only-compat,config-unchanged,config-secrecy}` and `packages/{sim,shared}` `purity`/`language`/`no-regression` in the task that adds the file; the task lists do not name them (M1 found them in CI). First confirm the only pinned files that changed are the intended ones.
- Races of the upload commit: the account can be deleted while the child validates (check it inside the transaction, answer `unauthorized`); a sweep can run between the `mkdir` of a new map folder and the `rename` (the map id is held in `committingMaps`).

## Lessons: private matches (spec 052 M2)
- A match on a user map is bound to one version (`match_map_versions`); load it through `BoundMaps` by that binding, never by the map's active pointer. Every public read (`listMatches`, history, ranking) excludes bound matches by the binding.
- Pending edits promote in `settleUserMap` when the last lobby/running match ends (finish, halt, expiry, and at start); a map with no owner is never promoted.
- With the switch off but the user-maps folder present, private matches still load and the sweeps still run.
- Every new route or service method (M3, M4 too) breaks pins that the task lists do not name. Route table: `server/{config-unchanged,client-name-compat,client-only-compat}` (also read by `http-{accounts,history,ranking}`, `server-shutdown`). Service method list: `server/{service-create,service-seam,service-no-recovery}`. Run them all.
- A map name is NFC everywhere past `readUploadHeader`; its readers refuse any other form, so never store an unnormalized one.
