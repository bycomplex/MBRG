# Spec 044 — Capture time on maps with thousands of territories
Status: implemented (approved 2026-11-30, user: "ok", "okey", "si, dale" in the spec thread; decisions 1-3 as proposed). Result: FR-776..FR-785 met; NFR-216..NFR-219 met on the dev machine (see Measured result); production host not measured
Tier: Light SDD (the viewer's capture mode in `apps/web`; the bot's pace choice in `apps/bot`; no server, protocol, sim or shared change, no map-format change, no new dependency). Depends on 038/040 (capture), 041 (6 s image wait), 042 (faction-only names), 043 (2-D tables; PR #116, this branch is stacked on it). Ids: FR-776..FR-785, NFR-216..NFR-219 (highest in use: FR-775, NFR-215).

## Context and goal
Since spec 043, `spain-municipios` (8778 territories, 52 factions) is captured under SwiftShader but slowly. Measured on the dev machine (cold browser, real capture service, same match): round images 5.3-11.8 s (rounds 1-5: 8.2, 11.8, 8.1, 7.2, 5.3 s), full map 37.4 s (> the 20 s limit of 038). Spec 041 FR-754 drops an image not ready 6 s after `round-applied`, so on this map most round announcements would go out text-only. The 043 CPU profile puts the cost in the centred-label layout (`arcFootprint`, `orderedRuns`, `maybeFits`, `footprintFits`) of every municipality in view.

Goal: round images of `spain-municipios` inside the 6 s budget and its full map inside the 20 s limit, with every capture pixel-identical to today, and a bot that does not promise a pace the map cannot keep.

User decisions (2026-11-30): do 1 and 2 below, in this order of risk; 3 only as a decision section.

## 1. Lay out only the territory labels a capture can draw
A capture draws faction names only (041). In `applyLabelContext` with `capture` set, every territory draw is dropped when the territory is *subordinate* (`isSubordinateTerritory`: its name differs from its owner's faction name), and the absorber's homeland territory when pinned. Everything the capture reads of the territory tiers is therefore:
- (a) `readableRoundLabels` territory draws, filtered as above; and
- (b) `territoryReuse` (spec 037/039): a faction made of ONE piece takes its close-zoom tiers from the territory placement of that piece's entry, only when `territoryReuse.names[entry] === faction name`. That entry is owned by that faction and has its name, i.e. it is NOT subordinate.

So the capture needs territory tiers only for entries with an owner whose name equals the owner faction's name in the captured round table (always a name already among the faction names). The other territory tiers, and the text aspects measured for their names (`measureAspects` of every municipality name), are never read. The capture's table is known before the layout (`start.owners`), so the viewer builds it first and passes a `territory(entry)` predicate in the `LayoutScope` of 040. It applies only when the capture flags are set (`layoutForCamera` + `factionLabelsOnly`, no frozen start); the regular viewer, debug scene, live scene, steps and tours keep the full layout.

**Prototype, measured** (dev machine, SwiftShader, cold browser per capture, same server and matches, two viewer builds): all 18 captures byte-identical (`dev` r1, r3, full; `spain-provinces` r2, r4, full; `world-countries` r1, r3, full; `world-1815` r2, r4, full; `spain-municipios` r1-r5 + full).

| `spain-municipios` capture | before | after step 1 |
|---|---|---|
| round 1 / 2 / 3 / 4 / 5 | 8.2 / 11.8 / 8.1 / 7.2 / 5.3 s | 4.0 / 3.7 / 4.9 / 4.2 / 2.9 s |
| full map 4096 px | 37.4 s | 11.4 s |
Other maps: one run each, within noise (e.g. `world-countries` r3 2.3 -> 2.4 s, `dev` r3 2.7 -> 2.2 s, `spain-provinces` r2 1.7 -> 1.5 s; `world-1815` r4 2.3 -> 3.8 s in a single run, to be confirmed by the median of 3 in NFR-217).

## 2. The bot limits the pace by the map's size
Decision: **lift** (not hide) so the slash command stays static: when images are enabled and the map has at least `LARGE_MAP_TERRITORIES` = 2000 territories, a creation asked as `fast` is made with the timing of `normal`, and the lobby message says so in one Spanish sentence. `normal` and `slow` are untouched. Why 2000: the five maps hold 87 (`dev`), 59, 201, 905 (`world-1815`, round images 2.2-3.7 s) and 8778 territories; none lies between 905 and 8778, the capture cost grows with the territories in view, and the production host is about 1.4-2x slower than the dev machine (spec 040: 3.7-5 s against 2.5 s), so 4.9 s here is 7-10 s there, beyond the 6 s a fast pace (10 s prediction window) can spare.
- Count: the bot reads `GET /maps/<id>/map.json` (a public file the server already serves, like the `ids.png` and `presentation.json` it reads today) once per map per process and keeps the number of `territories`. If it cannot be read, nothing is lifted and the creation goes ahead as asked. No server change.
- Server bounds and the web create screen stay as they are (client-only matches take no captures).

## 3. Decision only: per-map territory-layout cache (NOT implemented here)
Idea: cache the territory layout per map, key = `mapDigest` + `LAYOUT_VERSION` (a constant bumped whenever label rules change), with a test pinning the layout hash of `maps/dev` so the rules cannot change without bumping the version. Options: a derived `layout.json` next to `map.json` (map-format change) or a cache the bot injects into the page; both are "ask first" (AGENTS.md). Recommendation: **do not build it**. After step 1 the capture lays out almost no territories, so the cache would save nothing the capture still pays: the remaining layout is the faction half, which depends on the owners of every round and cannot be cached by map (spec 040). Revisit only if, on the production host, wide round frames of `spain-municipios` still exceed 6 s after 1 and 2; then the first thing to measure is the faction half, not a territory cache.

## Functional requirements
Viewer (capture mode)
- FR-776: WHILE the viewer is in capture mode with faction-only names and a fixed camera (a round or full capture), THE SYSTEM SHALL compute territory label tiers only for the territories that have an owner and whose name equals the name of their owner's faction in the captured round, and SHALL leave the others without tiers.
- FR-777: WHILE FR-776 applies, THE SYSTEM SHALL measure the text aspects of the faction names and of the kept territory names only.
- FR-778: THE SYSTEM SHALL draw the same faction labels as before: the close-zoom tiers a single-piece faction takes from its territory (spec 037) come from a kept territory, so reuse is unchanged.
- FR-779: OUTSIDE that mode (viewer, debug scene, live scene, round steps, reveal tours, a frozen start) THE SYSTEM SHALL lay out every territory exactly as today.
- FR-780: THE SYSTEM SHALL produce the same capture image as before: for `dev` (rounds 1, 3, full), `spain-provinces` (2, 4, full), `world-countries` (1, 3, full), `world-1815` (2, 4, full) and `spain-municipios` (rounds 1-5, full), the PNG is byte-identical before and after, same server and matches.
Bot
- FR-781: WHEN a member creates a match as `fast`, images are enabled and the map has at least 2000 territories, THE SYSTEM SHALL create it with the timing of `normal` (same `paceTiming` rule against the server bounds).
- FR-782: WHEN FR-781 applies, THE SYSTEM SHALL add one Spanish sentence to the lobby message saying that the pace was changed to normal because the map is very large; otherwise the lobby message is unchanged.
- FR-783: THE SYSTEM SHALL take the territory count from the server's `map.json` of the map, read once per map and kept; IF it cannot be read or is not a valid map, THEN it SHALL not lift and SHALL create the match as asked.
- FR-784: `normal` and `slow` creations, the server's public bounds and the web create screen SHALL be unchanged; the choice is a pure function of (pace, territory count, images enabled).
- FR-785: THE decision of section 3 SHALL be kept in this spec; no cache, `LAYOUT_VERSION` or map-format change is implemented.

## Non-functional requirements
- NFR-216: A round image of `spain-municipios`, any of rounds 1-5, completes in <= 6 s cold end to end on the dev machine (median of 3), and its full map within the 20 s limit of 038 (prototype: 2.9-4.9 s and 11.4 s). The production host is slower (about 1.4-2x): its result is reported, not promised; if it exceeds 6 s there, section 3 is the next decision.
- NFR-217: The capture time of `dev`, `spain-provinces`, `world-countries` and `world-1815` does not get slower beyond noise (median of 3 cold runs, round image and full map).
- NFR-218: Anti-spoiler and determinism unchanged: no new input reaches the viewer (the capture's own owner table, already public); `core/` stays pure (the predicate is a pure function of the table and the texts).
- NFR-219: The new sentence lives in the bot's single strings module (Spanish); no custom id, log line or cache key names a member, server or key; the map count is not secret.

## Measured result (dev machine, SwiftShader, chrome-headless-shell, cold browser per capture, median of 3, order before/after per pass, same server and matches)
- FR-780: 18 captures byte-identical before and after, checked on the final build (`dev` r1, r3, full; `spain-provinces` r2, r4, full; `world-countries` r1, r3, full; `world-1815` r2, r4, full; `spain-municipios` r1-r5 + full).
- NFR-216, `spain-municipios` round image: r1 7.4 -> 3.7 s, r2 11.6 -> 3.6 s, r3 8.1 -> 4.8 s, r4 6.8 -> 4.1 s, r5 5.4 -> 2.8 s; full map 39.0 -> 11.7 s (limit 20 s).
- NFR-217, other maps (before -> after, round / full): `dev` r1 2.3 -> 1.7 s, r3 2.1 -> 1.7 s, full 5.4 -> 5.3 s; `spain-provinces` 1.7 -> 1.8 s, 1.5 -> 1.5 s, full 2.2 -> 2.2 s; `world-countries` r1 2.8 -> 2.8 s, r3 2.2 -> 2.2 s, full 6.3 -> 5.8 s; `world-1815` r2 2.4 -> 2.5 s, r4 2.2 -> 2.3 s, full 9.2 -> 9.9 s (inside the spread of the runs, 8.8-10.0 s).
- Tests: `capture-territory-scope.test.ts` (12: predicate, equivalence of the capture draws on `dev`, `spain-provinces` r20 and `world-countries` r100 for far, blend, close and wide cameras with the absorber pinned or not, only non-subordinate territories get tiers, scans); bot `core-large-map-pace.test.ts` and `bot-flow-large-map.test.ts` (14). Mutants killed: predicate always false / always true, threshold `>`, images-off check removed, lifting `normal` too, no count cache.
- Not measured: the production host (about 1.4-2x slower than the dev machine in spec 040's table). If wide frames of `spain-municipios` exceed 6 s there, section 3 stays the next decision, starting with the faction half of the layout.

## Out of scope
- Faster layout algorithms, the cache of section 3, a different capture size for the full map, the production host measurement (a follow-up if NFR-216 fails there).

## Done criteria
- Tests, tests first: (a) `placeReadableTerritories` with the predicate computes exactly the kept entries and their tiers equal the unscoped ones; (b) equivalence on `maps/dev` and `maps/world-countries` plus a synthetic map with territory names equal and unequal to their factions: for round-like, close-zoom and full cameras, the final labels of `resolveFrameLabels(applyLabelContext(draws, capture))` are equal with and without the predicate (including a close-zoom single-piece faction that reuses its territory); (c) the capture flags set the predicate and nothing else sets it (source scan of `capture-main` / `map-view`); (d) bot: lift at 1999 / 2000 / 8778 territories, not for `normal`/`slow`, not with images off, not when the count is unreadable, the lobby sentence only when lifted, the count read once per map; fake server serving `map.json`; strings scan. Mutants: predicate always true / always false, threshold off by one.
- Real captures through the bot's driver under SwiftShader: byte comparison of FR-780, median-of-3 cold times of NFR-216 / NFR-217 in `PROGRESS.md`, before/after slider widget (desktop and mobile of a round capture of `spain-municipios`) per AGENTS.md.
- `npm run typecheck` and the full `npm test` green in the foreground. The PR sets `Status: implemented`, archives the spec, and updates `MEMORY.md` (the `spain-municipios` limit line), `docs/board.md` (row "Capture time on maps with thousands of territories") and `docs/lessons/web.md` / `bot.md`. Merging deploys: only on the user's word, after #116.

## Decisions for the user (answer with the approval)
1. Threshold 2000 territories and "lift fast to normal + sentence in the lobby" (instead of removing `fast` from the command): ok?
2. Targets: round image <= 6 s on the dev machine (prototype 2.9-4.9 s) and full map within 20 s (prototype 11.4 s): ok? The host may still be slower, see NFR-216.
3. Section 3 recorded as "do not build" with the revisit condition above: ok?
