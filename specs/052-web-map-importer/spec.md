# Spec 052 — Web Map Importer (Browser-Side)
Status: approved (2026-12-21, user: "Vale, lánzalo, o sea, te lo apruebo y lanza tanto el plan, sí, tanto el plan y las tareas con OPUS 5.6 también.."; D1–D8 closed)
Tier: Full SDD (touches dynamic private map catalog, new off-loop package validator, dedicated binary upload route, schema migration from v7, private-asset caching and authorization, immutable versioning with pending edits, browser-capable importer, and faction flag provenance validation under spec 051).
Ids: FR-952..FR-989, NFR-279..NFR-290 (highest in use on branch: FR-951, NFR-278 from spec 051; zero collisions). FR-987 to FR-989 added 2026-12-24.

User decisions (2026-12-21, quoted literally):
- **D1 (Browser-side conversion)**: *"Vale sí en el navegador ."* — The spec 028 vector map conversion runs in the user's browser (keeping `specs/archive/048-community-maps/scope.md` D6 and spec 028 FR-586 unchanged). The server never runs the importer; it only validates and stores the resulting finished package.
- **D2 (Importer + prepare step only, no post-import editor)**: *"Lo del editor es que lo veo como algo tan grande que es casi como hacer la v.2"* + *"Sí, me encajan los cuatro puntos."* — Spec 052 ships the importer with a **"prepare the map" step before conversion** (assign land territories to factions, set names, colours, and flags). Later changes are made by **re-importing** (D4). Editing an already built map in place and drawing/moving borders are future v2 (out of scope).
- **D3 (Private map privacy & Discord)**: *"vale"* (privacy) + *"primero en el enlace. Que a ver, pues a lo mejor no suyo sería que pueda hacer las dos, ¿no?"* (Discord) — Private-map matches inherit privacy: never in public lists, reachable **by match link only** in 052. A match-link holder sees the match and its map only inside that match and cannot open the map standalone or start another match with it. Owner-only `/ff create` on their own private map is a **wanted follow-up** (future work, not forbidden for good). Private map files and atlases must **never** be served with `Cache-Control: public`.
- **D4 (Pending edits when matches are running)**: *"vale"* — Re-importing a map that has running matches saves the new version as **pending** and applies it only when zero matches on that map are running. While an edit is pending, no new match can start on the old version, and the owner sees a notice such as *"Tu cambio se aplicará cuando terminen N partidas"*. Running matches keep their map and digest untouched.
- **D5 (Flag images & Wikimedia Commons verification)**: *"vale"* — Flag images are always uploaded by the user from the browser, picked from the built-in verified catalogue, or drawn with the built-in stripe tool (`own-work`, CC0). The server never fetches arbitrary URLs; the **single exception** is **Wikimedia Commons**, strictly to verify that the **original file's hash** and licence metadata match what was declared (spec 051 FR-933). Any other external link is only a declared `https://` source for manual pre-moderation (spec 053).
- **D6 (Forbidden licences rejected everywhere; no `CC BY` in 052 — closes OD-6)**: *"Vanebro."* — Forbidden licences are **always rejected**, including in private maps, at both the prepare step and server upload. **`CC BY` flags are NOT accepted in 052** (deferred to spec 053, where the credits panel exists). Only `PD`, `CC0`, and `own-work` CC0 are accepted in 052. `external-url` with a declared `PD`/`CC0` licence keeps its amber manual-review badge.
- **D7 (Remaining decisions closed — closes OD-1..OD-5)**: *"vale aunque se podría luego minar el mapa ese a ver intentar reducirlo o subir el límitelo yo a 35 40 megas y ver cómo reducir el mapa si se puede si no se puede pues nada Total era más un benchmark que un mapa que realmente se va a usar."* — GeoJSON only (OD-3 closed), vector-only in v1 with route A in a later spec (OD-1 closed), publishing/community catalog in spec 053 (OD-2 closed), zero new runtime dependencies (OD-5 closed), proposed limits approved with the **browser source cap raised to `40 MiB`** (OD-4 closed). Reducing the 75 MB `spain-municipios` source is noted as an optional later idea, out of scope.
- **D8 (SVG flag sources in the browser)**: *"¿Para esto no sería mejor subir las bandas en SVG? O sea, añadir que se pueda subir SVG, porque yo creo que todos los banderas tienen ese formato, ¿no?"* — The user may pick an **SVG, PNG, or WebP** file (`<= 2 MiB`) as a flag **source** in the browser. The browser rasterises it locally to the `64×42` cell and uploads **only the `flags.png` atlas**. SVG bytes never leave the browser, are never stored or served by the server, and are never inserted into the page DOM (decoded strictly as an image with no script execution and no external resource loading). For `wikimedia-commons`, the SHA-1 is computed over the original file picked by the user (SVG included) before rasterising. The server still refuses any SVG in the package (spec 050 rule unchanged).

## Context and goal
Today every map in the platform is built offline with the spec 028 command-line vector importer, copied manually onto the server volume, listed in server configuration, and activated by restarting the server. Signed-in accounts exist (spec 048), faction flags have a verified raster atlas format (spec 050), and flag licensing and provenance rules are approved for public community maps (spec 051), but regular users still cannot import or play their own maps from the web interface.

**Goal**: let any signed-in user load a GeoJSON vector source in the **browser**, run the spec 028 conversion locally with a **"prepare the map" step** (choose which land territories form each faction, set names, colours, and `PD`/`CC0`/`own-work` flags), upload the finished package to the server through a dedicated bounded binary upload route for full independent off-loop validation, and receive a **private** map in their own account ("Mis mapas") ready to play by match link without restarting the server. Later changes are done by re-importing (with the pending-edit safeguard whenever matches are running).

### Relationship to prior specs and current codebase reality
- **Spec 028 (vector map importer)**: defines the import pipeline, curation model, geometry checks, viewer-limit notices, and closed error kinds. **FR-586 remains unchanged**: the server never runs the importer (D1). Making the importer browser-capable with zero new dependencies (replacing its offline PNG codec and zlib usage with browser-safe equivalents) is **explicitly part of this spec**.
- **Spec 048 (accounts) and its scope document**: provides Discord sign-in (`discord:<id>`), server-side sessions, and origin checks for cookie-authenticated writes. **Scope decision D6 (browser-side import) remains unchanged** (D1).
- **Spec 050 (faction flags)**: defines the optional flag atlas descriptor, `64×42` raster cells, `<= 2 MiB` cap, no-SVG rule, SHA-256 verification, Option 3 visual framing, and colour-swatch fallback. Note: **052 accepts PNG flag atlases (`flags.png`) only** on upload, because decoding WebP on the server would require a new dependency.
- **Spec 051 (flag licences and credits)**: defines the provenance manifest schema, forbidden licence markers, and hardened Wikimedia Commons dual-template check. In 052, only `PD`, `CC0`, and `own-work` CC0 are accepted; `CC BY` waits for spec 053's credits panel (D6).
- **New server capabilities required (not present today)**:
  - The server currently has **no PNG pixel decoder and no pixel-contact adjacency validator** (the viewer has its own pure PNG decoder with injected inflate). Server-side validation of finished uploaded packages is **new work** running off the main event loop with bounded memory, time, and queue (distinct from the rejected import worker).
  - Normal server request bodies are capped at **`4,096` bytes**; package upload requires a **dedicated bounded binary upload route**.
  - Map files are currently served at `/maps/:mapId/:file` without match context; private maps require **match-scoped asset access** tied to the exact immutable version/digest.
  - The database is currently at **schema version `7`**; private maps, immutable versions, pending edits, quotas, and flag provenance require a **new schema version with a migration**.

### Milestone sizing check
This spec fits within the **3-milestone Full-SDD limit**:
1. **Milestone 1 (Server foundation & privacy)**: schema migration (from v7), volume storage layout, dedicated bounded binary upload route, off-loop PNG/adjacency package validator (`flags.png` only), dynamic private catalog, match-scoped asset delivery (`Cache-Control: private, no-store`), exclusion from public lists/history/ranking, account/global quota accounting, and pending-edit lifecycle + startup recovery.
2. **Milestone 2 (Browser importer & "Mis mapas")**: making the spec 028 importer browser-capable with zero new dependencies, local inspect/conversion with progress & cancel, import form (without insets/context layers), "prepare the map" step (factions, names, colours, validity checks), Spanish error/viewer-limit reporting, "Mis mapas" & Create Match integration, and pending-edit notices/discard.
3. **Milestone 3 (Flags & spec 051 provenance)**: browser flag upload, built-in verified catalogue, built-in stripe tool (`own-work` CC0), Wikimedia Commons original-file SHA-1 + hardened licence check, rejection of forbidden licences and `CC BY` in 052, and amber manual-review badge for `external-url` (`PD`/`CC0`).

## Users
- **Signed-in user (map author)**: imports GeoJSON source data in the browser, prepares factions/names/colours/flags, uploads the resulting private map, re-imports to update it, discards pending edits if needed, and plays link-shared unlisted matches on it.
- **Match-link holder (invited player/spectator)**: views and plays an unlisted match on a private map strictly inside that match (able to read that match's bound map files via match-scoped access), without standalone access to the map.
- **Visitor (signed-out user)**: cannot import, upload, manage, or browse private maps; continues playing public and predefined maps unchanged.
- **Operator**: configures limits, quotas, and storage caps via environment variables and monitors global volume usage.

## User stories
- US-1. As a signed-in user, I want to load a GeoJSON source in my browser and configure basic import settings (key/name columns, selection, grouping, projection, sea seeds) so that I can build a playable map without command-line tools.
- US-2. As a signed-in user, I want a "prepare the map" step before conversion where I assign land territories to factions, set names and colours, and attach flags, with immediate validation errors before generating the package.
- US-3. As a signed-in user, I want clear Spanish validation errors naming every problem so that I can fix them without guessing.
- US-4. As a signed-in user, I want my imported map to appear privately in "Mis mapas" and be playable right away by match link without a server restart.
- US-5. As a signed-in user, I want to update my map by re-importing without breaking running matches, see how many matches must finish, and be able to discard a pending edit if I change my mind.
- US-6. As a signed-in user, I want to upload flag images, pick from the built-in catalogue, or draw simple stripe flags, with clear rejection of forbidden licences / `CC BY` (until spec 053) and a separate amber manual-review badge for declared `external-url` sources.

## Definitions
- **Private map**: a map owned by one signed-in account, excluded from public listings and `/ff create`, and managed only by its owner.
- **Unlisted match**: a match created on a private map; excluded from `GET /matches` and public community history/ranking, reachable only through its match link (D3).
- **Map version**: an immutable snapshot of a map package (id image, map structure, presentation data, optional `flags.png` atlas, and optional flag provenance manifest) identified by its content digest and a monotonic version number.
- **Running match** (for pending edits): any match on that map whose stage is **open lobby** or **in progress**. **Finished**, **halted**, and **expired** matches are terminal and do **not** block pending-edit promotion.
- **Pending edit**: a newly uploaded, validated map version submitted while one or more matches on that map are running; it waits to become active until zero running matches remain (D4).
- **Prepare step**: the pre-conversion browser step where the user assigns land territories to factions, sets names, colours, and flags, and validates rules before running the spec 028 conversion (D2).
- **Draft / unfinished upload**: an incomplete or unvalidated package upload in transit to the server before atomic commit.

## Functional requirements

### Access, authentication, and "Mis mapas"
- FR-952: THE SYSTEM SHALL allow only signed-in users (spec 048) to upload finished map packages, list their private maps, re-import (update) their maps, discard pending edits, delete their maps, or create matches on their private maps.
- FR-953: IF a signed-out visitor or a different signed-in user requests a private map's standalone metadata, management actions, or creation of a new match on it, THEN THE SYSTEM SHALL refuse the request with `unauthorized` or `not-found` without revealing whether the map exists for another account.
- FR-954: WHILE sign-in is disabled (spec 048 FR-816), THE SYSTEM SHALL hide the "Mis mapas" and importer entry points in the web UI and answer `sign-in-disabled` on every private-map and package-upload route.
- FR-955: ALL state-changing requests under the private-map and upload routes SHALL enforce spec 048's same-origin check (`forbidden-origin`) and per-source rate limits (`rate-limited`).

### Browser-side import and "prepare the map" step (D1, D2)
- FR-956: THE spec 028 vector importer core SHALL be made **browser-capable with zero new runtime dependencies**, replacing server/CLI-only PNG encoding and zlib dependencies with browser-compatible equivalents while preserving the existing CLI behaviour.
- FR-957: WHEN a signed-in user selects a GeoJSON source file in the browser importer, THE browser SHALL inspect it locally using the spec 028 inspect step (without uploading the raw source to the server) and present the deterministic summary (feature count, skipped null geometries, coordinate bounds, property names, types, uniqueness, and sample values).
- FR-958: THE browser import form SHALL let the user configure the core spec 028 settings for a first import: map display name, `columns.key`, `columns.name`, optional selection filters (property equality/set/range or bounding box) and exclusions, grouping (`territoryBy`, `factionBy`, optional `noOwner`), projection (`laea`, `equal-earth`, or `robinson`), image side (`64` up to the cap in FR-965), minimum piece size, optional gap fill / context gap / exclave reach / enclosed reach, optional sea seeds, and optional ocean tiling toggle. **Insets and context layers are NOT part of the v1 browser form** (users needing them use the offline CLI or a future enhancement).
- FR-959: BEFORE running pixel conversion, THE browser importer SHALL present a **"prepare the map" step** letting the user:
  1. inspect every land territory and sea zone derived from the selection/grouping;
  2. assign each land territory to an existing or newly created faction (with bulk reassignment support);
  3. edit the map display name, territory names, and faction names;
  4. edit faction colours (hex picker/input plus an option to auto-assign distinct palette colours);
  5. attach, share, or remove faction flags (FR-978..FR-982);
  6. preview the map configuration and re-import later by loading a previously saved local curation file (if exported) or choosing a new source.
- FR-960: THE prepare step SHALL enforce the following validity rules **before conversion** (and the server SHALL re-check them on upload):
  - **Sea zones cannot be assigned to factions** (`sea-with-faction`);
  - **Duplicate faction names and duplicate faction colours are always rejected** using the existing error kinds `duplicate-faction-name` and `duplicate-color` (duplicate **territory** names are **allowed**, matching existing presentation validation and shipped maps);
  - **Faction count bounds**: at least `2` non-empty factions (`too-few-factions`), at most `9,999` factions (`too-many-factions`, per spec 028 FR-607); every declared faction owns at least one land territory (`faction-without-territory`).
- FR-961: WHEN the user starts conversion, THE browser SHALL execute the spec 028 vector importer pipeline locally (in a background browser context so the UI stays responsive), show per-stage progress, allow cancelling before upload, and produce the finished package (`map.json`, `ids.png`, `presentation.json`, optional `flags.png`, optional spec 051 provenance manifest) plus a local preview before uploading.
- FR-962: THE browser importer SHALL render every closed import and validation error kind in plain Spanish from the single UI strings module, listing the specific offending units, property paths, or caps (including actionable hints such as reprojecting UTM metres to WGS84 degrees). WHEN conversion succeeds with viewer-limit notices (such as required texture size above `2,048 px`), THE browser UI SHALL display those notices clearly in Spanish before the user uploads the package.

### Dedicated upload route, off-loop server validation, and hygiene
- FR-963: THE server SHALL expose a **dedicated bounded binary upload route** (separate from the `4,096`-byte normal JSON body cap) for submitting finished packages (new map or re-import).
- FR-964: WHEN the user submits a finished package, THE server SHALL independently re-validate every byte without trusting the client — **including new server-side PNG decoding and pixel-contact adjacency verification** — running the heavy decode and pixel validation **off the main event loop** under bounded memory, bounded wall-clock time, and a bounded queue so live matches are not delayed:
  - package structure and exact allowlisted filenames (`map.json`, `ids.png`, `presentation.json`, optional `flags.png` — **PNG atlases only in 052**, optional provenance manifest);
  - core map schema, `ids.png` magic bytes, dimensions checked from header before decoding, exact pixel-contact adjacency re-derived from decoded pixels;
  - presentation rules (`duplicate-faction-name`, `duplicate-color`, faction count bounds, sea zones, valid names/colours);
  - optional `flags.png` atlas (spec 050 FR-906/FR-907) and provenance manifest (FR-982);
  - content digest.
  IF any check fails, THEN THE server SHALL store nothing in the user's catalog, discard staging data, and return every closed error reported for that stage so the UI displays it in Spanish.
- FR-965: THE system SHALL enforce configurable, environment-tuned limits before parsing/decoding (approved defaults, D7):
  - browser-side source file cap (advisory guard before reading): **`40 MiB`**, `<= 50,000` features, `<= 2,000,000` positions;
  - server-side finished package upload cap: **`16 MiB`** total (including optional `flags.png` `<= 2 MiB` and provenance manifest);
  - maximum image side: **`4,096 px`** (total pixels `<= 16,777,216`, checked from image header before decoding);
  - maximum territories: **`10,000`**; maximum factions: **`9,999`**;
  - maximum stored private maps per account: **`10`**;
  - maximum stored bytes per account: **`100 MiB`** (**counting active + pending versions only**; match-retained historical versions do **not** count against the account quota);
  - maximum accepted uploads per account per 24 hours: **`5`**;
  - maximum global volume usage reserved for user maps (including active, pending, and match-retained historical versions): **`5 GiB`**;
  - maximum concurrent in-flight uploads per account: **`1`** (`upload-in-progress`);
  - server off-loop validation queue bound and timeout: bounded queue (overflow refused with `validator-busy`) and bounded wall-clock timeout per validation.
- FR-966: **Single quota rule & global cap behaviour**: THE daily upload quota (`5` per 24 hours) SHALL be charged **only when a package upload passes validation and is persisted** (as an active version or a pending edit). Cancelled browser conversions, cancelled uploads, incomplete uploads, and rejected uploads SHALL NOT consume daily quota. WHEN the global volume cap (`5 GiB`) is reached, THE server SHALL refuse new uploads with `storage-full`, show a clear Spanish message, emit a closed operator log event, and never automatically delete active, pending, or match-referenced versions.
- FR-967: **Incomplete uploads, timeouts, and retention**: THE server SHALL abort and immediately cut any upload that exceeds body byte caps, stalls past its read timeout (`60 s`), or disconnects before completion, sending no partial write into the catalog and closing oversized unread bodies safely. Unfinished staging files SHALL expire and be swept automatically within `1 hour` (and at server startup). Browser-side draft settings stay local in the browser and consume zero server storage.
- FR-968: THE server SHALL ignore all user-supplied filenames when choosing storage paths, generating safe opaque server-assigned identifiers for maps, versions, and staging uploads.

### Storage, schema migration, immutable versioning, and pending edits (D4)
- FR-969: THE server SHALL store private map packages on the server volume alongside the database under a dedicated user-maps hierarchy organised by server-assigned map id and version id, leaving predefined maps untouched.
- FR-970: THE server SHALL bump the database **schema version** (currently `7`) with a forward migration adding tables/columns for private maps, immutable map versions, active/pending version pointers, match-to-version bindings, accepted upload quota records, and private flag provenance metadata, using atomic transactions so a version becomes visible only after all files are written, verified, and committed.
- FR-971: EVERY committed map version SHALL be immutable: **finished, halted, and expired matches SHALL keep resolving their exact bound version and digest** after any subsequent edit, promotion, or map deletion. Deleting a map removes it immediately from "Mis mapas", discards any pending edit (deleting its unreferenced pending files), blocks new matches, and deletes unreferenced versions while preserving any version referenced by a running or finished match.
- FR-972: WHEN the owner re-imports (edits) an existing private map while **zero** matches on that map are running (`open lobby` or `in progress`), THE server SHALL atomically promote the newly validated version to active immediately.
- FR-973: WHEN the owner re-imports (edits) an existing private map while **one or more** matches on that map are running (`open lobby` or `in progress`) (D4):
  1. match creation and re-import/promotion SHALL be **atomic** (checked inside one storage transaction so no new match can slip onto a superseded version);
  2. THE newly validated version SHALL be saved as **pending** without altering any running or finished match's map or digest;
  3. WHILE a pending edit exists, THE server SHALL refuse any request to create a **new** match on that map (`map-edit-pending`);
  4. THE owner's "Mis mapas" view SHALL display a clear Spanish notice stating how many running matches must finish (e.g. *"Tu cambio se aplicará cuando terminen N partidas"*);
  5. THE owner SHALL be able to **discard the pending edit** at any time, removing its unreferenced pending files and re-opening new match creation on the active version;
  6. WHEN **any** blocking match transitions to a terminal state (`finished`, `halted`, or `expired`) and zero running matches remain on that map, THE server SHALL atomically promote the pending version to active and clear the pending state;
  7. AT **server startup**, THE server SHALL inspect any map with a pending edit and atomically promote it if zero running matches remain;
  8. IF the owner submits another re-import while an edit is already pending, THEN the new validated version SHALL replace the pending version and unreferenced superseded pending files SHALL be removed.

### Playability, inherited privacy, match-scoped assets, and caching (D3)
- FR-974: THE server's map catalog SHALL load newly uploaded and promoted private maps dynamically without requiring a server restart.
- FR-975: WHEN a signed-in user opens Create Match, THE web UI SHALL display a "Mis mapas" section listing their private maps (thumbnail, display name, territory/faction counts, active version, pending-edit notice with discard control if any, and flag badges if flagged) alongside predefined maps.
- FR-976: WHEN the owner creates a match on a private map (with no pending edit), THE server SHALL bind the match atomically to that **exact immutable active version and content digest**. Matches on a private map SHALL **inherit privacy** (D3):
  - **excluded from `GET /matches`** (public match list) and public catalogs;
  - **excluded from public community history and ranking** (so unlisted match existence and map names never leak);
  - listed, with the map's name, in the **own profile of every signed-in player who played it** (owner or guest); any view of a profile by someone else (none exists today) SHALL show the result as "Mapa privado", without match id, map id or name (user, 2026-12-21);
  - **never offered to Discord bot `/ff create`** in 052 (owner-only `/ff create` on private maps is a wanted follow-up, not forbidden for good);
  - reachable **by match link only** in 052.
- FR-977: **Match-scoped asset access**: whoever holds a valid link to an unlisted match on a private map SHALL be able to read that match's bound map package files and optional `flags.png` atlas **strictly through a match-scoped asset route** bound to that match's exact immutable version and digest. Standalone `/maps/:mapId/:file` requests for a private map by non-owners SHALL be refused (`unauthorized` / `not-found`), and a link holder SHALL NOT be able to list the map or start another match with it. **All private map files and private flag atlases SHALL be served with `Cache-Control: private, no-store`** (never `Cache-Control: public`).

### Faction flags in the prepare step (specs 050 & 051, D5, D6)
- FR-978: THE prepare step SHALL let the user attach, replace, share, or remove a flag for any faction, targeting spec 050's exact format (`64×42` raster cells, optional `flags` descriptor, single **`flags.png`** raster atlas `<= 2 MiB`, **no SVG in the package or on the server**, aspect ratio preserved with transparent padding, SHA-256 bound to presentation data). Browser-side flag input accepts SVG, PNG, or WebP source files (`<= 2 MiB`, D8), rasterising them locally before packing.
- FR-979: THE prepare step SHALL support the approved flag sources (D5, D8):
  1. **Built-in verified catalogue** (`catalogue`): pick from the platform's public-domain flag catalogues;
  2. **Browser image upload** (`own-work` or declared `PD`/`CC0` source): pick an **SVG, PNG, or WebP** source file (`<= 2 MiB`) and rasterise it locally in the browser to `64×42` preserving aspect ratio. SVG bytes SHALL never leave the browser, be stored, be served, or be inserted into the page DOM (decoded strictly as an image with no script execution and no external resource loading); an undecodable SVG or one with no usable intrinsic size SHALL show a clear Spanish error;
  3. **Built-in stripe tool** (`own-work`, CC0): draw simple horizontal/vertical/cross stripe flags directly in the browser (zero external dependencies);
  4. **Wikimedia Commons reference** (`wikimedia-commons`): attach a flag image (SVG, PNG, or WebP, `<= 2 MiB`) picked from the browser together with its `https://commons.wikimedia.org/...` source URL and the **original file's SHA-1 hash computed in the browser before rasterising** (SVG included);
  5. **External source link** (`external-url`): record an `https://` source URL (with declared `PD` or `CC0` licence) for an image picked and rasterised in the browser; **the server never fetches arbitrary `external-url` hosts** (it stores the link solely for manual pre-moderation in spec 053).
- FR-980: FOR every populated flag slot, THE prepare step SHALL collect and validate provenance metadata against the licences allowed in 052 (**`PD`, `CC0`, and `own-work` CC0 only**; **`CC BY` is NOT accepted in 052**, deferred to spec 053 — D6) and reject every forbidden licence marker (`CC BY-SA`, `CC BY-NC`, `CC BY-ND`, `GFDL`, `GPL`, `OGL`, `Free Art`, `copyrighted`, `fair use`, `non-free`, `share-alike`, and `CC BY` in 052).
- FR-981: THE prepare step SHALL display **two distinct, clearly separated badges** (never merged into one warning):
  1. **Rejected / forbidden licence** (error badge, e.g. `CC BY-SA`, `NC`, `ND`, `CC BY` in 052, dual-template Commons trap): explains the closed reason in Spanish and **blocks conversion/upload** until replaced or dropped via the **one-click "Quitar banderas no válidas" action** (reverting those factions to colour swatches, or dropping the atlas if none remain) (D6);
  2. **Manual review required** (info/amber badge for `external-url` with a declared `PD`/`CC0` licence, or `own-work` CC0): explains that the map is allowed privately and, if later submitted in spec 053, an admin will verify the declared source manually. **Not** removed by "Quitar banderas no válidas".
- FR-982: ON upload, THE server SHALL independently re-verify every `flags.png` atlas byte (magic bytes, size `<= 2 MiB`, dimensions, SHA-256), every provenance entry binding (`atlasSha256`, `cellSha256` per spec 051 FR-930), every `catalogue` match, and every `wikimedia-commons` slot via spec 051 FR-933 (strict `commons.wikimedia.org` allowlist, bounded timeout, bounded response size, rate limit):
  - For `wikimedia-commons`, the server compares the **declared original file's SHA-1 hash** and licence metadata against the Commons API for that file page. **`cellSha256` binds the provenance entry to the `64×42` atlas cell only.** The server does **NOT** prove that the resized `64×42` cell was derived from that original file; that visual match is reserved for manual pre-moderation in **spec 053**.
  - The server SHALL reject any forbidden licence or `CC BY` flag in 052 (D6) and SHALL never fetch any non-Commons URL.
  - The provenance manifest is stored as private server-side metadata bound to `flags.sha256` without altering the core 3-file package structure (spec 051 D1).

### Backward compatibility
- FR-983: ALL predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`), existing matches, the Discord bot, and spec 028's offline CLI SHALL continue to validate, load, and play unchanged.
- FR-984: A flagless imported map SHALL require no flag atlas and no flag provenance manifest.
- FR-985: THE core map format (`map.json`, `ids.png`, `presentation.json`), `MatchState`, simulation rules, and anti-spoiler boundary SHALL remain unchanged, except for the optional `source` of FR-987 and `shortName` of FR-989.
- FR-986: ALL existing standalone `/maps/:mapId/:file` routes for predefined maps SHALL continue to work identically, including spec 050's 1-year `immutable` caching when `?v=<sha256>` matches.

### Map data source (added 2026-12-24)
User approval: to *"¿te parece bien añadir al formato del mapa un campo opcional que diga de qué fuente salen sus datos?"* the answer was *"vale"*. Also approved: one line at the bottom right of the map, above the panel (above the tabs on a phone), that opens the data, licence and changes; in Discord once, in the message that opens the match, never on round images.
- FR-987: `presentation.json` MAY carry `source`, a code of the closed list in `packages/shared` (`natural-earth`, `cliopatria`). Name, licence, links and changes come from that one table, never from the user. The library's Countries and Regions maps set `natural-earth`; invented maps and the user's own files set none. The server SHALL refuse an upload whose `source` is any other value (`invalid-source`). A package without the field is unchanged byte for byte (same digest), and readers SHALL ignore a value they do not know. A re-import takes the source of the new package. IF the server predates the field, the web SHALL send the upload again without a public-domain source, and SHALL never drop one whose licence requires attribution.
- FR-988: WHEN a match's map names a known source, the viewer SHALL show that line and its detail, and the bot SHALL add one sentence to the message that opens the match, never to round messages or images. Without a known code neither shows anything. The review screen of the library takes its credit line from the same table.

### Short faction names on the map (added 2026-12-24)
User report: *"problema seria con nombres tan largos que salen ahi no? quitar los titulos (mantenerlos en el nombre, pero que no salgan en el visor o algo?"*. To an optional short name per faction, used only on the map, the answer was *"vale a la s 2"*.
- FR-989: a faction of `presentation.json` MAY carry `shortName`, with the rules of a name; it SHALL repeat no other short name and no other faction's name. The server SHALL refuse an upload that breaks this (`invalid-short-name`, `duplicate-short-name`); the viewer SHALL NOT refuse the package and draws the full name instead. It replaces the label drawn on the map only (viewer and round images; also a territory named after that faction), and the abbreviation ladder starts from it. Lists, chronicle, predictions, search, leaderboard, hover readout, capture captions, Discord texts and accessibility keep the full name. A package without the field is unchanged byte for byte. Library zones MAY carry it (`LibraryZone.shortName`); the conversion leaves out one that cannot be drawn. The own-file form does not offer it; renaming a faction there removes its short name, and a name the user writes removes an equal short name of another faction. A re-import takes the short names of the new package. IF the server predates the field, the web SHALL send the upload again without short names, keeping the `source` rules of FR-987.

## Non-functional requirements
- NFR-279 (**Zero server-side conversion load; bounded off-loop validation**): Spec 028 conversion runs in the browser (D1). Server-side PNG pixel decoding and adjacency verification of finished packages run **off the main event loop** with bounded memory, bounded wall-clock time, and a bounded queue so live matches and SSE streams are never stalled.
- NFR-280 (**Security — uploads, paths, XSS, SSRF**): Uploaded files enforce byte caps before parsing/decoding; incomplete/stalled uploads are cut immediately; storage paths use server-generated opaque ids only (no path traversal); **no SVG is ever accepted in the package or on the server**, and browser-side SVG flag sources (D8) are never inserted into the page DOM or sent off-device (decoded strictly as an image with no script execution and no external resource loading); names and author fields are plain text escaped everywhere; the server **only** fetches `commons.wikimedia.org` (strict allowlist, bounded timeout, bounded size, rate limit) and never fetches arbitrary URLs.
- NFR-281 (**Privacy & secrets — Constitution #5**): Discord user ids, session tokens, internal volume paths, and raw error stacks are never written to plain-text server logs or exposed in responses; logs emit closed events only. Private map files and atlases always carry `Cache-Control: private, no-store` (D3).
- NFR-282 (**Core integrity & anti-spoiler**): `MatchState`, simulation rules, round seeds, commitment/reveal protocol, future-round secrecy, and the core 3-file map package format remain unchanged.
- NFR-283 (**Zero new dependencies**): Browser importer adaptation, off-loop server PNG/adjacency validation, dedicated binary upload handling, and the stripe tool use existing repository dependencies and platform/browser APIs only. No new runtime dependency (no server WebP decoder, no ZIP library).
- NFR-284 (**Engine-scoped determinism**): Projections use floating-point trigonometry (`Math.sin`/`cos`/`asin`/`atan2`), which may differ slightly across JS engines. The browser importer SHALL produce deterministic output for the **same JS engine and version**, and its produced package SHALL **always pass validation** across all supported browsers. Comparison with the offline CLI is performed on a fixture **in the test runtime only** (not promised across different browsers): `map.json` and `presentation.json` byte for byte, `ids.png` by its decoded pixels (DU2, user, 2026-12-21).
- NFR-285 (**Measurable performance**):
  - Browser-side conversion for a reference map (`<= 1,000` territories, side `<= 2,048 px`) completes in **`<= 15 s`** on a typical desktop browser without blocking UI input;
  - Server-side off-loop validation and persistence of a finished package (`<= 16 MiB`, `<= 1,000` territories) completes in **`<= 2 s` median / `<= 5 s` p95**;
  - Listing "Mis mapas" completes in **`<= 200 ms` p95**.
- NFR-286 (**Account deletion handling**): When a signed-in user deletes their account (spec 048 FR-827), their private maps not referenced by any match are deleted from storage and listings (and pending edits discarded); versions referenced by already-played matches stay retained safely for match integrity while their ownership reference is anonymised/cleared.
- NFR-287 (**Language — Constitution #6**): Code, error kinds, identifiers, schemas, and docs in English; every user-facing UI string (Spanish) lives in the single UI strings module.
- NFR-288 (**Testability & visual verification**): Every FR and NFR has automated Vitest coverage using in-process fakes (no live Wikimedia Commons calls in tests), including tests for off-loop validator bounds, binary upload route cutoff/expiry, quota charging (active+pending only vs global cap), pending-edit promotion on `finished`/`halted`/`expired` + startup recovery + discard + delete-while-running, match-scoped asset access, `GET /matches` and history/ranking exclusion, `Cache-Control: private, no-store`, `duplicate-faction-name`/`duplicate-color`/`sea-with-faction`, allowed duplicate territory names, forbidden-licence/`CC BY` rejection vs manual-review badge separation, browser-side SVG flag rasterisation + SHA-1 before rasterisation + undecodable/sizeless SVG rejection + server-side SVG refusal, and Commons original-file SHA-1 + dual-template fixtures. Desktop (1280 px) and mobile (390 px) screenshots of "Mis mapas", the import + prepare flow, flag badges, and pending-edit notice are reviewed before completion.
- NFR-289 (**Predefined map compatibility**): Byte-identical predefined maps and zero performance overhead on predefined-map matches.
- NFR-290 (**Schema migration safety**): The schema migration from version `7` runs atomically on startup, preserves every existing table/row, and is covered by migration tests against a version-7 database fixture.

## Edge cases
- **Non-vector image selected (JPEG/PNG photo or internet map)**: rejected clearly in Spanish before conversion explaining that only GeoJSON vector polygon sources are supported (D7).
- **Projected CRS (UTM metres)**: rejected in the browser with `coordinates-not-degrees` and a clear Spanish explanation telling the user to reproject to WGS84 (`EPSG:4326`) first.
- **Duplicate territory names**: **allowed** (matching shipped maps such as `spain-municipios` and `world-1815`). Duplicate **faction** names (`duplicate-faction-name`) and duplicate **faction** colours (`duplicate-color`) are always rejected.
- **Sea zone assigned to a faction in prepare step**: blocked with `sea-with-faction`.
- **Incomplete or disconnected upload**: cut immediately, zero quota charged, zero catalog entry created, staging data swept within 1 hour.
- **Browser conversion cancelled by user**: stops locally, zero server request, zero quota charged.
- **Re-import while 2 matches are running (`open lobby` or `in progress`)**: saved as pending; new matches blocked (`map-edit-pending`); owner sees *"Tu cambio se aplicará cuando terminen 2 partidas"*; when match 1 ends (`finished`, `halted`, or `expired`) it updates to `1`; when match 2 ends the pending version promotes automatically.
- **Owner discards a pending edit**: pending files removed cleanly, active version remains, new matches are allowed again.
- **Deleting a map while matches are running**: hidden from "Mis mapas", pending edit discarded, new matches blocked, running/finished matches continue resolving their bound version intact.
- **Finished match after multiple re-imports**: still resolves and renders its exact original bound version and digest; retained historical version does not consume the owner's `100 MiB` quota (only the `5 GiB` global cap).
- **Global volume cap (`5 GiB`) reached**: new uploads refused with `storage-full`, closed operator event logged, zero active/pending/match-referenced versions deleted automatically.
- **Match-link holder opens an unlisted match**: can read that match's bound map package and `flags.png` via the match-scoped asset route (`Cache-Control: private, no-store`); standalone `/maps/:mapId/:file`, listing, and creating new matches are refused.
- **Dual-template Wikimedia Commons flag (`PD-old` + `CC BY-SA`)**: rejected with `forbidden-flag-licence` (red error badge; blocked at prepare and upload until replaced or dropped via "Quitar banderas no válidas").
- **`CC BY` flag in 052**: rejected with clear Spanish notice stating `CC BY` requires spec 053's credits panel (D6).
- **Commons original-file SHA-1 mismatch**: declared original-file SHA-1 does not match the Commons API for the declared file page → rejected. (A valid original-file SHA-1 check does **not** prove the `64×42` cell visually matches that original; visual matching happens during spec 053 pre-moderation.)
- **External URL with declared `PD`/`CC0` licence**: shows amber "manual review required" badge (distinct from forbidden-licence error); never fetched by the server; not removed by "Quitar banderas no válidas".
- **WebP flag atlas (`flags.webp`) uploaded in 052**: rejected (052 accepts `flags.png` only to avoid adding a server WebP dependency).
- **SVG flag source picked in the browser**: accepted if `<= 2 MiB` and decodable as an image with a usable intrinsic size; rasterised locally to `64×42` preserving aspect ratio, with SHA-1 computed over the original SVG bytes before rasterising (for `wikimedia-commons`). An undecodable SVG or one with no usable size shows a clear Spanish error. **SVG bytes sent to the server or embedded in a package** are always refused (spec 050 rule unchanged).
- **Oversized or unsupported custom flag source**: files `> 2 MiB` or formats other than SVG/PNG/WebP are refused immediately in the browser.
- **Concurrent upload attempts from two tabs**: second concurrent upload refused with `upload-in-progress`.

## Out of scope
- Post-import in-place map editor (editing an already built map without re-importing) — future v2 (D2).
- Drawing, erasing, splitting, merging, or moving territory borders by hand (D2).
- Server-side execution of the spec 028 importer, or server-side reprojection/simplification (D1).
- Insets and context layers inside the v1 browser import form (FR-958; still available via the spec 028 offline CLI).
- Publishing maps to a public community catalog ("Comunidad"), public search, pre-moderation admin review queue, author rights declarations, `CC BY` flags and credits panel (D6), admin takedowns, and lifting the production IP allowlist (**spec 053**).
- Owner-only Discord bot `/ff create` on private maps (**wanted follow-up**, not forbidden for good — D3).
- Zipped Shapefile uploads (GeoJSON only in v1 — D7).
- Painted-image / raster-to-map import (route A: flat-colour PNG + legend — D7, later spec).
- Automatic vectorization of arbitrary internet map images (JPG/PNG with labels, shading, anti-aliasing, or embedded legends).
- Server-side WebP flag atlas decoding (`flags.png` only in 052).
- Optional later idea: reducing the 75 MB `spain-municipios` benchmark source (D7).
- Changing predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`).
- Rendering flags on the WebGL map canvas or inside Discord select menus.
- Animated flags or raw third-party SVGs.

## Done criteria
- Every FR (FR-952..FR-989) and NFR (NFR-279..NFR-290) is implemented and covered by passing automated tests.
- Spec 028 importer runs in the browser with zero new dependencies, passes validation across supported browsers, and matches the offline CLI on the sample fixture in the test runtime within the NFR-285 budget.
- Schema migration from version `7` passes cleanly on a v7 fixture.
- Server validates finished packages off the main event loop (including PNG decoding and pixel-contact adjacency, `flags.png` only) through a dedicated bounded binary upload route, cuts/sweeps incomplete uploads, enforces quotas (active+pending per account, global cap across all retained versions), serves private assets via match-scoped routes with `Cache-Control: private, no-store`, and excludes private-map matches from `GET /matches` and public history/ranking.
- Pending-edit lifecycle works end-to-end (atomic with match creation, blocks new matches, keeps running/finished matches on exact bound versions, promotes on `finished`/`halted`/`expired` and at startup recovery, allows discard, handles delete-while-running).
- Prepare step enforces `sea-with-faction`, `duplicate-faction-name`, `duplicate-color`, faction count bounds (while allowing duplicate territory names), accepts SVG/PNG/WebP flag sources locally (`<= 2 MiB`, rasterised in-browser with no SVG ever leaving the browser or accepted on the server, SHA-1 computed over the original file before rasterising), rejects forbidden licences and `CC BY` (D6), supports Commons original-file SHA-1 + hardened licence check (explicitly documenting no server-side visual derivation proof), and separates error vs amber manual-review badges.
- Desktop (1280 px) and mobile (390 px) screenshots of "Mis mapas", the import + prepare flow, flag badges, and pending-edit notice are reviewed.
- Deployment documentation lists every new environment variable (names, defaults, volume layout).
- `npm run typecheck` and `npm test` pass green; CI is green.

## Open questions
- None — D1..D8 resolve every decision (2026-12-21). Spec approved; next step is plan + tasks.
