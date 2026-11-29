# Spec 042 — Progress

## 2026-11-29 — Prototype and spec draft
- Read MEMORY, lessons, specs 038-041. Faction count of `world-1815`: 301 factions at start (302 owners in `world-1815-7`, the production package; `spec 033` said 302) > 250, so the search window of 041 is the approved behaviour; menus start at round 52.
- Local rig: server :8787 (maps dev, world-countries, world-1815-7 from `C:/Users/agarc/mbrg-import-data/out`, spain-provinces) and Vite dev :5180 (`VITE_MBRG_SERVER`), manual tool `apps/bot/test/real/capture-shots.ts` (new; `--records` lists a match's rounds). Before images: `.claude/review/042/opts/*__old.png`, options `__a/__b/__c`.
- Prototype in the working tree (UNCOMMITTED, switch `?style=old|a|b|c` read in `capture-main.ts`, to be removed once an option is chosen): `annexationFrameBox` + `captureCamera(minWidth)` in `core/capture.ts`; `uMarked`/`uMarkOn` white outline in `render/shader.ts` and `render/map-scene.ts` (`setMarked`); `captureLabelStrength` and `pinAlways` in `core/label-context.ts`; `start.annexedIds` in `ui/map-view.ts`; caption bar and locator in `ui/capture-main.ts`. `tsc -p apps/web` clean; no tests yet, `npm test` not run.
- Capture time in page with the prototype: 1.5-3.0 s (was 2-6 s) on this machine.
- Branch `feat/042-clearer-round-captures` · State: spec draft, waiting for the user's approval and option pick · Next: on approval, tests first (framing, quieting, caption text, shader gate scan), remove the style switch, keep only the chosen option, before/after slider, `capture-perf.ts`, unslop-ui, docs, PR.
