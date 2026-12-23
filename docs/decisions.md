# Decisions

Important architecture, product, design, data and workflow decisions. Short entries: problem, decision, discarded, cost and where.

## 2026-12-23 — Library insets on the outer edge by geographic direction

- **Problem:** library insets were placed wherever they fitted, so Canary/Madeira and Reunion/Mayotte landed in the Mediterranean between other chosen islands and their seas made Balearic/Corsican/Italian provinces absorb them.
- **Decision:** `planInsets` places every inset flush to the outer edge matching its real geographic direction relative to the main land, over open seeded sea with a clearance gap from chosen/context land and other insets. If it does not fit, the canvas is widened symmetrically (`margin` and `side` together) while keeping the main map's pixel scale and pixel-grid phase, so existing zones stay readable and unchanged. When wide enough, outlier clusters merge into the main view instead of duplicating grey context.
- **Discarded:** interior placements near the centroid; hiding insets between selected islands; widening `margin` without `side` (shrinks provinces below the 40 px readability rule and changes zone sets); per-map hardcoded inset lists.
- **Cost:** maps with far insets get a larger raster side (e.g. Europe West provinces 3584, France 2640, Europe South provinces 2640, Spain 2284, Ecuador/Mauritius 2482/2284) and slower conversions; the generator widens margins in coarse 0.02 steps to bound planning time.
- **Where:** `tools/build-map/src/library/country.ts` (`planInsets`, `widenedParams`), `region.ts` (`solveMode`), `apps/web/test/library-inset-placement.test.ts`; spec 052 `PROGRESS.md`.
