# Project decisions

The important decisions behind FactionFall (internal name: MBRG): the problem, what was rejected and what it cost. The detail is in the spec cited in each entry (`specs/archive/`).

✎ marks an explanation added when this document was written: the reason was not recorded at the time.

**The project in one sentence:** a spectator battle royale on political maps. Each round a random faction falls and a neighbour takes its territory. Nobody controls anything: people play by predicting who falls, who absorbs it and who wins, from Discord or the web.

## Foundations

### 1. Rewrite from scratch (October 2026)
- **Problem:** the alpha worked, but its 4x4 test maps hid the bugs that appeared with real maps, mostly in borders and labels.
- **Decision:** keep the old code under the `legacy-v0.1` tag and rebuild it with specs, a pure engine and a real-size map from the start.
- **Rejected:** patching the alpha further ✎.
- **Cost:** throwing away a viewer that already worked. In return, the server, bot, viewer and tests share one engine.
- **Where:** 001, 003a.

### 2. A short seed cannot be the secret
- **Problem:** the engine and the maps are public. With a 32-bit seed, anyone can try all 4.3 billion combinations in minutes, compare them with 4-6 rounds already played and learn the rest of the match.
- **Decision:** one 256-bit secret per match. Each round's seed is derived from it with HMAC-SHA-256. The hash of the secret is published when the match is created and the secret itself when it ends, so anyone can check that nothing was rigged.
- **Rejected:** a single 32-bit seed; random stored seeds with no public commitment, because nobody could verify them.
- **Known limit:** whoever can read the database knows the future. The operator is trusted by design, and the threat model says so.
- **Where:** 008.

### 3. A pure, deterministic engine
- **Problem:** the server, viewer, bot and tests must all reach the same result.
- **Decision:** `shared` and `sim` have no I/O, clock or system randomness. Same map and same seed, same match. Tests scan the code so that nobody breaks the rule.
- **Consequence:** any match can be replayed and compared byte by byte. Changing a rule forces a review of the reference tests, on purpose.
- **Where:** 001 and `docs/constitution.md`.

### 4. The map is an image of identifiers
- **Problem:** with polygons, two neighbours might not share exactly the same border: gaps, overlaps and adjacencies that did not match the drawing.
- **Decision:** each pixel stores the number of its territory. Adjacency comes from that same image, and the GPU paints colours and borders from it (the technique used by Europa Universalis IV).
- **Consequence:** what is drawn and what the rules say cannot contradict each other. Conquering a territory changes one value in a table; nothing is redrawn.
- **Cost:** detail depends on the resolution, and tiny territories disappear unless they are handled separately.
- **Where:** 003a, 004.

### 5. Store the owner on the territory, not a list on the faction
- **Decision:** match state is plain JSON: territory → owner.
- **Why:** other game modes will be rule changes, not format changes.
- **Where:** 001.

### 6. Very few dependencies
- **Decision:** TypeScript, Vite, Three.js and Vitest. Every new dependency is justified and approved. The database is the SQLite built into Node.
- **Consequence:** some parts others would import are written here, such as the PNG reader and the map projections. More code to maintain, less to update and watch.
- **Where:** `docs/constitution.md`, 004, 008, 028.

## Server and game

### 7. Two phases per round
- **Problem:** guessing the victim and the absorber at once gives a single moment of tension, and the absorber is predicted blind.
- **Decision:** players first predict who falls, that is revealed, and then they predict who absorbs it. The harder the guess, the more points it gives.
- **Consequence:** the server knows the absorber during the second phase, so it does not store, log or send it until the round is applied.
- **Where:** 008.

### 8. HTTP and server-sent events (SSE)
- **Decision:** commands go over HTTP and the live feed over Server-Sent Events, with no libraries.
- **Why:** the live feed only goes from server to client, so a two-way channel (WebSockets) adds nothing ✎.
- **Where:** 008.

### 9. The sea connects too, in zones of similar size
- **Problem:** a faction on an island could never be absorbed. With whole seas as single zones, 62 Indian Ocean factions were direct neighbours, from the Red Sea to southern Australia.
- **Decision:** sharing a sea zone counts as being neighbours, and oceans are split automatically into zones of controlled size.
- **Where:** 002, 035.

### 10. Server-side sessions and Discord sign-in
- **Decision:** sign in with Discord asking only for identity, with no email or password. The session lives on the server, which stores only its hash.
- **Rejected:** signed tokens (JWT) in the cookie. Signing out or deleting the account must take effect immediately.
- **Where:** 048.

### 11. The server does not know which Discord a match comes from
- **Problem:** history and rankings are needed per community, without storing which communities they are.
- **Decision:** the bot sends a hash of the identifier, always in the request body and never in the URL, which ends up in logs.
- **Known limit:** this is a pseudonym, not anonymity: anyone who already has the identifier can compute the same hash ✎.
- **Where:** 024, 025.

## Discord and performance

### 12. The image that arrives late
- **Problem:** in a real match on a map of 8,778 territories, 17 of the first 29 rounds were posted without an image.
- **Diagnosis:** the logs showed that the image was being made, but in 5.6-7.8 s, and the bot stopped waiting at 6. Almost all the time went into computing and drawing; keeping the browser open saved nothing.
- **Decision:** post the text at 6 s and add the image later by editing the message.
- **Rejected:** waiting longer, because it shortens the time to predict the next round.
- **Where:** 045.

### 13. The Discord image is a capture of the viewer
- **Decision:** a headless browser opens the viewer in capture mode. There is no second renderer to keep in step.
- **Cost:** the first version was slow. Computing only the labels that will be visible took the full municipalities map from 39 to 11.7 s, with a byte-identical image.
- **Rejected:** caching label placement. After that improvement it saved almost nothing and complicated the format.
- **Where:** 038, 040, 044.

## User maps

### 14. Conversion runs in the browser
- **Problem:** converting a map uses a lot of CPU and starts from an unknown file.
- **Decision:** the user's browser converts it; the server never runs that part. It receives the finished package and checks all of it, because it does not trust it.
- **Isolation:** the check runs in a separate process with limited memory and time. If it crashes, running matches are not affected.
- **Where:** 048 (scope), 052.

### 15. Private maps, by link only
- **Decision:** an uploaded map belongs to its owner and is played through a link. Publishing it for everyone needs moderation and credits, so that was left for a later delivery.
- **Detail:** each match is tied to one version of the map; editing it does not change a running match. A map that is someone else's, deleted or nonexistent gives the same answer, so as not to reveal which ones exist.
- **Where:** 052.

### 16. Flag licences
- **Problem:** all the flags of a map go into one image. A share-alike licence on one of them could affect the whole. Also, on Wikimedia a design can be public domain while the drawing is not.
- **Decision:** for now only public domain, CC0 or own work, with the source recorded.
- **Uploads:** the server checks each flag itself and does not believe the browser (decision 14). For a Wikimedia flag it asks Commons; with no clear answer the upload is refused and nothing is counted against the user. Commons is the only source the server can ask, so an address elsewhere is taken as declared, except Wikimedia and Wikipedia ones, which must go through Commons.
- **Many flags:** one request asks about up to fifty files, and one map can name at most sixty Commons files. The first version allowed ten, one request each, which left out a map of the provinces of a country.
- **Cost:** an upload fails while Commons does not answer. Requests carry no contact data, so Commons probably allows the whole server only about ten a minute, and a map with sixty files takes eight. The server cannot prove that the small image comes from that file; that is left for manual review.
- **Where:** 050, 051, 052.

### 17. A ready-to-use map library (December 2026)
- **Problem:** the importer worked, but it required finding a GeoJSON file and understanding it.
- **Decision:** offer countries, regions and fictional maps already prepared. Only two ways to play: each country is a faction, or each province is.
- **Where:** 052 (regions in progress).

### 18. One name, one place
- **Problem:** labels used one placement from afar and another up close, and jumped when zooming.
- **Decision:** the close-up placement is used at every zoom level. If that would make a name disappear, the original placement stays.
- **Cost:** on the municipalities map some round images take longer (from about 3 s to 5-6 s on a desktop PC). Accepted because decision 12 already covers that case.
- **Where:** PR #140.

### 19. Library maps cropped tight around their content
- **Problem:** library maps were full square rasters with wasted sea around their land, insets placed by finding any free water could land in the wrong sea, and insets left at the wide frame edge kept an empty band inside the crop.
- **Decision:** insets sit on the outer edge matching their real geographic direction over open main sea, with a clearance gap; when they do not fit, the canvas is widened keeping the main map's pixel scale and parity instead of shrinking provinces. All insets on one side share their cropped-map border line and are compacted jointly: valid interior border positions at the chosen scale (open water, no chosen or grey land covered, direction within one 60-degree side band, `insetGap` between insets) replace the layout only when the final crop rectangle (main land + every inset + 3% margin) is strictly smaller; maps with no better fit stay unchanged. Every library map stores an optional `params.crop`: the rectangle around the selected main land plus inset rectangles and about 3% of the larger side, measured from the actual full conversion of the normal CLI generator so saved data reproduces byte-for-byte (no separate attach scripts). The importer applies it after all pixel steps with the same pixels and scale, drops sea zones with no remaining pixels, rejects a crop that hides chosen land or leaves a territory without neighbours, keeps context-gap closing outside inset rectangles, and stays byte-identical when `crop` is absent.
- **Rejected:** keeping square frames or resampling/scaling to crop; hiding insets between selected islands; per-map inset lists; computing crop boxes from the planning projection or attaching them after generation; keeping insets on the full-frame edge.
- **Cost:** inset maps still convert the full widened square before cropping, so generation and conversion are slower; delivered maps are rectangular.
- **Where:** 052, `tools/build-map/src/importer/{curation,import,async-package}.ts`, `tools/build-map/src/library/{country,region,crop}.ts`, `apps/web/test/library-inset-placement.test.ts`.

### 22. A map names its data source with a closed code (December 2026)
- **Problem:** licences that require attribution (CC BY) oblige the game to show where map data comes from, and maps are uploaded by users.
- **Decision:** a map package may carry only a code from a closed list; the name, licence, links and changes shown in the viewer and in Discord come from one table in `packages/shared`.
- **Rejected:** free attribution text in the package, where anyone could write an invented source.
- **Cost:** every new source needs a code change, and a viewer built before the field rejects maps that carry it until it is reloaded.
- **Where:** 052 (FR-987, FR-988), `packages/shared/src/map-sources.ts`.

### 23. Long faction names get a short one, written by hand (December 2026)
- **Problem:** historical names such as "Sacro Imperio Romano Germánico" are too long to draw on the map.
- **Decision:** a faction may carry an optional short name, written by hand, drawn on the map only; lists, texts and Discord keep the full name.
- **Rejected:** removing titles automatically, because "Rus de Kiev" and "Principado de Kiev" would both read "Kiev".
- **Cost:** someone writes each short name; a one-word short name has no initials form, so some small factions lose their label until the map is zoomed.
- **Where:** 052 (FR-989), `packages/shared/src/presentation.ts`, `apps/web/src/core/label-input.ts`.

## Way of working

### 20. Development with AI agents, under human control
- **Decision:** agents write code from decisions approved by a person. Whenever possible, a different model from the one that wrote the code reviews it, and nothing is merged without green tests and an explicit yes.
- **Lesson:** review and real screenshots find things the tests do not see: countries drawn twice, a title cut off on a phone, names that vanished. An agent saying "done" is not proof.
- **Where:** `AGENTS.md`.

### 21. Less paperwork, according to risk
- **Problem:** at first every change carried a spec, a plan and tasks. That protected the delicate parts and slowed down the small ones.
- **Decision:** match the process to the risk. Full documents will be dropped once 052 is closed.

### 22. Countries, regions and a few historical maps are enough (December 2026)
- **Problem:** the library delivery also planned municipality maps (Spain by provinces, Brazil by states, whole countries by municipality-level units from geoBoundaries); their huge sources, mixed licences and >1,220-faction maps were costly.
- **Decision:** drop municipalities entirely; the library keeps countries, regions and ten historical maps from Cliopatria (the original nine regional maps plus Alemania 1850), and users who want municipalities import their own maps. The user's reason: *"municipios yo no lo haría sincremente, ahi que cada uno cree sus mapas, con paises y regiones vamos sobrados y meter algunso historicos estará bien también"*.
- **Where:** spec 052, `specs/052-web-map-importer/plan-municipios-historicos.md` (section 1 marked discarded).

## Adding a decision

Only if someone would ask "why was it done this way?" six months from now. Problem, decision, what was rejected, what it cost and where it is. Use real reasons only, and mark reconstructed ones with ✎. A decision that changes is not deleted: note which one replaces it.
