# Spec 047 — Progress

## 2026-12-12 — Profiling, baseline and spec draft
- Read `MEMORY.md`, `AGENTS.md`, `docs/constitution.md`, `docs/lessons/web.md`, `docs/lessons/bot.md`, `docs/board.md`, and archived specs 038, 040, 041, 042, 043, 044, 045, 046. Next free spec number: `047` (highest FR/NFR in use: FR-809, NFR-226).
- Installed worktree dependencies (`npm install`) and verified `npm run typecheck` is green on baseline (`7a8121c`).
- Profiled wide-frame round captures in Node (`.claude/review/047/profile-layout.mts`, `.claude/review/047/analyze-opts.mts`, gitignored) on `world-countries`, `world-1815` (`world-1815-7`), and `spain-municipios` (`spain-municipios-5`). Found that 91–98 % of wide-frame layout time is strictly unused work: (1) territory tiers computed when `scale <= fadeStart * detail` (opacity 0, close reuse unused below `closeStart`), and (2) factions & long-name tiers whose exact `factionHeightCap` is below `minPx / scale`.
- Measured real cold-Chrome SwiftShader baseline (`.claude/review/047/bench.mts`, median of 3, 1600×900, `dist-before` built from `7a8121c`):
  - `wc-wide-1` (r53, whole-world 1.00×): 5573 ms (5261 / 5573 / 5739)
  - `wc-wide-2` (r85, wide 1.29×): 4559 ms (4559 / 4482 / 4833)
  - `wc-close` (r1, close): 1846 ms (1833 / 1853 / 1846)
  - `w1815-wide-1` (r62, whole-world 1.00×): 5196 ms (5196 / 5107 / 5245)
  - `w1815-wide-2` (r80, wide 1.93×): 5180 ms (5043 / 5180 / 5356)
  - `w1815-close` (r1, close): 2757 ms (2823 / 2757 / 2633)
- Wrote `specs/047-wide-frame-capture/spec.md` (`Status: draft`, Light SDD, FR-810..FR-815, NFR-227..NFR-230). No application code modified yet.
- Branch `feat/047-wide-frame-capture` · State: spec draft with measured baseline, waiting for user approval typed in this thread · Next: upon user approval, write tests first (red), implement exact visibility pruning in `apps/web/src/core/label-readable.ts`, `label-context.ts`, and `ui/map-view.ts`, run `npm run typecheck` and `npm test`, run after-benchmark + byte-identity check + visual before/after slider widgets, and open PR.

## 2026-12-12 — Approved (Option A) and implemented
- User approved Option A ("vale").
- Tests first (`apps/web/test/capture-visibility-scope.test.ts`, 10 tests, 8 failed red before implementation).
- Implemented exact visibility pruning in `apps/web/src/core/label-readable.ts` (`minVisibleHeight`, `LayoutScope.minHeight`, whole-faction `factionHeightCap < minHeight` skip when `!scope.close`, per-tier `cap < min(minHeight, threshold)` skip with `0.92` band guard and `!scope.close` guard), `apps/web/src/core/label-context.ts` (`captureVisibilityScope`: skips territories when `scale <= fadeStart * detail` and attaches `minHeight`), and `apps/web/src/ui/map-view.ts` (chains `captureVisibilityScope` when `factionsOnly` is true).
- Caught and fixed a subtle blend-zone (`0.85 < scale < 1.0`) interaction during TDD: passing `minHeight` to `computeRegionTiers` while `scope.close === true` could empty `far` tiers and cause `readableRoundLabels` to fall back to `closeTiers[0]`, merging `factor` to 1. Restricting `farMinHeight` to `!scope.close` fixed it cleanly.
- Verified `npm run typecheck` green and full `npm test` green (7135 passed, 8 skipped, 496 files).
- Real cold-Chrome SwiftShader benchmark (median of 3, `dist-before` vs `dist-after`, same seed 42 matches):
  - `wc-wide-1`: 5573 → **2467 ms** (-56 %) · `wc-wide-2`: 4559 → **2784 ms** (-39 %) · `wc-close`: 1846 → **1812 ms** (-2 %)
  - `w1815-wide-1`: 5196 → **2779 ms** (-47 %) · `w1815-wide-2`: 5180 → **2915 ms** (-44 %) · `w1815-close`: 2757 → **2676 ms** (-3 %)
  - All 6 PNGs verified 100 % byte-identical via SHA-256.
- Interactive before/after slider + timing chart rendered in chat (`html_preview` + `html_render`).
- Untested: direct Coolify host run (estimated ~3.5–4.8 s at 1.4–2×, inside the 6 s budget).
- Branch `feat/047-wide-frame-capture` · State: implemented, archived to `specs/archive/047-wide-frame-capture/`, PR open waiting for user review and explicit word to merge (merging deploys). · Next: user review & merge approval (or optional Coolify host measurement if requested).
