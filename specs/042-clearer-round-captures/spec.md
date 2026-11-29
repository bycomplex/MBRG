# Spec 042 — Clearer round captures
Status: draft (waiting for the user's approval and pick of option 1, 2 or 3)
Tier: Light SDD (the viewer's capture mode and, for the caption, nothing in the bot; no server, protocol, sim or shared change, no new request, no new dependency). Depends on 038 (map images), 039 (framing, label context), 040 (capture speed), 041 (faction-only captures). Ids: FR-761..FR-770, NFR-209..NFR-212 (highest in use: FR-760, NFR-208).

## Context and goal
The user looked at two production round images of `world-1815` (Australia, Papu, East Indies) and could not tell who had annexed whom:
1. **Nothing says who annexed.** The absorber is lit and the rest of the map is dimmed, but since 041 every name is drawn at full strength, so a few hundred tribe names compete with the one that matters. The annexed land is the same colour as the absorber's, so its edge is invisible.
2. **Too far for small territories.** The frame is never narrower than 20 % of the map and, since 039, leaves out the annexed land when it is a distant tiny island (Dominica taken by Spain). A 4-pixel territory (Malta) is a dot.
3. **Ghost names.** The faint diagonal names ("Papu", "East Indies", "United Kingdom of Great Britain and Ireland") are half-faded names.

What those names are: every name in a capture is a **faction** name (the owner of that land: a country, colony or, in `world-1815`, a tribe). A **province** (territory) is one map unit; a faction owns one or more. `Papu`, `East Indies` and the long British name are factions; Aboriginal names such as `Mardu` are one-province factions, so faction and province name coincide. They look faded because the viewer fades faction names as the camera zooms in (province names take over) and a capture sits in the middle of that fade at its fixed zoom: a ghost, neither there nor gone.

Goal: a round image says at a glance who annexed (name + colour), what was annexed (white outline) and where (frame close enough, locator when asked), with no half-faded names.

## Spec 041 report (Discord menus)
`world-1815` starts with **301 factions** (302 owners in the package, one is the unowned claim; 300 rounds). The approved rule (041, user) is menus up to 250 candidates and the search window beyond, so with 301 alive the Predict button opens search, as seen. Menus appear from round 52 (the first round with 250 alive or fewer), and for the absorber question at any round (its candidates are neighbours). Not a bug: no change.

## Users
- **Player / spectator in Discord**: reads the round from the image alone, also on a phone.
- **Operator**: no slower capture, no way to see an unreceived round.

## Options (pick one; screenshots in the thread, files in `.claude/review/042/opts/`)
All three share FR-761..FR-764 and FR-768 (base). They differ in what the image adds:
- **Option 1, focus**: base only.
- **Option 2, focus + caption** (recommended): base + a bottom bar `■ Ngarla anexiona Thalanyji` (■ = the absorber's colour). It is the only way to name the annexed faction (its name is not drawn on the map), and the only text that survives when the absorber's own land is outside the frame (Spain / Dominica).
- **Option 3, focus + caption + locator**: option 2 + a small whole-map thumbnail (top right, 320 px wide) with the frame marked, so a tiny territory is placed on the world.

## Functional requirements
Base (all options), round captures of rounds >= 1 only
- FR-761: THE round frame SHALL hold the main pieces of the annexed land (the round record's `transferred`) and, around them, the absorber's land that lies within a reach of 1 % of the map width (at least half the annexed box's larger side); it SHALL be at least 3 % of the map width wide (was 20 %), with the 15 % margin and the aspect rules of 038 unchanged, and SHALL NOT widen to the whole of a far-flung absorber.
- FR-762: THE annexed land SHALL be outlined in white, 3 screen pixels wide, inside its outer edge (the borders it shares with the absorber's own land are outlined too, so the reader sees what was added); the absorber stays lit and the rest of the map dimmed as in 038.
- FR-763: THE absorber's faction name SHALL be drawn at full strength at any zoom (pinned), as 039 did above the fade zoom; the old name of the annexed land is not drawn on the map.
- FR-764: A capture SHALL draw no half-faded name: every other name the viewer would draw at half its opacity or more is drawn at 40 %, every fainter one is left out.
Option 2 and 3
- FR-765: A caption bar (68 px, bottom of the image, dark) SHALL read `<absorber> anexiona <annexed>`: a colour swatch of the absorber, both names in full weight (long names cut with an ellipsis), the verb lighter. The text is one string in the viewer's strings module.
Option 3
- FR-766: A locator (whole map, flat faction colours, annexed land white, other land darkened, frame outlined) SHALL sit at the top right of the image, 320 px wide at the map's aspect.
All
- FR-767: Full-map captures (`/ff mapa`), round 0 and the viewer outside capture mode SHALL be drawn exactly as today (no outline, no caption, no locator, no quieting).
- FR-768: THE capture SHALL read nothing new: the record of the applied round (already read by 038) names the annexed territories; an unreceived round is still refused before any request (038 NFR-187).
- FR-769: IF the record has no annexed territory in the map, THEN THE capture SHALL fall back to the frame of 039 (no outline).
- FR-770: THE bot SHALL stay as it is (the image carries the caption); the embed and the 6 s wait of 041 are unchanged.

## Non-functional requirements
- NFR-209: Framing, quieting and the caption text are pure, deterministic functions with unit tests (same match, round, frame: same image).
- NFR-210: The shader change is gated (`uMarkOn`, like the pick outline): every other drawing is byte-identical (the pinned goldens of 004/009 pass unchanged).
- NFR-211: Capture time does not grow: the prototype measured 1.5-3.0 s in page (the frame is smaller, so the camera-scoped layout of 040 has less to do), vs 2-6 s before; median re-measured with `capture-perf.ts` on `world-1815` and `world-countries`.
- NFR-212: New text lives in the strings module (Spanish); `unslop-ui` pass on the caption and locator.

## Edge cases
- Annexed land is a few pixels (Malta, Dominica): the white outline fills it; the locator or caption carry the place and the names.
- Annexed territories far apart (colonial empire): the main pieces frame it (039's outlier rule), the others are outlined if they fall in the frame.
- Absorber's own land outside the frame: its name is not drawn on the map; the caption names it; its colour fills the outlined land.
- Absorber name overlaps nothing else that is pinned; quiet names keep the overlap rules of 032.
- Maps whose 3 % frame is under the map's pixel size (small maps): the frame never exceeds the whole map (038 rule).

## Out of scope
Viewer labels outside capture mode, the label layout, bot copy and menus, history/ranking images, a second image per round, the pixelated look of tiny territories (map resolution).

## Done criteria
- All FR/NFR traced to tests written first; `npm test` and `npm run typecheck` green.
- Before/after captures under `.claude/review/042/` for `world-1815` (tribes, Papu, Maori, Dominica), `world-countries` (Malta), `spain-provinces` and `dev`, shown with the before/after slider widget; `unslop-ui` pass.
- `Status: implemented`, spec archived to `specs/archive/042-clearer-round-captures/`; `MEMORY.md`, `docs/board.md` (also row 040 marked merged #110), `docs/lessons/web.md` and `docs/lessons/bot.md` updated; PR into `main`; merge only on the user's word (it deploys).

## Open questions
- Which option: 1, 2 (recommended) or 3?
- Locator corner and size (top right, 320 px) and caption wording `anexiona`: as the user wrote it; say if another verb ("anexa") is preferred.
