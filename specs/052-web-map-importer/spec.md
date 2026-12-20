# Spec 052 — Web Map Importer and Light Editor
Status: draft (awaiting user approval and answers to open questions)
Tier: Full SDD (touches dynamic map catalog, server-side import execution, storage on the server volume, authentication/authorization boundaries, light map editing with immutable versioning, and faction flag provenance validation under spec 051).
Ids: FR-952..FR-986, NFR-279..NFR-289 (highest in use on branch: FR-951, NFR-278 from spec 051).

## Context and goal
Today every map in the platform is built offline with the spec 028 command-line vector importer, copied manually onto the server volume, listed in server configuration, and activated by restarting the server. Signed-in accounts exist (spec 048), faction flags have a verified raster atlas format (spec 050), and flag licensing and provenance rules are approved for public community maps (spec 051), but regular users still cannot create, adjust, or play their own maps from the web interface.

**Goal**: let any signed-in user upload vector source data from the web, run the spec 028 map importer on the server inside strict resource limits, receive a **private** map in their own account ("Mis mapas") ready to play without restarting the server, and refine it with a **light in-page editor** — renaming territories and factions, changing faction colours, reassigning which territories belong to each faction, and setting faction flags in full compliance with specs 050 and 051.

### Relationship to prior specs
- **Spec 028 (vector map importer)**: defines the import pipeline, curation model, geometry checks, viewer-limit reporting, and closed error kinds. *Change requiring approval (see Open questions)*: spec 028 FR-586 forbade the server from running the importer or accepting uploads; this spec supersedes that restriction for authenticated, bounded server-side import jobs.
- **Spec 048 (accounts) and its scope document**: provides Discord sign-in (`discord:<id>`), server-side sessions, and origin checks for cookie-authenticated writes. *Change requiring approval (see Open questions)*: the original scope note preferred browser-side import (D6); this spec specifies server-side execution of the spec 028 importer.
- **Spec 050 (faction flags)**: defines the optional flag atlas descriptor, `64×42` raster cells, `<= 2 MiB` cap, no-SVG rule, SHA-256 verification, Option 3 visual framing, and colour-swatch fallback.
- **Spec 051 (flag licences and credits)**: defines the approved provenance manifest schema, eligible licences (`PD`, `CC0`, `own-work` CC0, plain `CC-BY-4.0`/`3.0`/`2.0`), forbidden licence markers, hardened Wikimedia Commons dual-template check, and private-versus-public eligibility rules. This spec enforces those rules inside the flag editor and server-side save validation.

### Publishing to others (boundary recommendation)
Publishing a map to a public community catalog ("Comunidad") is **recommended for a later spec (spec 053)** rather than included here. Combining upload, server-side import execution, dynamic private playability, the light editor, flag provenance editing, **plus** public catalog search, pre-moderation admin queues, author rights declarations, the `CC BY` credits panel, and takedown workflows would exceed the three-milestone Full-SDD budget and delay shipping private playable maps. Spec 052 builds the private maps, immutable versions, and spec 051 provenance metadata that spec 053 will plug straight into.

### Non-vector map images (open decision)
Only the **vector route** (polygon features with properties, such as GeoJSON) exists today. Spec 028 deferred the **painted-image route (route A: flat-colour PNG plus a colour-to-name legend)**. Random non-vector map images found on the internet (JPEG/PNG maps with anti-aliased lines, text labels, shading, gradients, or embedded legends) cannot be reliably converted into exact territories and adjacency without manual redrawing. Whether v1 stays vector-only, adds route A here, or defers route A to a later spec is an **open decision for the user** below.

## Users
- **Signed-in user (map author)**: uploads source data, imports a private map, tweaks names, colours, factions, and flags, and plays matches on it.
- **Visitor (signed-out user)**: cannot upload, edit, or browse private maps; continues playing public and predefined maps unchanged.
- **Operator**: configures limits, quotas, and storage caps via environment variables and monitors volume usage and import health.

## User stories
- US-1. As a signed-in user, I want to upload a vector map source from the web and configure basic import settings (key/name columns, selection, grouping, projection, sea seeds) so that I can turn real-world geography into a playable map without installing command-line tools.
- US-2. As a signed-in user, I want clear, Spanish validation errors naming every problem of my upload or curation so that I can fix them without guessing.
- US-3. As a signed-in user, I want my imported map to appear privately in "Mis mapas" and be playable right away, without affecting anyone else or needing a server restart.
- US-4. As a signed-in user, I want a light editor to rename territories and factions, change faction colours, and reassign territories between factions without touching borders.
- US-5. As a signed-in user, I want to assign faction flags from the built-in catalogue, Wikimedia Commons, external URLs, or my own drawings, and see immediately whether each flag is eligible for future public listing under spec 051.
- US-6. As a map author, I want edits to keep previous match versions intact so that finished or running matches never break or change history.

## Definitions
- **Private map**: a map owned by one signed-in account, visible and playable only by that account (and excluded from public listings and the Discord bot until a future publishing spec approves it).
- **Map version**: an immutable snapshot of a map package (geometry/id image, map structure, presentation data, optional flag atlas, and optional flag provenance manifest) identified by its content digest and a monotonic version number.
- **Import job**: a single server-side execution of the spec 028 vector importer for an authenticated upload, running isolated from the HTTP request loop under strict memory, time, and concurrency caps.
- **Light edit**: a change to territory names, faction names, faction colours, territory-to-faction membership, or faction flags that does **not** alter the pixel borders, territory shapes, or pixel-contact adjacency derived at import time.
- **Publication-ready flag**: a flag slot whose provenance and licence pass all of spec 051's rules (`PD`, `CC0`, `own-work` CC0, or plain `CC BY` with required attribution), as opposed to a flag allowed only for private play.
- **Eligible source**: vector source data accepted by the spec 028 input contract (pending open decision on non-vector/route A and zipped shapefile inputs).

## Functional requirements

### Access, authentication, and "Mis mapas"
- FR-952: THE SYSTEM SHALL allow only signed-in users (spec 048) to upload source data, start import jobs, list their private maps, edit their maps, delete their maps, or create matches on their private maps.
- FR-953: IF a signed-out visitor or a different signed-in user requests a private map's metadata, package files, flag atlas, or edit/delete actions, THEN THE SYSTEM SHALL refuse the request with `unauthorized` or `not-found` without revealing whether the map exists for another account.
- FR-954: WHILE sign-in is disabled (spec 048 FR-816), THE SYSTEM SHALL hide the "Mis mapas" and importer entry points in the web UI and answer `sign-in-disabled` on every map-import and private-map route.
- FR-955: ALL state-changing requests under the importer and private-map routes SHALL enforce spec 048's same-origin check (`forbidden-origin`) and per-source rate limits (`rate-limited`).

### Upload and server-side import pipeline
- FR-956: WHEN a signed-in user uploads a vector source file from the web UI, THE SYSTEM SHALL accept it as a draft upload (bounded by FR-965), inspect it using the spec 028 inspect step, and return the deterministic summary (feature count, skipped null geometries, coordinate bounds, property names, types, uniqueness, sample values, and suggested draft settings) so the user can configure the import in a form.
- FR-957: THE web import form SHALL let the user configure the spec 028 curation fields needed for a first import: map display name, `columns.key`, `columns.name`, optional selection filters (property equality/set/range or bounding box) and exclusions, grouping (`territoryBy`, `factionBy`, optional `noOwner`), projection (`laea`, `equal-earth`, or `robinson`), image side (`64` up to the server cap), minimum piece size, optional gap fill / context gap / exclave reach / enclosed reach, optional sea seeds, and optional ocean tiling toggle.
- FR-958: WHEN the user submits an import request, THE SYSTEM SHALL enqueue and execute the spec 028 vector importer on the server inside an isolated execution boundary separate from the main request-serving loop, never trusting client-computed summaries, digests, or validation flags.
- FR-959: THE import job SHALL expose a status read (`queued` | `running` | `succeeded` | `failed` | `timed-out` | `cancelled`) visible only to its owning account; on success, it SHALL publish the resulting package as version 1 of a new **private** map owned by that account and return the spec 028 report summary (counts, pixel size, viewer-limit notices, warnings).
- FR-960: WHEN an import fails at any spec 028 stage, THE SYSTEM SHALL persist zero files in the user's map catalog, discard temporary upload/work files, and return every closed error reported for that failing stage (ordered as spec 028 FR-599/FR-608) with the offending unit keys, property paths, or caps.
- FR-961: THE web importer SHALL render every closed import error kind in plain Spanish from the single UI strings module, displaying the specific offending units/fields and actionable hints (for example, explaining that projected coordinates in metres must be converted to WGS84 degrees before upload).
- FR-962: WHEN an import succeeds with viewer-limit notices (such as texture size above 2,048 px), THE UI SHALL display those notices clearly in Spanish before the user launches a match, without blocking maps inside the platform's caps.
- FR-963: THE server SHALL clean up temporary upload and work directories after every import outcome (success, failure, timeout, cancellation, or restart recovery).
- FR-964: IF the user requests cancellation of a queued or running import job they own, THEN THE SYSTEM SHALL stop the job, clean up its temporary files, and release its concurrency slot and daily quota credit policy cleanly (counted only when an import starts running, or as configured by policy).

### Resource limits, quotas, and abuse protection
- FR-965: THE server SHALL enforce configurable, environment-tuned limits before parsing or allocating pixel buffers (proposed defaults, pending user confirmation in Open questions):
  - maximum uploaded source file size: `32 MiB`;
  - maximum features per import: `50,000`; maximum coordinate positions: `2,000,000`;
  - maximum image side: `4,096 px` (and total pixels `<= 16,777,216`);
  - maximum territories: `10,000`; maximum factions: `9,999`;
  - maximum execution time per import job: `60 s`;
  - maximum memory ceiling for the isolated import worker so an out-of-memory input cannot crash the game server;
  - maximum concurrent running import jobs across the server: `1` (with a small bounded queue; overflow answers `importer-busy`);
  - maximum stored private maps per account: `10`;
  - maximum total stored bytes per account: `100 MiB` (including retained versions);
  - maximum import attempts per account per 24 hours: `5`;
  - maximum global volume usage reserved for user maps: `5 GiB` (refusing new imports/saves with `storage-full` when exceeded).
- FR-966: IF an upload or curation exceeds any limit in FR-965, THEN THE SYSTEM SHALL reject it with a closed error naming the exceeded limit and cap value before allocating the bounded resource.
- FR-967: THE server SHALL ignore all user-supplied filenames when choosing storage paths, generating safe opaque server-assigned identifiers for uploads, jobs, maps, and versions.
- FR-968: THE importer worker SHALL open no network connections and read no files outside its dedicated job scratch directory (no access to the database, environment secrets, other users' maps, or system paths).

### Storage and immutable versioning
- FR-969: THE server SHALL store uploaded community map packages on the server volume alongside the database under a dedicated user-maps hierarchy organised by server-assigned map id and version id, keeping predefined maps untouched.
- FR-970: THE server SHALL store map ownership, display title, visibility (`private`), active version pointer, version history, content digests, optional spec 051 provenance metadata, and import job records in the database using atomic transactions; a package version becomes visible only after all its files are written, verified, and atomically committed.
- FR-971: EVERY stored map version SHALL be immutable once committed: editing a map (FR-976..FR-985) SHALL create a **new** version rather than overwriting files on disk; deleting a map removes it from the owner's "Mis mapas" list and deletes unreferenced files, while preserving any version referenced by an existing running or finished match until retention allows cleanup (or hiding it from listings while keeping match integrity).

### Playability (dynamic catalog without restart)
- FR-972: THE server's map catalog SHALL load newly imported and edited private maps dynamically without requiring a server restart.
- FR-973: WHEN a signed-in user opens Create Match, THE web UI SHALL display a "Mis mapas" section listing their private maps (thumbnail, display name, territory/faction counts, active version, and flag-eligibility badge if flagged) alongside the existing predefined maps.
- FR-974: WHEN the owning user creates a match on a private map, THE server SHALL validate the active version, bind the match to that **exact immutable version and content digest**, and allow the match to run identically to a predefined-map match (same rules, viewer rendering, labels, flags, and reveal animations).
- FR-975: MATCHES created on a private map SHALL never list that private map in public catalogs or expose it to Discord bot `/ff create`; only predefined maps remain available to `/ff create` until a later publishing spec enables public community maps.

### Light in-page editor (post-import)
- FR-976: AFTER a map is imported (or when opening any map they own from "Mis mapas"), THE owner SHALL be able to open a **light editor** that previews the current map and lets them modify:
  1. **Map display name** (length-bounded plain text);
  2. **Territory names** (inline edit or search-and-edit list, highlighting the territory on the map);
  3. **Faction names** (inline edit);
  4. **Faction colours** (hex colour picker/input with validation, duplicate-colour check, and an option to auto-assign distinct palette colours);
  5. **Territory-to-faction assignment** (reassign any territory to an existing faction or to a newly created faction; optional bulk reassignment).
- FR-977: THE light editor SHALL NOT allow drawing, erasing, splitting, merging, or moving territory borders; pixel geometry and territory adjacency remain fixed from the import.
- FR-978: WHEN reassigning territories leaves a faction with zero territories, THE editor SHALL require the user either to remove the empty faction or to assign at least one territory to it before saving; saving a map with fewer than two non-empty factions SHALL be refused with `too-few-factions`.
- FR-979: WHEN the user saves light edits, THE server SHALL re-validate the entire resulting package (names, colours, faction assignments, minimum factions, map connectivity, digest, and flag rules) without trusting the client, write the changes as a **new immutable version**, reuse the unchanged id image bytes (copied or safely linked by version), and report any validation errors in Spanish without mutating the previous version.
- FR-980: THE editor SHALL clearly warn when unsaved changes exist and allow reverting to the last saved version before saving; previous versions referenced by matches remain unaffected.

### Faction flags editor (specs 050 and 051)
- FR-981: THE light editor SHALL let the owner attach, replace, or remove a flag for any faction, or assign one shared flag slot across multiple factions, targeting spec 050's exact package format (`64×42` pixel cells, optional `flags` descriptor, single raster atlas, `<= 2 MiB`, exact grid dimensions, PNG or WebP, never SVG, aspect ratio preserved with transparent padding, SHA-256 bound to presentation data).
- FR-982: THE editor SHALL support all four flag origins approved in spec 051 (D4):
  1. **Built-in catalogue** (`catalogue`): pick from the platform's verified public-domain flag catalogues;
  2. **Wikimedia Commons** (`wikimedia-commons`): look up and attach a file by Commons URL, verified against the hardened Commons dual-template check (spec 051 FR-933);
  3. **External URL** (`external-url`): record an `https://` source URL and licence/author metadata (never fetched by the server to prevent SSRF, per spec 051 NFR-272);
  4. **Own work / custom raster upload** (`own-work`): upload a PNG/WebP raster image (never SVG, `<= 2 MiB`) resized client-side or server-side into a `64×42` cell with aspect ratio preserved and dedicated to `CC0`.
- FR-983: FOR every populated flag slot, THE editor SHALL display and collect the spec 051 provenance metadata (`origin`, `licence`, `licenceUrl`, `sourceUrl`, `author`, `cellSha256`) and validate it against spec 051's rules (`PD`, `CC0`, `own-work` CC0, or plain `CC-BY-4.0`/`3.0`/`2.0`; mandatory `author`, `sourceUrl`, and `licenceUrl` for `CC-BY-*`; rejecting `CC BY-SA`, `CC BY-NC`, `CC BY-ND`, `GFDL`, `GPL`, `OGL`, `Free Art`, `copyrighted`, `fair use`, `non-free`, or `share-alike`).
- FR-984: WHEN a user attaches a flag whose licence or metadata fails spec 051 eligibility (for example, a Wikimedia Commons file with `PD-old` + `CC BY-SA`), THE editor SHALL clearly badge that flag as ineligible for future public listing, name the closed reason in Spanish, and offer a **one-click action to drop all ineligible flags** (returning those factions cleanly to colour swatches, or removing the flag atlas if zero flags remain). While the map remains **private**, technically safe flags (spec 050 FR-906/FR-907: no SVG, `<= 2 MiB`, valid raster grid, matching SHA-256) MAY be saved with the warning badge (per spec 051 FR-937), or rejected outright if the user chooses the stricter policy in Open questions.
- FR-985: ON save, THE server SHALL independently re-verify every flag atlas byte (magic bytes, size, dimensions, SHA-256), every provenance entry binding (`atlasSha256`, `cellSha256`), every `catalogue` match, and every `wikimedia-commons` slot via spec 051 FR-933 (bounded timeout, strict `commons.wikimedia.org` host allowlist, rate-limited); the server SHALL store the provenance manifest as private server-side metadata bound to `flags.sha256` without altering the core 3-file package structure (spec 051 D1).

### Backward compatibility
- FR-986: ALL predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`), existing server matches, the Discord bot, and flagless/unmodified community maps SHALL continue to validate, load, and play unchanged.

## Non-functional requirements
- NFR-279 (**Process isolation & resource bounds**): Server-side import jobs run outside the HTTP event loop with explicit wall-clock timeout (`60 s` default) and bounded memory; a hung, malformed, or hostile upload must never stall live matches, SSE streams, or crash the server process.
- NFR-280 (**Security — uploads, paths, XSS, SSRF**): All uploaded JSON/image files enforce byte caps before parsing/decoding; storage paths use server-generated opaque ids only (no path traversal); raw SVG is refused everywhere; map/territory/faction/author names are treated as plain text and escaped everywhere; Commons verification uses strict `commons.wikimedia.org` allowlisting, bounded timeouts, bounded response sizes, and rate limits; the server never fetches arbitrary `external-url` hosts.
- NFR-281 (**Privacy & secrets — Constitution #5**): Discord user ids, session tokens, internal volume paths, and raw error stacks are never written to plain-text server logs or exposed in responses; logs emit closed events only.
- NFR-282 (**Core integrity & anti-spoiler**): `MatchState`, simulation rules, round seeds, commitment/reveal protocol, future-round secrecy, and the core 3-file map package format (`map.json`, `ids.png`, `presentation.json`) remain unchanged (pending user confirmation on Open questions).
- NFR-283 (**Zero new dependencies**): Implemented using existing repository dependencies and platform APIs only; any new dependency (such as archive/ZIP decoding or server-side WebP encoding) requires explicit user approval first.
- NFR-284 (**Determinism & reproducibility**): Given identical source bytes and curation parameters, the server-side import produces the same deterministic map package and report digest as the spec 028 offline importer.
- NFR-285 (**Responsive non-blocking UX**): Upload inspection and import status polling provide clear progress states on desktop and mobile; saving a light edit without re-rasterizing geometry completes within a few seconds on typical maps (`<= 1,000` territories).
- NFR-286 (**Account deletion handling**): When a signed-in user deletes their account (spec 048 FR-827), their private maps not referenced by any match are deleted from storage and listings; versions referenced by already-played matches stay retained safely for match integrity while their ownership reference is anonymised/cleared (consistent with spec 048 D1/FR-827).
- NFR-287 (**Language — Constitution #6**): Code, error kinds, identifiers, schemas, and docs in English; every user-facing UI string (Spanish) lives in the single UI strings module.
- NFR-288 (**Testability & visual verification**): Every FR and NFR has automated Vitest coverage using in-process fakes (no live Wikimedia Commons calls in tests), including tests for quota/timeout/isolation enforcement, immutable version preservation during active matches, forbidden-licence rejection, and dual-template Commons fixtures. Desktop (1280 px) and mobile (390 px) screenshots of "Mis mapas", the import form/errors, and the light editor (including flags) are reviewed before completion.
- NFR-289 (**Predefined map compatibility**): Byte-identical predefined maps and zero performance overhead on predefined-map matches.

## Edge cases
- **Non-vector image uploaded (JPEG/PNG photo or internet map)**: rejected clearly in Spanish explaining that only vector polygon sources are supported (pending Open decision OD-1).
- **Projected CRS (UTM metres)**: rejected with `coordinates-not-degrees` and a clear Spanish explanation telling the user to reproject to WGS84 (`EPSG:4326`) before uploading.
- **Unedited or conflicting properties**: `missing-unit-key` / `conflicting-unit-property` reported with exact feature indices and unit keys so the user can pick a unique key column.
- **Worker timeout or OOM on pathological polygons**: worker terminates cleanly, job transitions to `timed-out`/`failed`, scratch files are removed, and active matches keep running smoothly.
- **Server restart mid-import**: any job stuck in `queued` or `running` at startup is marked `failed` (`server-restarted`), its scratch directory is swept, and the user can retry.
- **Reassigning all territories out of a faction**: save is blocked until the empty faction is removed or given a territory; reducing the map to 1 faction is refused with `too-few-factions`.
- **Editing a map while a match is running on version 1**: version 1 stays untouched on disk and the running match finishes normally; the saved edit becomes version 2 for new matches.
- **Deleting a map that has finished/running matches**: hidden from "Mis mapas" immediately; unreferenced versions are deleted while match-referenced versions stay intact until no match references them.
- **Dual-template Wikimedia Commons flag (`PD-old` + `CC BY-SA`)**: flagged as ineligible under spec 051 FR-933; user sees the exact reason and can drop it in one click or replace it.
- **SVG or oversized image uploaded as custom flag**: refused immediately (`<= 2 MiB`, PNG/WebP magic bytes required).
- **Duplicate faction colours**: editor warns or refuses duplicates per spec 003a/004 validation rules and offers a one-click auto-assign.
- **Map version exceeds device WebGL limit**: import succeeds with a viewer-limit notice if inside server caps, and the viewer displays the graceful capability refusal message if opened on a device below that texture size.
- **Concurrent edits from two tabs**: optimistic version check prevents silently overwriting another tab's saved edit (returns a conflict error asking the user to reload the latest version).

## Out of scope
- Drawing, erasing, splitting, merging, or moving territory borders by hand.
- Publishing maps to a public community catalog ("Comunidad"), public search, pre-moderation admin review queue, author rights declarations, the `CC BY` viewer credits panel, admin takedowns, and lifting the production IP allowlist (recommended for **spec 053**).
- Allowing Discord bot `/ff create` to pick private community maps.
- Painted-image / raster-to-map import (route A: flat-colour PNG + legend), pending user decision OD-1.
- Automatic vectorization of arbitrary internet map images (JPG/PNG with labels, shading, anti-aliasing, or embedded legends).
- Server-side reprojection (e.g. UTM -> WGS84) or automatic geometry simplification.
- Changing predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`).
- Rendering flags on the WebGL map canvas or inside Discord select menus.
- Animated flags or raw third-party SVGs.

## Done criteria
- All approved open decisions (OD-1..OD-9) are resolved and recorded in this spec.
- Every FR (FR-952..FR-986) and NFR (NFR-279..NFR-289) is implemented and covered by passing automated tests.
- Server-side import produces the same package as the spec 028 offline importer on the sample fixture, respects configured caps/timeouts/quotas, and survives worker timeout/failure without disturbing running matches.
- Dynamic private catalog serves imported and edited maps with zero server restart; editing creates immutable versions without affecting active or finished matches.
- Light editor supports renaming territories/factions, changing faction colours, reassigning territories, and editing flags with full spec 050 + spec 051 provenance validation and one-click drop of ineligible flags.
- Desktop (1280 px) and mobile (390 px) screenshots of "Mis mapas", the importer flow (including error states), and the light editor (including flags) are reviewed.
- Deployment documentation lists every new environment variable (names, defaults, volume layout).
- `npm run typecheck` and `npm test` pass green; CI is green.

## Open questions
- [NEEDS CLARIFICATION] **OD-1 (Non-vector / random internet map images — Route A)**: Today only the vector route (GeoJSON polygons) exists. A random map image from the internet (JPG/PNG with labels, shading, anti-aliasing, borders, or legends) cannot be automatically converted into playable territories reliably; even spec 028's deferred **route A** requires a clean, flat-colour PNG with zero anti-aliasing/gradients/text plus a colour-to-name legend. Options: (A, **recommended**) **Vector only in v1**, route A in a later spec; (B) Add route A (flat-colour PNG + legend) inside this spec (adds significant scope and still rejects normal internet images); (C) Defer both route A and a simple in-page pixel cleaner to a dedicated spec after 053.
- [NEEDS CLARIFICATION] **OD-2 (Where the importer runs — server vs browser)**: `specs/archive/048-community-maps/scope.md` D6 previously accepted browser-side import, while this spec request asks for server-side execution of the spec 028 importer. Confirm amending D6 and spec 028 FR-586 so the server runs the importer inside an isolated worker process with hard caps, timeout, and concurrency limit. (**Recommended**: yes, server-side isolated worker.)
- [NEEDS CLARIFICATION] **OD-3 (Publishing to others — this spec vs later spec)**: Should public community publishing ("Comunidad", pre-moderation queue, author rights declaration, `CC BY` credits panel, takedowns) be included here or in **spec 053**? (**Recommended**: later spec 053, keeping 052 within 3 milestones while still enforcing spec 051 provenance and eligibility rules in the editor.)
- [NEEDS CLARIFICATION] **OD-4 (Uploaded source formats in v1)**: GeoJSON only vs also accepting zipped Shapefiles (`.shp`+`.dbf`+optional `.cpg`/`.prj`)? Reading `.zip` safely without adding a new dependency adds extra code/complexity or requires a new dependency. (**Recommended**: GeoJSON only in v1; zipped Shapefiles as a follow-up if needed.)
- [NEEDS CLARIFICATION] **OD-5 (Map format, presentation format, and `MatchState`)**: Confirm that `map.json`, `ids.png`, `presentation.json`, and `MatchState` remain **unchanged** (matching spec 050 and spec 051 D1), storing ownership, version history, and per-flag provenance strictly as server-side metadata in SQLite and the server volume. (**Recommended**: approve no format or `MatchState` changes.)
- [NEEDS CLARIFICATION] **OD-6 (Limits and quotas)**: Confirm the proposed env-tunable defaults in FR-965 (`32 MiB` source, `50,000` features, `2,000,000` positions, `<= 4,096 px` side, `<= 10,000` territories, `<= 9,999` factions, `60 s` timeout, `1` concurrent import, `10` maps / `100 MiB` per user, `5` imports / 24 h per user, `5 GiB` global cap). (**Recommended**: approve these defaults, all env-tunable.)
- [NEEDS CLARIFICATION] **OD-7 (New dependencies)**: Confirm **zero new runtime dependencies** in v1 (reusing existing packages and platform APIs for PNG/atlas handling, worker isolation, SQLite, and client-side flag resizing). (**Recommended**: approve zero new dependencies.)
- [NEEDS CLARIFICATION] **OD-8 (Secrecy-relevant server paths & immutable versions)**: Confirm private maps are strictly owner-only (never listed publicly or sent to `/ff create`), edits always create a **new immutable version** (leaving matches on prior versions intact), and no simulation, seed, commitment, or anti-spoiler path changes. (**Recommended**: approve.)
- [NEEDS CLARIFICATION] **OD-9 (Ineligible flags in private maps)**: Under spec 051 FR-937, should technically safe flags with ineligible licences (e.g. `CC BY-SA`, `NC`, `ND`, unverified Commons) be **allowed in private maps** with a clear warning badge and one-click drop button (recommended, matching spec 051 FR-937), or rejected even in private maps? (**Recommended**: allow privately with warning badge + one-click drop; enforce strict eligibility before publishing in spec 053.)
