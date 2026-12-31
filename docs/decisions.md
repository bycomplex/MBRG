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

### 28. Long faction names get a short one, written by hand (December 2026)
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
- **Replaced by:** decision 35.

### 23. The full suite runs in CI in six parallel shards (December 2026)
- **Problem:** the full suite took about 8 minutes in one CI job, on the PR and again on `main`. One test that converts the 45 region maps took 4 of them, so more machines alone could not help.
- **Decision:** CI runs `npm test` in six Vitest shards (eight since decision 26) plus a typecheck job, and `check` passes only when all of them do. The region map test is one file per continent, with a guard test that no region is left out.
- **Rejected:** checking fewer maps; changing the tiling algorithm, whose output is pinned byte for byte.
- **Cost:** six installs per run instead of one, and a failure has to be looked up in its shard.
- **Where:** `.github/workflows/ci.yml`, `apps/web/test/helpers/region-shapes.ts`.

### 24. The CI shards are balanced by recorded time (December 2026)
- **Problem:** Vitest splits the shards by a hash of the file name. One shard could get several of the slow map tests and take over twice as long as the others.
- **Decision:** `tools/ci/shard-weights.json` records the seconds of the slow test files, and each file goes to the shard with the least work. The slowest files are split so that none dominates a shard. The numbers only affect the balance, never which tests run.
- **Rejected:** splitting more files without the weights: it was measured and came out slower, because the hash put the heavy ones together.
- **Cost:** the weights age. `tools/ci/update-shard-weights.mjs` rewrites them from the log of a green run.
- **Where:** `tools/ci/`.

### 25. A documentation change runs only the tests that read documentation (December 2026)
- **Problem:** about a quarter of the CI runs were for changes that only touch `docs/`, `specs/` or the notes at the root, and each one ran the full suite. Some tests do read those files, so skipping everything was not an option.
- **Decision:** for those changes the shards run only the test files that mention documentation, found by searching the tests on each run. Any other file, or any doubt, runs the full suite. A new commit in a pull request also stops the run of the previous one.
- **Rejected:** `paths-ignore` in the workflow: it skips the tests that check the documentation, and the `check` result would never appear.
- **Cost:** a test that reads documentation without naming it in its source would not run on those changes. It would run on the next code change.
- **Where:** `tools/ci/docs-only.ts`, `.github/workflows/ci.yml`.

### 26. Tests that only repeat the code are removed (December 2026)
- **Problem:** some tests could not catch a mistake: SHA-256 pins of source files, counts of files, routes or exports, a ledger of requirement ids, checks of the tests' own helpers, and copies of another test. In 30 days of CI none of the 7 red runs was random, but 5 were pins or lists of this kind, and the fix was to edit the test.
- **Decision:** remove them. A test stays if it can fail because the product is wrong. Every test that caught a real mistake in the last 30 days stays. Hashes stay only for recorded results (goldens) and the development map. CI goes from six shards to eight, because the time is in the map conversions and not in the removed tests.
- **Rejected:** removing every test that reads source or CSS as text: many are the only check that a part of the interface is connected.
- **Cost:** an edit to `packages/sim` or `packages/shared` no longer turns a test red just for being an edit; the review has to notice it. Requirement ids in test titles are no longer checked. Two more installs per CI run.
- **Where:** `.github/workflows/ci.yml`, the pull request that adds this entry.

### 27. Agent instructions are tested like code (December 2026)
- **Problem:** the same agent mistakes came back for months (screenshots the user could not see, AI signatures, tasks sent to an outdated model). Nobody could tell whether a new line in `AGENTS.md` fixed them.
- **Decision:** `evals/` replays those failures with the real Claude Code CLI against any version of the instructions. Code checks the result; no model grades it. The model table now lives only in the owner's global guide, because the project's copy went stale and, by the guide's own rule, won.
- **Rejected:** a second copy of the table kept in step by hand.
- **Cost:** a full pass spends subscription quota, so it is run by hand, not in CI. It covers Claude Code only.
- **Where:** `evals/README.md`, `AGENTS.md`.

### 29. Countries, regions and a few historical maps are enough (December 2026)
- **Problem:** the library delivery also planned municipality maps (Spain by provinces, Brazil by states, whole countries by municipality-level units from geoBoundaries); their huge sources, mixed licences and >1,220-faction maps were costly.
- **Decision:** drop municipalities entirely; the library keeps countries, regions and ten historical maps from Cliopatria (the original nine regional maps plus Alemania 1850), and users who want municipalities import their own maps. The user's reason: *"municipios yo no lo haría sincremente, ahi que cada uno cree sus mapas, con paises y regiones vamos sobrados y meter algunso historicos estará bien también"*.
- **Where:** spec 052, `specs/archive/052-web-map-importer/plan-municipios-historicos.md` (section 1 marked discarded).

### 30. Tiny territories grow instead of disappearing
- **Problem:** the library generator excluded every zone whose largest piece was below the minimum pixel count, so countries such as San Marino, Vatican, Monaco, Gibraltar or Pacific islands were reported as "No caben en el mapa" or silently missing.
- **Decision:** grow the stored geometry instead, with one minimum of 40 pixels for every map and mode. Landlocked zones scale their main cluster and cut the grown outline out of their neighbours (San Marino stays surrounded by Italy); islands grow as an open-sea blob without touching other land (Maldives, Malta). Map format and browser converter params are unchanged. European dependencies (Gibraltar, Jersey, Guernsey, Åland) belong to their sovereign when it plays in that map and stay out silently otherwise; inhabited dependent islands elsewhere play on their own; uninhabited ones (UM, TF, IO, Bouvet) stay out silently.
- **Rejected:** changing the converter's minimum footprint or per-map parameters; keeping exclusions with a different warning.
- **Reason:** the user wants those countries and dependants playable in the library maps.
- **Where:** 052, `tools/build-map/src/library/{grow,region,country}.ts`, `tools/build-map/src/cli/library.ts`, regenerated library data and province thumbnails.

### 31. Easier flag assignment, a Commons search inside the app and one upload tab (December 2026)
- **Problem:** the user found the flag licence process heavy: matching flags to factions by hand, leaving the app to look flags up on Wikimedia Commons and choosing among several upload sources slowed the prepare step down.
- **Decision:** the prepare step has a button that assigns catalogue flags automatically to factions without one (exact normalized names/aliases, current countries by default, historical flags only for a map of that era, doubts left blank); a built-in Wikimedia Commons search and original download that checks licences with the same shared rules as the server (incomplete answers are never valid) and accepts only `commons.wikimedia.org` and `upload.wikimedia.org`, only when the user searches or chooses, with no cookies/referrer, 5 s per request and cancellation; and one upload tab where the user chooses "I made it" (`own-work`, CC0, author = account) or "from a website" (`external-url`, PD, https link plus free-use declaration), with Wikimedia/Wikipedia links routed to the search.
- **Rejected:** more than one upload tab; copying the licence marker rules into the browser instead of calling `checkCommonsLicence`; fetching arbitrary external links from the browser.
- **Cost:** the viewer now has a narrow network exception for those two domains during flag search, and automatic assignment can only match names/aliases that already exist (unmatched or ambiguous factions stay without a flag).
- **Where:** 052 (FR-979, FR-980, NFR-280), `apps/web/src/core/flag-auto.ts`, `apps/web/src/core/commons-search.ts`, `apps/web/src/core/own-file-provenance.ts`, `apps/web/src/ui/commons-flags.ts`.

### 32. Library maps get catalogue flags by default (December 2026)
- **Problem:** library maps had no flags although the built-in catalogue and automatic matching already existed; only the own-file wizard could attach them.
- **Decision:** "Revisar y nombrar" offers a "Con banderas" checkbox, checked by default and shown only when the map and mode have catalogue matches, with the matched count. A current-country (`world`) flag goes only to a whole country, decided by the stored zone country codes: regions by countries, or a region by provinces where that country is a single zone; a country map by provinces or regions gets none. In regions by countries the zone's ISO alpha-3 code matches `world:<code>` first (so both Congos get their own), with name matching only as fallback; the own-file wizard adds the real subnational coincidences to its doubtful labels so countries (e.g. Central America) keep flags while provinces do not. Historical maps only near 1815 with the historical catalogue and never modern flags outside that era; invented maps never; no per-faction picker there. The catalogue loads lazily at review and the built-in packaging is shared with the wizard; uncovered or unchecked uploads keep the three core files byte for byte, and catalogue or packing failures let the user create the map without flags (without re-converting).
- **Rejected:** a per-faction picker in the library review (user: "Sin selector individual aquí"); applying the current-country catalogue to every historical map; loading the catalogue with the initial page load.
- **Cost:** the catalogue chunk downloads at review; countries without a catalogue flag (e.g. Feroe, Man, Western Sahara) stay flagless; provinces wait for subnational catalogue flags.
- **Regional flags (T4.9, 2026-12-26):** a separate `flags-regions` catalogue (locally named, country ISO3, optional library zone code, Spanish and local names; Commons files audited file by file as PD/CC0 only, alternatives without coats when documented, no drawings) is a lazy chunk generated as compact indexed PNG rows plus a small generated list of countries with regional flags; the picker offers `Regiones` and searches both names, showing the country under duplicate names. In library maps country flags keep priority for whole countries; regional flags match within the faction's own country first by zone code then by Spanish/local name (and a territory flag when a countries region map has no `world` flag), never across countries, historical or invented maps. The wizard uses regional flags only when at least half its factions match regions of one country, then only that country, except territory entries on country maps. A failed regional load is not cached.
- **Where:** 052 (FR-990), `apps/web/src/core/library-flags.ts`, `apps/web/src/core/flag-auto.ts`, `apps/web/src/core/flag-catalogue.ts`, `apps/web/src/ui/flag-package.ts`, `apps/web/src/ui/import-library.ts`, `tools/build-map/data/flags-regions/`.

### 33. Regional flags may ask for attribution (December 2026)
- **Problem:** the regional catalogue left out 34 Spanish flags and 155 flags worldwide only because their Commons drawing was CC BY or CC BY-SA, while decision 16 admitted only PD/CC0. Most of those flags are official and the realistic risk of a claim on a small free game is negligible; the user preferred showing them over waiting for redraws or author relicensing.
- **Decision:** the built-in regional catalogue accepts plain CC BY and CC BY-SA (not NC/ND) and shows author (clean text; Commons uploader fallback when the file has no usable author), licence and Commons source on a public credits page (`credits.html`) that states the 64×42 resize once at the top; the map credit detail links the page whenever the package has a flag atlas (even without a known map source), and the bot adds its field to round/final embeds only when the map's presentation declares flags (or cannot be read), taken from the presentation read it already caches; the 64×42 cells and atlases holding those flags are distributed under the same licence, the rest of the game is not. Direct user uploads still accept only PD, CC0 and own-work CC0. This amends decision 16 for the built-in catalogue only. On 2026-12-27 the Spanish entries were aligned with the Commons gallery references (official flags with coat where that is the gallery flag; Andalucía and Extremadura without coat; city flags used for the provinces of Alicante, Cuenca, Girona, Castelló, A Coruña and Zamora; unofficial Lleida; 62 of 62 Spanish jurisdictions), and non-Spain P41 files were restored when their licence passes the audit (Tabasco’s P41 still fails a custom-attribution tag and keeps its PD alternative).
- **Rejected:** own CC0 redraws from official descriptions and asking each author to relicense (both viable, deferred); accepting CC BY-SA in community uploads, which would need the full credits/moderation flow of spec 051.
- **Cost:** the regional catalogue reached ~830 KB uncompressed as a single chunk and a static credits page must be kept in sync by the catalogue generator; catalogue provenance entries carry CC licence IDs, canonical deed URLs and Commons sources that the shared check accepts only for origin `catalogue`. On 2026-12-27 the single chunk was split into per-country lazy modules: the library loads only the map countries with regional flags and the picker's `Regiones` filter only the chosen country, one failed country never hides the others and Retry asks only for the failed ones. On 2026-12-27 the attribution-only user templates were audited and accepted (`User:Tom-L/attribution` is just an author link, `User:Heraldry/Attribution` only asks attribution, compatible with the CC BY-SA files and with a PD attribution row for Querétaro); flags were compared with the Commons `Flags of ...` galleries, adding documented de facto flags marked unofficial in `evidence` and alternates (Niigata PNG, Mississippi CC0 PNG, Tabasco P41) while removing/replacing logos with institution names (Guadalupe, Países del Loira, Occitania, Gran Este, Lazio textless, Arica y Parinacota) and leaving files without an accepted free licence or documented use omitted: 612 flags, 32 omitted (Spain 62/62, Mexico 32/32, US 51/51, France 14/18). On 2026-12-27 the catalogue was extended with 73 new countries from Wikidata P300+P41 rows that match a library zone or region by name within the same country (894 flags; 1506 flags, 143 omitted in total): rows matching several targets or rows sharing one target go to the omitted list as ambiguous, as do logos/wordmarks, standalone coats, historical/proposed files and repeated national flags; five continent review sheets were inspected and the per-country totals pinned in tests.
- **Where:** 052 T4.9, `tools/build-map/data/flags-regions/`, `tools/build-map/src/catalogue/generate.ts`, `packages/shared/src/flag-provenance.ts`, `apps/web/src/core/map-credit.ts`, `apps/bot/src/core/announce.ts`.

### 34. Official missing country and dependency flags in the world catalogue (December 2026)
- **Problem:** PR #157 made tiny countries playable in the region maps, but Mónaco, Vaticano, Santa Elena and several dependencies had no flag in the world catalogue; the regional catalogue already covers some territories, but the rest were flagless in the library maps and picker.
- **Decision:** add the 16 missing official flags (Mónaco, Vaticano, Santa Elena, Bermudas, Islas Vírgenes Británicas, Sint Maarten, Isla Norfolk, Samoa Americana, Islas Cook, Guam, Islas Marianas del Norte, Nauru, Niue, Polinesia Francesa, Islas Pitcairn, Tuvalu) to the world catalogue through an audited Commons builder; all are Public domain or CC0 (Norfolk Island and French Polynesia CC0), so no new credits rows. Spanish library names are aliases; Santa Elena and Islas Marianas del Norte are doubtful labels because Ecuador has a province Santa Elena and the Northern Marianas country file has a zone named after the country. Sahara Occidental stays without flag (disputed, user informed); San Bartolomé, San Martín, San Pedro y Miquelón and Wallis y Futuna stay without flag because their only official flag is the French one and their local flags are unofficial.
- **Rejected:** using the local unofficial flags of the French collectivities; assigning the French flag to them as a repeated national flag; hand-editing generated catalogue files.
- **Cost:** the world catalogue grows from 193 to 209 flags (two CC0) and the shared digest set gains 16 values; existing cells, ids, PNGs and digests stay byte-identical. The existing world-countries package and its mapping remain 193 flags.
- **Where:** spec 052, `tools/build-map/data/flags/` (`build-catalogue.mjs`, `manifest.json`, `PROVENANCE.md`), `apps/web/src/core/flag-aliases.ts`, `apps/web/src/core/flag-auto.ts`, tests `flag-catalogue`, `flag-catalogue-data`, `flag-auto`, `import-library-flags`.

### 35. No more specs, plans or task files (December 2026)
- **Problem:** SDD made every change go through a spec, a plan and task files; decision 21 matched the process to risk and said full documents would be dropped once 052 was closed. 052 is finished, and the user had set the end of 052 as the moment to drop SDD.
- **Decision:** replace SDD with three sizes: small (do it, affected tests, PR, no reviewer thread), normal (5-10 line chat summary with open decisions, the user's yes, implement, one review, PR) and sensitive (same plus a one-page plan in the chat with hard decisions closed before coding and a test for each; one yes is enough). No spec, plan or task files; `specs/` stays as history. The SDD commands, skill and agent definitions are deleted.
- **Rejected:** keeping specs, plans and task files for sensitive work ✎.
- **Cost:** plans and task detail for new work live in the chat and PRs, not in the repo ✎.
- **Where:** `AGENTS.md`, `.claude/`, `.opencode/`, this PR (closes decision 21).

### 36. The web app and match viewer speak English and Spanish (December 2026)
- **Problem:** the viewer, website and credits page were Spanish only, while the product is meant for everyone and the default should be English. The user asked for English across the whole app, Spanish only when the browser is in Spanish.
- **Decision:** `apps/web/src/core/strings.ts` holds the Spanish and English catalogues with the same keys (checked by types), and a small browser module picks the language in this order: valid `?lang=en|es`, the saved choice in `localStorage`, the first browser language starting with `es` (Spanish), otherwise English. `?lang` never overwrites the saved choice. Changing language saves the choice, removes `lang` from the URL and reloads the page, so screens do not redraw live; the selector can ask `hasUnsavedImportWork()` first. Static pages load `public/lang-init.js` early so `lang`, titles and the credits page never flash the wrong language. Number, date and sort formats follow the active language. The bot's capture URL carries `lang=es` so Discord images stay Spanish regardless of the headless browser, while viewer links posted by the bot carry no language so people get their own.
- **Rejected:** switching language live without reload; letting `?lang` replace the saved choice; translating map names, catalogue data or map format in this change (later PRs do those and the bot's own texts).
- **Cost:** two catalogues to keep in step, the credits generator emits bilingual chrome, and every test suite pins Spanish explicitly. Module-level string reads and workers need the language passed in rather than captured at load.
- **Where:** `apps/web/src/core/strings.ts`, `apps/web/src/core/language.ts`, `apps/web/src/ui/language.ts`, `apps/web/src/ui/import-worker.ts`, `apps/web/public/lang-init.js`, `apps/bot/src/core/capture.ts`, `apps/web/test/i18n.test.ts`, `apps/bot/test/core-capture.test.ts`.
- **Bot extension (December 2026):** the Discord bot was Spanish only, and multiple servers and people are served at once, so a single global language would mix them. Public bot messages (announcements, embeds, buttons, history, ranking, board, images) use the server language, English until a channel manager runs `/ff language` (choices English / Español); private replies, menus, modals and autocomplete use the member's `interaction.locale` (starting with `es` is Spanish, anything else English). The choice lives in the bot's state keyed by the community key (SHA-256 of the server id, never the raw id), old state files load as English, and unknown or broken values mean English. A change applies from the next message, including a running match; old messages are not rewritten and old buttons keep working. Capture URLs carry `lang=<server language>` and cache, queue and keys include the language so two servers get their own image. Slash commands register English base names and descriptions with Spanish `name_localizations` / `description_localizations` for `es-ES` and `es-419` (options and choices included); handlers match base names only and keep accepting the option values already in use, and prediction text matching is language-neutral. Console log lines stay Spanish (`Bot listo.`). Rejected: a global current language, rewriting old messages on change, and translating country/province names in this step (later PR).
- **Bot cost:** two catalogues, the language passed to every message builder, a language map and community keys in the state file, and language-specific capture cache entries. Names stay untranslated.
- **Bot where:** `apps/bot/src/core/strings.ts`, `apps/bot/src/core/language.ts`, `apps/bot/src/core/state.ts`, `apps/bot/src/io/state-file.ts`, `apps/bot/src/io/handler.ts`, `apps/bot/src/io/follower.ts`, `apps/bot/src/core/capture.ts`, `apps/bot/src/discord/translate.ts`, `apps/bot/src/discord/shell.ts`, `apps/bot/test/core-language.test.ts`, `apps/bot/test/bot-language.test.ts`, `apps/bot/test/discord-commands-i18n.test.ts`.

### 37. English map names travel as optional data beside the original ones (December 2026)
- **Problem:** country, province and region names were Spanish only, and the user asked for the names of maps and provinces in English too. Changing any of `map.json`, `ids.png` or `presentation.json` of a built-in map changes its digest and halts its running matches.
- **Decision:** packages may hold `nameEn` (and `shortNameEn` for factions); a missing one falls back to the original name, and an English name never stops a map from loading (an upload refuses an invalid or repeated one). Built-in maps keep their three files byte-identical and take their English names from `names-en.json` beside them, outside the digest, matched by id and original name. The library stores both names from reviewed tables and Natural Earth `name_en`, so new maps carry both; a name the author types by hand is shown in both languages. Maps already saved or uploaded stay as they are. A repeated English name is numbered, also when it repeats an original one, because Discord predictions will accept either. This data ships before anything displays it.
- **Rejected:** writing the English names into the built-in packages; updating maps already stored.
- **Cost:** a second name per entry to keep reviewed, larger library files, and no rollback of the viewer or server past this change while maps with English names are in use (`docs/deployment.md`).
- **Where:** `packages/shared/src/english-names.ts`, `apps/server/src/service/maps.ts`, `maps/*/names-en.json`, `tools/build-map/data/library/english.json`, `tools/build-map/data/flags-regions/names-en.json`, this PR.

### 38. The server backs itself up, encrypted, to R2 (December 2026)
- **Problem:** production had no off-site copy. The server opens its database with an exclusive lock, so no other process can copy it, and the user wanted nothing new installed on the VPS.
- **Decision:** the game server itself takes a daily online copy (SQLite backup on its own connection), checks it, adds the imported and private maps and uploads one object to its own R2 bucket with a single signed `PUT`, without a new dependency. It is encrypted before it leaves with a public key; only the user holds the private key. 30 days of retention and the delete lock are rules of the bucket. A healthchecks.io ping is sent only after a complete upload, so a missing one raises the alert. The bot's state is left out for now.
- **Rejected:** a job or script on the host (it cannot read the locked database and would be one more thing on the VPS); uploading unencrypted (the backup holds account data).
- **Cost:** backup code inside the server; the private key is one more thing that must not be lost; one `PUT` limits a backup to about 5 GiB; someone who had both the public key and write access to the bucket could add a false backup (not change an existing one).
- **Where:** `apps/server/src/service/backup*.ts`, `docs/deployment.md` "Backups".

## Adding a decision

Only if someone would ask "why was it done this way?" six months from now. Problem, decision, what was rejected, what it cost and where it is. Use real reasons only, and mark reconstructed ones with ✎. A decision that changes is not deleted: note which one replaces it.
