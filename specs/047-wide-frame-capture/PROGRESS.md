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
