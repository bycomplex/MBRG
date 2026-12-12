# Spec 047 — Fast wide-frame round captures
Status: implemented (approved 2026-12-12, user: "vale" on option A). Result: FR-810..FR-815 and NFR-227..NFR-230 met; all 6 PNGs byte-identical; wide frames cut from 4.56–5.57 s to 2.47–2.92 s cold on dev machine.
Tier: Light SDD (viewer capture mode in `apps/web` only; no bot, server, protocol, sim, shared or map-format change; no new dependency). Depends on 038 (capture mode), 040 (camera-scoped layout), 042 (round captures), 044 (capture territory scope), 045 (late round image). Ids: FR-810..FR-815, NFR-227..NFR-230 (highest in use: FR-809, NFR-226).

## Context and goal
When a round conquest spans a large or spread-out faction (for example Russia or a colonial empire on `world-countries` or `world-1815`), the round frame opens to almost the whole map. Every faction and territory enters the camera-scoped layout of spec 040, so the capture takes ~5.2–5.6 s on the dev machine and ~9.5 s on the Coolify host (~1.4–2× slower), missing the bot's 6 s announcement budget (spec 041/045) and forcing the image to be edited in late.

Goal: bring wide-frame round captures on `world-countries` and `world-1815` down to close-frame speed (well within the 6 s budget on the Coolify host, ~2–2.8 s cold on the dev machine) with **no visual regression** (byte-identical PNGs) and no slowdown on close frames.

## Measured baseline (2026-12-12, dev machine, cold chrome-headless-shell 155, SwiftShader, production build, median of 3)
| case | frame | runs (ms) | median (ms) |
|---|---|---|---|
| `wc-wide-1` | `world-countries` r53 (Perú ← Rusia, whole-world 1.00×, scale 0.391) | 5261 / 5573 / 5739 | **5573** |
| `wc-wide-2` | `world-countries` r85 (Kazajistán ← Bangladés, wide 1.29×, scale 0.504) | 4559 / 4482 / 4833 | **4559** |
| `wc-close` | `world-countries` r1 (close frame, scale 13.02) | 1833 / 1853 / 1846 | **1846** |
| `w1815-wide-1` | `world-1815` r62 (Maori ← Tuʻi Tonga, whole-world 1.00×, scale 0.220) | 5196 / 5107 / 5245 | **5196** |
| `w1815-wide-2` | `world-1815` r80 (Denmark ← Russian Empire, wide 1.93×, scale 0.423) | 5043 / 5180 / 5356 | **5180** |
| `w1815-close` | `world-1815` r1 (close frame, scale 13.02) | 2823 / 2757 / 2633 | **2757** |

## Profile findings (Node layout breakdown, same seed 42 rounds)
Two sources of strictly unused work account for **91–98 %** of the label layout time on wide frames:
1. **Unrendered territory tiers (~25–28 % of layout time):** at `scale <= fadeStart * detail` (≤ 1.5 at 1600×900), territory labels have opacity 0 and are never drawn, and below `closeStart` (0.85) single-piece close-tier reuse is never read. Yet 106–244 non-subordinate territories are still laid out (602–1050 ms in Node).
2. **Sub-minimum-height factions and tiers (~65–72 % of layout time):** at wide zoom, a label is only drawn when `height * scale >= minPx` (9 px), requiring `height >= 24` on `world-countries` (scale 0.391) and `height >= 41` on `world-1815` (scale 0.220). Every far-zoom faction tier is bounded above by the exact area-share cap (`factionHeightCap(area, aspect, 1/10)`). On `wc-wide-1`, 114 of 140 in-scope factions have a maximum possible height below 24; on `w1815-wide-1`, 231 of 239 are below 41. Likewise, long full-name tiers of visible factions whose cap is below `min(minHeight, tierThreshold)` are laid out and immediately discarded.

Simulated Node layout totals (`before → exact pruning`):
- `wc-wide-1`: 3801 ms → **150 ms** (25×) · `wc-wide-2`: 2938 ms → **321 ms** (9×) · `wc-close`: 32 ms → 31 ms
- `w1815-wide-1`: 3759 ms → **85 ms** (44×) · `w1815-wide-2`: 3359 ms → **131 ms** (26×) · `w1815-close`: 263 ms → 259 ms

## Options evaluated
- **A. Exact visibility pruning in capture mode (recommended):** skip territory layout when territory opacity is 0 (`scale <= fadeStart * detail`), skip factions whose maximum possible far-zoom height is below `minPx / scale` when close tiers are not read, and skip individual far-zoom candidate tiers whose cap is below `min(minHeight, tierThreshold)` when skipping cannot alter later candidates. Byte-identical PNGs, zero visual trade-off, pure `core/` change.
- **B. Cheaper/stricter far-zoom label tiers (drop medium labels at wide zoom):** not needed — exact pruning already reduces layout to 85–321 ms without removing any legible label. Can be revisited later as a pure design choice if desired.
- **C. Cache layout per `(match, round)`:** each round is captured once (and PNG-cached by the bot); faction layout changes every round, so a per-round cache never hits on a new round and adds stale-cache complexity. Dropped.

## Users
- **Player / spectator in Discord**: receives wide-frame round images together with the announcement instead of as a late edit.
- **Operator**: wide-frame captures finish within the 6 s budget without new infrastructure, dependencies or caches.

## Functional requirements
- FR-810: WHILE in capture mode with a fixed camera and faction-only names, WHEN the capture camera scale is at or below the territory fade-in start (`fadeStart * detail`), THE SYSTEM SHALL skip territory label tier computation completely.
- FR-811: WHILE in capture mode with a fixed camera and close-zoom faction tiers are not read (`scale <= closeStart * detail`), THE SYSTEM SHALL compute the minimum visible label height `minHeight` from `minPx / scale` and SHALL skip any faction whose maximum possible far-zoom height (from its main region area and shortest measured candidate aspect) is below `minHeight`.
- FR-812: WHILE computing far-zoom faction tiers under a capture scope with `minHeight > 1`, THE SYSTEM SHALL skip any candidate display form whose area-share height cap is below `min(minHeight, tierThreshold)`, EXCEPT when a later candidate could be affected by the aspect-ratio step rule, so the visible tiers stay exact.
- FR-813: THE SYSTEM SHALL produce the same capture image as before: for wide frames (`wc-wide-1`, `wc-wide-2`, `w1815-wide-1`, `w1815-wide-2`), close frames (`wc-close`, `w1815-close`), and full-map captures, the PNG after the change SHALL be byte-identical to the PNG before it.
- FR-814: OUTSIDE capture mode (debug scene, live scene, round steps, reveal tours, frozen start), THE SYSTEM SHALL compute territory and faction label layouts exactly as today.
- FR-815: THE SYSTEM SHALL NOT read any new endpoint or future round data (anti-spoiler unchanged).

## Non-functional requirements
- NFR-227: Cold wide-frame round captures (`wc-wide-1`, `wc-wide-2`, `w1815-wide-1`, `w1815-wide-2`, median of 3, chrome-headless-shell + SwiftShader) complete in ≤ 3.5 s on the dev machine (targeting ≤ 6 s on the ~1.4–2× slower Coolify host).
- NFR-228: Close-frame round captures (`wc-close`, `w1815-close`) and full-map captures do not get slower beyond noise (median of 3).
- NFR-229: All pruning logic lives in pure, deterministic functions (no DOM, clock or randomness) with unit tests covering equivalence and edge cases.
- NFR-230: No new dependencies; `npm run typecheck` and `npm test` pass in the foreground.

## Edge cases
- Floating-point boundary at `minPx / scale`: `minHeight` is verified so `(minHeight - 1) * scale < minPx`, preventing off-by-one omission of a label right on the 9 px boundary.
- `minHeight > tierThreshold` (e.g. `w1815-wide-1` where `minHeight = 41 > 36`): per-tier pruning caps at `min(minHeight, 36)` so the early-stop at height 36 behaves identically to unscoped layout; whole-faction pruning still skips any faction with `capMax < 41`.
- Medium zoom (`closeStart < scale <= fadeStart`): territory layout is skipped, and single-piece factions compute their close tiers directly without losing reuse accuracy.
- Absorber faction on a wide frame: if the absorber's main region is tiny (`capMax < minHeight`), it was already invisible on the map (below `minPx`); its name still appears in the bottom caption bar (spec 042).

## Out of scope
- Visual redesign of wide-frame labels (raising `minPx` or hiding legible medium labels), persistent layout caches, changes to `apps/bot`, `apps/server`, `@mbrg/sim`, `@mbrg/protocol`, or map format.

## Done criteria
- Unit tests (written first) proving: (a) territory skip at `scale <= fadeStart * detail`; (b) whole-faction `minHeight` skip and boundary precision; (c) per-tier `minHeight` skip including the `minHeight > 36` and `0.92` aspect-ratio edge cases; (d) exact equivalence of `resolveFrameLabels(applyLabelContext(...))` with and without pruning across `dev`, `spain-provinces`, `world-countries` on wide, medium, blend and close cameras; (e) source scan ensuring non-capture scenes are untouched.
- Real cold-Chrome SwiftShader before/after benchmark (median of 3) on all 6 cases (`wc-wide-1`, `wc-wide-2`, `wc-close`, `w1815-wide-1`, `w1815-wide-2`, `w1815-close`) plus byte-identity check of all PNGs, before/after screenshots and slider widgets posted in chat.
- `npm run typecheck` and `npm test` green in the foreground; spec marked `implemented` and archived, `MEMORY.md`, `docs/board.md`, and `docs/lessons/web.md` updated in the PR.

## Measured result (2026-12-12, dev machine, cold chrome-headless-shell 155, SwiftShader, production build, median of 3, same seed 42 matches)
| case | before median (ms) | after runs (ms) | after median (ms) | delta | PNG SHA-256 |
|---|---:|---|---:|---:|---|
| `wc-wide-1` (`world-countries` r53, whole-world 1.00×) | 5573 | 2467 / 3321 / 2438 | **2467** | **-56 %** | identical (`B0EB01E4E4CF`) |
| `wc-wide-2` (`world-countries` r85, wide 1.29×) | 4559 | 3835 / 2784 / 2322 | **2784** | **-39 %** | identical (`5F023940C912`) |
| `wc-close` (`world-countries` r1, close) | 1846 | 1774 / 1812 / 2042 | **1812** | -2 % | identical (`4383990EE58B`) |
| `w1815-wide-1` (`world-1815` r62, whole-world 1.00×) | 5196 | 2985 / 2598 / 2779 | **2779** | **-47 %** | identical (`FDBEF9730E46`) |
| `w1815-wide-2` (`world-1815` r80, wide 1.93×) | 5180 | 2998 / 2532 / 2915 | **2915** | **-44 %** | identical (`A69B7FCF287F`) |
| `w1815-close` (`world-1815` r1, close) | 2757 | 2676 / 2811 / 2616 | **2676** | -3 % | identical (`4A94808EF1B1`) |

- Tests: `apps/web/test/capture-visibility-scope.test.ts` (10 tests: `minVisibleHeight`, `captureVisibilityScope`, per-tier pruning including `minHeight > 36` and `0.92` aspect band, real-map equivalence across `dev`, `spain-provinces`, `world-countries` on wide/medium/blend/close cameras, source scan). Full suite: `npm run typecheck` green; `npm test` 7135 passed, 8 skipped (496 files).
- Not measured directly on the Coolify host (would require creating a throwaway Coolify app; estimated ~3.5–4.8 s there at 1.4–2×, comfortably within the 6 s budget).

## Open questions
- None (option A approved and implemented).
