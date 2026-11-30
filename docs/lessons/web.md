# Lessons: web viewer (`apps/web`)
Read before touching the viewer, labels, the live model or the interface.

## Decisions
- Label layout is computed in the viewer; every label is white text + black 1 px halo (no contrast choice). The colour front expands from the contact border on round steps; manual stepping only.
- The reveal animation (spec 009) must not leak the victim early. Scores and winners reads wait for the reveal tours (a right guess names the victim).
- The viewer may depend on the workspace `@mbrg/protocol`; live modules never import `@mbrg/sim` (D30).
- NFR-43 round-change budget is 200 ms (D20, user). The browser is 1.6-2x slower than Node: measure in the browser before promising a budget.
- Kept as they are (user, 2026-11-15): camera and label `minPx` on phone.
- Goldens (009): `tours.json` is independent (BigInt model); `tour-frame-pins.json` are regression pins made by the code under test; both are hand-run via `npx tsx`. NFR-63 is held by pinned SHA-256 of earlier goldens and `maps/dev`.

## Lessons
- Live model: the retry/reconnect policy lives in the pure model (inputs failed/opened/bytes/dropped/tick; effects arm-timer/open-stream{via}). A protocol-fault resync must not reset the failure count on a mere byte or read (only an accepted frame does), or a bad server gives a 1 s loop.
- Name internal fields `outcome`, not `kind` (the NFR-28 scan lists every `kind:` literal). The panel scan (live-view-tour) forbids the word `view` in any attribute/dataset value. The production-build scan forbids `invalid-round`/`invalid-seed` strings in shipped code.
- Every STRINGS key must be used by code: add a string in the task that uses it.
- The wire decoder refuses candidates outside `living`: fixtures with d >= 2 use living factions.
- A model flag that outlives the view (`touring`) can only be conservative (an extra no-op `complete-tour`).
- A per-second panel refresh must not rebuild buttons (keyboard focus): key the rebuild on a signature.
- A real phone differs from emulators: `100vh` (large viewport) vs `height:100%` (visible) made the label canvas drift; both canvases share one box. Emulators never show it.
- Regexes written through a bash heredoc lose their backslashes: use `toContain` or the Write tool.
- The MCP browser pane throttles rAF while hidden: frame stats are valid only with the pane visible (16.7 ms). A browser pass with a hidden pane gives no valid timing.
- A squash-merged base branch conflicts a stacked PR: merge the base with `-X ours`, then check the diff is only the PR's own work.
- Faction colouring (`core/colors.ts`): large ocean sea zones (e.g. 54 countries on `world-countries`) form cliques larger than the viewer's palette (20 colours since spec 033; it was 12), so `assignFactionColors` keeps land neighbours strict and relaxes sea-only candidates to a least-used fallback (`FR-141` amendment 2026-11-23). A deterministic procedural last resort (`core/palette.ts`) only covers land neighbours that exhaust the curated colours.
- E2E screenshots without a desktop browser: headless Chrome `--screenshot --window-size=W,H` (a `file://` URL is fine), but measure the page first — the window height is a guess otherwise.
- Capture mode (038): `?capture=1` wins over every other scene in all builds; it must not import the clock or use `requestAnimationFrame` outside `frame-loop` (NFR-33 scans), so it waits for frames through `createFrameLoop`. Give `createMapView` the camera through `start.cameraFor(index)`: calling `setCamera` after creation schedules a second WebGL frame (about +1.5 s under SwiftShader).
- Capture layout (040): a fixed camera needs the label layout of only the regions whose land meets the view (+32 px) and, per faction, only the tier kind (far / close) its zoom reads (`layoutScopeOf`, `MapViewInput.start.layoutForCamera`); `resolveRoleGroup` already culls candidates outside the view, so the PNG is byte-identical. The unread kind is still computed when the read kind is empty (the draw's first tier comes from the other kind). The camera is built before the layout for this. Full map: ~3 s of its time is software raster of ~9 M pixels, not labels.
- Round capture (042): the annexed land is the record's `transferred` (territory ids), outlined by a gated shader band (`uMarked`/`uMarkOn`, like the pick outline); `start.annexedIds` and `start.quietNames` are set only for a round frame with a record, so full maps and round 0 stay byte-identical. The frame is built from the annexed main pieces plus the absorber's land within 1 % of the map width, clipped to that window, min width 3 %: framing the whole absorber zoomed out to a continent (Russia) or dropped the conquest (Spain / Dominica). Names: a capture has one zoom, so `captureLabelStrength` turns the fade into a switch (>= 50 % of the viewer opacity: 40 %, else out); pinned = full. A caption is a DOM bar over the canvases (screenshots include it). `start.annexedIds` must be passed to `createMapView` as ids: the entry index only exists inside it, so a set filled in `cameraFor` is too late for `start`.
- Per-entry and faction tables (043): 2-D textures `TABLE_WIDTH` (256) wide, padded to whole rows, read in the shader only through `tableCell(i)`; the texel offset is the slot index, so `packOwnerTable` is unchanged. A 1-D `N x 1` table needs `maxTextureSize >= N` (SwiftShader: 8192). Only the id image still needs `max(width, height) <= maxTextureSize` (V3 tiling beyond). Texture tests read the first `count * bytes` bytes of the padded data. A byte-identical PNG before and after (same server, same matches, two viewer builds served by `vite preview`) is the check for any shader-addressing change; wide capture frames of an 8778-municipality map cost 7-13 s of centred-label layout, not texture work.
- Kill browsers and dev servers by PID only (never `Stop-Process msedge`); check :5173 before starting a dev server.

## Open
- No connecting-state timeout, no live-net read timeouts, no SSE parser line cap (user's order, spec 008).
- Hand tests left for later (user): (1) on a real phone, results/right-wrong/points stay hidden until the tour ends and the chip shows the place (`2.º`) (FR-449); (2) a NEW match shows the 5 s wait after predictions close (FR-450; old matches keep L2 = 15 s); (3) chip density at 360 px with long names; short-L1 and frame figures of 009 not browser-checked.
