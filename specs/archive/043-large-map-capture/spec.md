# Spec 043 — Captures of maps with more than 8192 territories
Status: implemented (approved 2026-11-30, user: option A). Result: FR-770..FR-774 met; FR-775 met for round images, the full map of `spain-municipios` exceeds the 20 s limit; NFR-213 not met (see Measured result)
Tier: Light SDD (the viewer's renderer, `apps/web`; no server, protocol, sim or shared change, no map-format change, no new dependency). Depends on 038/040 (capture), 033 (many factions, 16-bit tables). Ids: FR-770..FR-775, NFR-213..NFR-215 (highest in use: FR-769, NFR-212).

## Context and goal
Round images and `/ff mapa` fail in production for `spain-municipios` (8778 territories). `checkCapabilities` refuses a package when `maxTextureSize < max(width, height, entries + 1, factions + 1)`, because the per-entry tables (`uKinds`, `uOwners`, `uOwnersBefore`, `uMarked`) and the faction colour table (`uColors`) are `N x 1` textures. The bot's headless Chrome runs SwiftShader, which reports 8192; real GPUs report 16384, so browsers draw the map and only the capture is refused (`data-capture=error`, no image).

Goal: captures of maps beyond 8192 territories work under SwiftShader, pixel-identical for every other map, and the viewer no longer needs a big texture for its tables on weaker GPUs.

## Approaches compared
| | A. 2-D tables in the renderer | B. Capture-only path |
|---|---|---|
| Idea | Every per-entry table becomes a `256 x ceil(N/256)` texture; the shader reads entry `i` at `(i & 255, i >> 8)`. | Keep `N x 1`, and in capture mode split the tables into chunks (several textures) or a second shader variant. |
| Limit after | Tables need at most 256 x 256 texels (N <= 65,535, the viewer's existing cap): any WebGL2 device. Only the id image still needs `max(width, height) <= maxTextureSize`. | Capture works; the viewer keeps the 8192 / 16384 wall for tables. |
| Code | One lookup helper in the shader (`tableCell`) and one constant, shared by all tables; `setOwners`/`setFront`/`setMarked` pad the byte arrays to `256 x rows`. One path everywhere, so the capture tests the same code the viewer runs. | Two shader paths or chunk selection per lookup; the capture path is code the viewer never exercises. |
| Risk | Touches the shader of the normal viewer: held by byte-comparing captures of every other map before/after (texel values are unchanged, only their address). Cost: one integer shift and mask per lookup. | Smaller blast radius, but twice the surface and the limit stays for real users. |

Recommendation: **A**. It is the direction already on the board (V3 lists it), it fixes the real cause (a 1-D layout of a 2-D-sized problem), it leaves one code path, and the regression risk is verifiable by pixel comparison.

## Functional requirements
- FR-770: THE per-entry tables (fill class, owner, earlier owner, marked) and the faction colour table SHALL be stored as 2-D textures `TABLE_WIDTH` (256) texels wide and `ceil(count / 256)` tall, row-major: entry `i` is at `(i mod 256, floor(i / 256))`. The count and ordering of entries and the 16-bit packing are unchanged.
- FR-771: THE shader SHALL read every table through one helper that maps an index to that cell; no other lookup of those tables SHALL remain (a source scan holds it).
- FR-772: `checkCapabilities` SHALL compare `maxTextureSize` with the id image width and height only (the tables never exceed 256 x 256); the refusal message and `texture-too-small` kind stay for an image larger than the device allows.
- FR-773: A package of 8778 territories SHALL pass the capability check under `maxTextureSize` 8192 (and under 2048, the WebGL2 minimum, given an image within it).
- FR-774: Maps already drawn SHALL look the same: for `dev`, `spain-provinces` and `world-countries` (round frames and full map) and for `world-1815` (round frame), the capture PNG is byte-identical before and after.
- FR-775: A real capture of `spain-municipios` (8778 territories) through the bot's driver (puppeteer-core + chrome-headless-shell, SwiftShader) SHALL produce a round image and a full map.

## Non-functional requirements
- NFR-213: A round image of `spain-municipios` completes within the capture time budget (the 20 s limit of 038; target <= 6 s cold end to end), measured with `apps/bot/test/real/capture-perf.ts`.
- NFR-214: The capture time of the other maps does not get slower beyond noise (median of 3 cold runs, `dev` and `world-countries`).
- NFR-215: Anti-spoiler and determinism unchanged: the change is renderer addressing only; future rounds still never reach the client, and `core/` stays pure (the index math is a pure function in `core/entries.ts`).

## Measured result (dev machine, SwiftShader, chrome-headless-shell, cold browser per capture, same matches before/after)
- FR-774: 12 captures byte-identical before and after (`dev` rounds 1, 3 + full; `spain-provinces` 2, 4 + full; `world-countries` 1, 3 + full; `world-1815` 2, 4 + full). The normal viewer on a real GPU (GTX 1650, max texture 16384) draws the same map region pixel for pixel (`spain-provinces`, round 3).
- NFR-214: times unchanged beyond noise (e.g. `world-countries` round 3: 1.9 s before, 1.8 s after; `dev` round 3: 4.9 s, 3.3 s).
- FR-775 / NFR-213 on `spain-municipios` (8778 territories, 52 factions, 4096 x 4096): before, every capture failed (`capture-failed`, texture 8192 < 8779). After, round images work: round 1 (Canary Islands) 3.0-4.3 s, round 3 7.2-8.4 s, round 2 9.6 s, round 4 12.9 s; full map 36 s with a 90 s limit, so it hits the 20 s limit of 038 (`capture-timeout`). The cost is label layout, not the textures: a CPU profile of round 4 (non-minified build) is `arcFootprint`, `orderedRuns`, `maybeFits`, `footprintFits`, `fits`, i.e. the centred-label layout over the territories in view (a wider frame brings thousands of municipalities into scope). The target <= 6 s holds for tight frames only.
- Follow-up (board): cheaper label layout for captures of maps with thousands of territories (a frame or the full map puts every municipality in scope).

## Out of scope
- Id images wider or taller than the device's texture size (that is V3 tiling); more than 65,535 entries or factions (the 16-bit tables, spec 033).
- Label layout speed for 8778 territories beyond what the budget needs (a follow-up if NFR-213 fails).

## Done criteria
- Tests: table cell math (`i -> (x, y)` for 0, 255, 256, 65535, rows count, round trip); packing into the padded arrays for owners, earlier owners, marked and colours; texture sizes (`256 x rows`) and unchanged `version` bumps (existing tests for `labels-render` and `capture-annex` adapted); `checkCapabilities` with 8192 and 8778 territories passes and a too-small image still refuses; shader scan: no `ivec2(i, 0)` lookup remains.
- Real capture of `spain-municipios` under SwiftShader within budget; byte comparison of the other maps before/after; before/after slider widget (desktop and mobile of the affected capture) per AGENTS.md.
- `npm run typecheck` and the full `npm test` green in the foreground. The PR sets `Status: implemented`, archives the spec, and updates `MEMORY.md` (the `spain-municipios` limit line), `docs/board.md`, `docs/lessons/web.md`.

## Open questions
- None blocking. Assumption to verify in the first step: the `spain-municipios` id image is within 8192 px on both sides (it is built from the same importer as the other maps); if not, the image itself would need V3 and this spec would stop and ask.
