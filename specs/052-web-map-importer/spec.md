# Spec 052 — Web Map Importer (Browser-Side)
Status: draft (revised 2026-12-21 after Neon QA review and user decisions; awaiting final approval and remaining open decisions OD-1..OD-6)
Tier: Full SDD (touches dynamic private map catalog, package upload validation, private-asset caching and authorization, immutable versioning with pending edits, and faction flag provenance validation under spec 051).
Ids: FR-952..FR-985, NFR-279..NFR-289 (highest in use on branch: FR-951, NFR-278 from spec 051; zero collisions).

User decisions (2026-12-21, answering Neon QA review):
- **D1 (Browser-side conversion — "Vale sí en el navegador .")**: The spec 028 vector map conversion runs in the user's browser (keeping `specs/archive/048-community-maps/scope.md` D6 and spec 028 FR-586 unchanged). The server only validates and stores the resulting finished package using its existing map checks. No server-side import worker, queue, or worker memory cap.
- **D2 (Importer + prepare step only, no post-import editor — "Lo del editor es que lo veo como algo tan grande que es casi como hacer la v.2" / "Sí, me encajan los cuatro puntos.")**: Spec 052 covers the importer with a **"prepare the map" step before conversion** (assign land territories to factions, set names, colours, and flags). Later changes are made by **re-importing**, which counts as an edit (D4). Editing an already built map in place and drawing/moving borders are out of scope (future v2).
- **D3 (Private map privacy & caching — "vale")**: A private map's matches inherit privacy: never in public lists, reachable only through the match link or from the Discord server where it is played ("unlisted"). A match-link holder sees the match and its map **only inside that match** and cannot open the map standalone or use it in another match. Making a map usable by anyone requires publishing (spec 053). Private map files and atlases must **never** be served with `Cache-Control: public`.
- **D4 (Pending edits when matches are running — "vale")**: Re-importing a map that has running matches saves the new version as **pending** and applies it only when no match on that map is running. While an edit is pending, no new match can start on the old version, and the owner sees a notice such as *"Tu cambio se aplicará cuando terminen N partidas"*. Running matches keep their map and digest untouched.
- **D5 (Flag images & Commons verification — "vale")**: Flag images are always uploaded by the user from the browser, picked from the built-in verified catalogue, or drawn with the built-in stripe tool (`own-work`, CC0). The server never fetches arbitrary URLs; the **single exception** is **Wikimedia Commons**, strictly to verify that the image hash and licence metadata match what was declared (spec 051 FR-933). Any other external link is only a declared `https://` source for manual pre-moderation (spec 053).

## Context and goal
Today every map in the platform is built offline with the spec 028 command-line vector importer, copied manually onto the server volume, listed in server configuration, and activated by restarting the server. Signed-in accounts exist (spec 048), faction flags have a verified raster atlas format (spec 050), and flag licensing and provenance rules are approved for public community maps (spec 051), but regular users still cannot import or play their own maps from the web interface.

**Goal**: let any signed-in user upload vector source data into the **browser**, run the spec 028 conversion locally with a **"prepare the map" step** (choose which land territories form each faction, set names, colours, and flags), upload the finished package to the server for full independent validation, and receive a **private** map in their own account ("Mis mapas") ready to play without restarting the server. Later changes are done by re-importing (with the pending-edit safeguard whenever matches are running).

### Relationship to prior specs
- **Spec 028 (vector map importer)**: defines the import pipeline, curation model, geometry checks, viewer-limit notices, and closed error kinds. **Spec 028 FR-586 remains unchanged**: the server never runs the importer; conversion happens in the browser (D1).
- **Spec 048 (accounts) and its scope document**: provides Discord sign-in (`discord:<id>`), server-side sessions, and origin checks for cookie-authenticated writes. **Scope decision D6 (browser-side import) remains unchanged** (D1).
- **Spec 050 (faction flags)**: defines the optional flag atlas descriptor, `64×42` raster cells, `<= 2 MiB` cap, no-SVG rule, SHA-256 verification, Option 3 visual framing, and colour-swatch fallback.
- **Spec 051 (flag licences and credits)**: defines the approved provenance manifest schema, eligible licences (`PD`, `CC0`, `own-work` CC0, plain `CC-BY-4.0`/`3.0`/`2.0`), forbidden licence markers, hardened Wikimedia Commons dual-template check, and private-versus-public eligibility rules. This spec enforces those rules in the prepare step and during server-side package validation.

### Non-vector map images (open decision)
Only the **vector route** (polygon features with properties, such as GeoJSON) exists today. Spec 028 deferred the **painted-image route (route A: flat-colour PNG plus a colour-to-name legend)**. Random non-vector map images found on the internet (JPEG/PNG maps with anti-aliased lines, text labels, shading, gradients, or embedded legends) cannot be reliably converted into exact territories and adjacency without manual redrawing. Whether v1 stays vector-only, adds route A here, or defers route A to a later spec remains an open decision (OD-1).

## Users
- **Signed-in user (map author)**: imports vector source data in the browser, prepares factions/names/colours/flags, uploads the resulting private map, re-imports to update it, and plays unlisted matches on it.
- **Match-link holder (invited player/spectator)**: views and plays an unlisted match on a private map strictly inside that match, without standalone access to the map.
- **Visitor (signed-out user)**: cannot import, upload, manage, or browse private maps; continues playing public and predefined maps unchanged.
- **Operator**: configures limits, quotas, and storage caps via environment variables and monitors volume usage.

## User stories
- US-1. As a signed-in user, I want to load a vector source in my browser and configure basic import settings (key/name columns, selection, grouping, projection, sea seeds) so that I can build a playable map without command-line tools.
- US-2. As a signed-in user, I want a "prepare the map" step before conversion where I assign land territories to factions, set names and colours, and attach flags, with immediate validation errors before generating the package.
- US-3. As a signed-in user, I want clear Spanish validation errors naming every problem so that I can fix them without guessing.
- US-4. As a signed-in user, I want my imported map to appear privately in "Mis mapas" and be playable right away without a server restart, while keeping its matches unlisted.
- US-5. As a signed-in user, I want to update my map by re-importing without breaking running matches, with a clear notice saying when my pending change will take effect.
- US-6. As a signed-in user, I want to upload flag images, pick from the built-in catalogue, or draw simple stripe flags, and see separate badges for forbidden licences versus links needing manual review under spec 051.

## Definitions
- **Private map**: a map owned by one signed-in account, excluded from public listings and the Discord bot `/ff create`, and managed only by its owner.
- **Unlisted match**: a match created on a private map; excluded from public match lists, reachable only through its match link or from the Discord server where it is played (D3).
- **Map version**: an immutable snapshot of a map package (id image, map structure, presentation data, optional flag atlas, and optional flag provenance manifest) identified by its content digest and a monotonic version number.
- **Pending edit**: a newly uploaded, validated map version submitted while one or more matches on that map are still running; it waits to become active until zero matches on that map are running (D4).
- **Prepare step**: the pre-conversion browser step where the user assigns land territories to factions, sets names, colours, and flags, and validates rules before running the spec 028 conversion (D2).
- **Publication-ready flag**: a flag slot whose provenance and licence pass all of spec 051's rules (`PD`, `CC0`, `own-work` CC0, or plain `CC BY` with required attribution), as opposed to a flag allowed only for private play.
- **Draft upload**: an incomplete or unvalidated package upload in transit to the server before atomic commit.

## Functional requirements

### Access, authentication, and "Mis mapas"
- FR-952: THE SYSTEM SHALL allow only signed-in users (spec 048) to upload finished map packages, list their private maps, re-import (update) their maps, delete their maps, or create matches on their private maps.
- FR-953: IF a signed-out visitor or a different signed-in user requests a private map's standalone metadata, management actions, or creation of a new match on it, THEN THE SYSTEM SHALL refuse the request with `unauthorized` or `not-found` without revealing whether the map exists for another account.
- FR-954: WHILE sign-in is disabled (spec 048 FR-816), THE SYSTEM SHALL hide the "Mis mapas" and importer entry points in the web UI and answer `sign-in-disabled` on every private-map and package-upload route.
- FR-955: ALL state-changing requests under the private-map and upload routes SHALL enforce spec 048's same-origin check (`forbidden-origin`) and per-source rate limits (`rate-limited`).

### Browser-side import and "prepare the map" step (D1, D2)
- FR-956: WHEN a signed-in user selects a vector source file in the browser importer, THE browser SHALL inspect it locally using the spec 028 inspect step (without uploading the raw source to the server) and present the deterministic summary (feature count, skipped null geometries, coordinate bounds, property names, types, uniqueness, and sample values).
- FR-957: THE browser import form SHALL let the user configure the core spec 028 settings for a first import: map display name, `columns.key`, `columns.name`, optional selection filters (property equality/set/range or bounding box) and exclusions, grouping (`territoryBy`, `factionBy`, optional `noOwner`), projection (`laea`, `equal-earth`, or `robinson`), image side (`64` up to the cap in FR-965), minimum piece size, optional gap fill / context gap / exclave reach / enclosed reach, optional sea seeds, and optional ocean tiling toggle. **Insets and context layers are NOT part of the v1 browser form** (users needing them use the offline CLI or a future enhancement).
- FR-958: BEFORE running pixel conversion, THE browser importer SHALL present a **"prepare the map" step** letting the user:
  1. inspect every land territory and sea zone derived from the selection/grouping;
  2. assign each land territory to an existing or newly created faction (with bulk reassignment support);
  3. edit the map display name, territory names, and faction names;
  4. edit faction colours (hex picker/input plus an option to auto-assign distinct palette colours);
  5. attach, share, or remove faction flags (FR-978..FR-981);
  6. preview the map configuration and re-import later by loading a previously saved local curation file (if exported) or choosing a new source.
- FR-959: THE prepare step SHALL enforce the following validity rules **before conversion** (and the server SHALL re-check them on upload):
  - **Sea zones cannot be assigned to factions** (`sea-with-faction`);
  - **Duplicate faction names, duplicate territory names (within the map's validation rules), and duplicate faction colours are always rejected** (`invalid-name` / `duplicate-color`);
  - **Faction count bounds**: at least `2` non-empty factions (`too-few-factions`), at most `9,999` factions (`too-many-factions`, per spec 028 FR-607); every declared faction owns at least one land territory (`faction-without-territory`).
- FR-960: WHEN the user starts conversion, THE browser SHALL execute the spec 028 vector importer pipeline locally (in a background browser context so the UI stays responsive), show per-stage progress, allow cancelling before upload, and produce the finished package (`map.json`, `ids.png`, `presentation.json`, optional `flags.png`/`flags.webp`, optional spec 051 provenance manifest) plus a local preview before uploading.
- FR-961: THE browser importer SHALL render every closed import and validation error kind in plain Spanish from the single UI strings module, listing the specific offending units, property paths, or caps (including actionable hints such as reprojecting UTM metres to WGS84 degrees).
- FR-962: WHEN conversion succeeds with viewer-limit notices (such as required texture size above `2,048 px`), THE browser UI SHALL display those notices clearly in Spanish before the user uploads the package.

### Package upload, server-side validation, and incomplete-upload hygiene
- FR-963: WHEN the user confirms upload of a finished package (for a new map or a re-import), THE server SHALL independently re-validate every byte without trusting the client: package structure, core map schema, `ids.png` dimensions/magic/pixel-contact adjacency, presentation rules (names, colours, faction bounds, sea zones), optional flag atlas (spec 050 FR-906/FR-907), optional provenance manifest (spec 051), and content digest.
- FR-964: IF any server validation check fails, THEN THE server SHALL store nothing in the user's map catalog, discard temporary staging data, and return every closed error reported for that stage so the UI displays it in Spanish.
- FR-965: THE system SHALL enforce configurable, environment-tuned limits before parsing/decoding (proposed defaults, pending confirmation in OD-4):
  - browser-side source file cap (advisory guard before reading): `32 MiB`, `<= 50,000` features, `<= 2,000,000` positions;
  - server-side finished package upload cap: `16 MiB` total (including optional flag atlas `<= 2 MiB` and provenance manifest);
  - maximum image side: `4,096 px` (total pixels `<= 16,777,216`, checked from image header before decoding);
  - maximum territories: `10,000`; maximum factions: `9,999`;
  - maximum stored private maps per account: `10`;
  - maximum total stored bytes per account: `100 MiB` (including active, pending, and retained match-referenced versions);
  - maximum accepted uploads per account per 24 hours: `5`;
  - maximum global volume usage reserved for user maps: `5 GiB` (refusing new uploads with `storage-full`);
  - maximum concurrent in-flight uploads per account: `1` (overflow refused with `upload-in-progress`).
- FR-966: **Single quota rule**: THE daily upload quota (`5` per 24 hours) SHALL be charged **only when a package upload passes validation and is persisted** (as an active version or a pending edit). Cancelled browser conversions, cancelled uploads, incomplete uploads, and rejected uploads SHALL NOT consume daily quota.
- FR-967: **Incomplete uploads, timeouts, and retention**: THE server SHALL abort and immediately cut any upload that exceeds body byte caps, stalls past its read timeout (`60 s`), or disconnects before completion, sending no partial write into the catalog and closing oversized unread bodies safely. Unfinished staging files SHALL expire and be swept automatically within `1 hour` (and at server startup). Browser-side draft settings stay local in the browser and consume zero server storage.
- FR-968: THE server SHALL ignore all user-supplied filenames when choosing storage paths, generating safe opaque server-assigned identifiers for maps, versions, and staging uploads.

### Storage, immutable versioning, and pending edits (D4)
- FR-969: THE server SHALL store private map packages on the server volume alongside the database under a dedicated user-maps hierarchy organised by server-assigned map id and version id, leaving predefined maps untouched.
- FR-970: THE server SHALL store map ownership, display title, visibility (`private`), active version pointer, optional pending version pointer, version history, content digests, and optional spec 051 provenance metadata in the database using atomic transactions; a package version becomes visible only after all its files are written, verified, and atomically committed.
- FR-971: EVERY committed map version SHALL be immutable: deleting a map removes it from "Mis mapas" and deletes unreferenced files, while preserving any version referenced by a running or finished match until retention allows cleanup.
- FR-972: WHEN the owner re-imports (edits) an existing private map while **zero** matches on that map are running, THE server SHALL promote the newly validated version to active immediately.
- FR-973: WHEN the owner re-imports (edits) an existing private map while **one or more** matches on that map are running (D4):
  1. THE newly validated version SHALL be saved as **pending** without altering any running match's map or digest;
  2. WHILE a pending edit exists, THE server SHALL refuse any request to create a **new** match on that map (`map-edit-pending`);
  3. THE owner's "Mis mapas" view SHALL display a clear Spanish notice stating how many matches must finish (e.g. *"Tu cambio se aplicará cuando terminen N partidas"*);
  4. WHEN the last running match on that map finishes (or ends), THE server SHALL atomically promote the pending version to active and clear the pending state;
  5. IF the owner submits another re-import while an edit is already pending, THEN the new validated version SHALL replace the pending version and unreferenced superseded pending files SHALL be removed.

### Playability, inherited privacy, and caching (D3)
- FR-974: THE server's map catalog SHALL load newly uploaded and promoted private maps dynamically without requiring a server restart.
- FR-975: WHEN a signed-in user opens Create Match, THE web UI SHALL display a "Mis mapas" section listing their private maps (thumbnail, display name, territory/faction counts, active version, pending-edit notice if any, and flag-eligibility badge if flagged) alongside predefined maps.
- FR-976: WHEN the owner creates a match on a private map (with no pending edit), THE server SHALL bind the match to that **exact immutable active version and content digest**. Matches on a private map SHALL **inherit privacy** (D3):
  - never appear in public match lists or public catalogs;
  - never be offered to Discord bot `/ff create`;
  - be reachable only through the match link or from the Discord server where the match is played ("unlisted").
- FR-977: WHEN a match-link holder who is not the map owner opens an unlisted match on a private map, THE server SHALL allow reading that private map's package files and flag atlas **strictly scoped to that match** and SHALL refuse any attempt to open the map standalone, list it, or start another match with it. **All private map files and private flag atlases SHALL be served with `Cache-Control: private, no-store`** (never `Cache-Control: public`).

### Faction flags in the prepare step (specs 050 & 051, D5)
- FR-978: THE prepare step SHALL let the user attach, replace, share, or remove a flag for any faction, targeting spec 050's exact format (`64×42` raster cells, optional `flags` descriptor, single raster atlas `<= 2 MiB`, PNG or WebP, never SVG, aspect ratio preserved with transparent padding, SHA-256 bound to presentation data).
- FR-979: THE prepare step SHALL support the approved flag sources (D5):
  1. **Built-in verified catalogue** (`catalogue`): pick from the platform's public-domain flag catalogues;
  2. **Browser image upload** (`own-work` or declared source): upload a PNG/WebP raster image (never SVG, `<= 2 MiB`) resized in the browser to `64×42` preserving aspect ratio;
  3. **Built-in stripe tool** (`own-work`, CC0): draw simple horizontal/vertical/cross stripe flags directly in the browser (zero external dependencies);
  4. **Wikimedia Commons reference** (`wikimedia-commons`): attach a flag image downloaded/uploaded from the browser with its `https://commons.wikimedia.org/...` source URL; the server verifies the image hash and hardened Commons licence metadata (spec 051 FR-933);
  5. **External source link** (`external-url`): record an `https://` source URL for an image uploaded from the browser; **the server never fetches arbitrary `external-url` hosts** (it stores the link solely for manual pre-moderation in spec 053).
- FR-980: FOR every populated flag slot, THE prepare step SHALL collect and validate spec 051's provenance metadata (`origin`, `licence`, `licenceUrl`, `sourceUrl`, `author`, `cellSha256`) against eligible licences (`PD`, `CC0`, `own-work` CC0, plain `CC-BY-4.0`/`3.0`/`2.0`; mandatory `author`, `sourceUrl`, and `licenceUrl` for `CC-BY-*`) and forbidden licence markers (`CC BY-SA`, `CC BY-NC`, `CC BY-ND`, `GFDL`, `GPL`, `OGL`, `Free Art`, `copyrighted`, `fair use`, `non-free`, `share-alike`).
- FR-981: THE prepare step SHALL display **two distinct, clearly separated badges** (never merged into one warning):
  1. **Forbidden / ineligible licence** (error badge, e.g. `CC BY-SA`, `NC`, `ND`, dual-template Commons trap, missing `CC BY` attribution): explains the closed reason in Spanish and is eligible for the **one-click "Quitar banderas no válidas" action** (reverting those factions to colour swatches, or dropping the atlas if none remain). Under spec 051 FR-937 (pending confirmation in OD-6), technically safe ineligible flags MAY still be saved in a **private** map with this badge;
  2. **Manual review required** (info/amber badge for `external-url` with an eligible declared licence, or `own-work` CC0): explains that the map can be submitted later in spec 053 where an admin verifies the declared source manually. **Not** removed by "Quitar banderas no válidas".
- FR-982: ON upload, THE server SHALL independently re-verify every flag atlas byte (magic bytes, size, dimensions, SHA-256), every provenance entry binding (`atlasSha256`, `cellSha256`), every `catalogue` match, and every `wikimedia-commons` slot via spec 051 FR-933 (strict `commons.wikimedia.org` allowlist, bounded timeout, bounded response size, rate limit, verifying both hash and licence match what was declared). The server SHALL never fetch any non-Commons URL. The provenance manifest is stored as private server-side metadata bound to `flags.sha256` without altering the core 3-file package structure (spec 051 D1).

### Backward compatibility
- FR-983: ALL predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`), existing matches, the Discord bot, and spec 028's offline CLI SHALL continue to validate, load, and play unchanged.
- FR-984: A flagless imported map SHALL require no flag atlas and no flag provenance manifest.
- FR-985: THE core map format (`map.json`, `ids.png`, `presentation.json`), `MatchState`, simulation rules, and anti-spoiler boundary SHALL remain unchanged.

## Non-functional requirements
- NFR-279 (**Zero server-side conversion load**): Because spec 028 conversion runs in the browser (D1), a large or pathological source file never consumes server CPU/RAM during conversion; the server only receives bounded finished packages.
- NFR-280 (**Security — uploads, paths, XSS, SSRF**): All uploaded files enforce byte caps before parsing/decoding; incomplete/stalled uploads are cut immediately; storage paths use server-generated opaque ids only (no path traversal); raw SVG is refused everywhere; names and author fields are plain text escaped everywhere; the server **only** fetches `commons.wikimedia.org` (strict allowlist, bounded timeout, bounded size, rate limit) and never fetches arbitrary URLs.
- NFR-281 (**Privacy & secrets — Constitution #5**): Discord user ids, session tokens, internal volume paths, and raw error stacks are never written to plain-text server logs or exposed in responses; logs emit closed events only. Private map files and atlases always carry `Cache-Control: private, no-store` (D3).
- NFR-282 (**Core integrity & anti-spoiler**): `MatchState`, simulation rules, round seeds, commitment/reveal protocol, future-round secrecy, and the core 3-file map package format remain unchanged.
- NFR-283 (**Zero new dependencies**): Implemented using existing repository dependencies and platform/browser APIs only; any new dependency (such as archive/ZIP decoding or server-side WebP encoding) requires explicit user approval first.
- NFR-284 (**Determinism & reproducibility**): Given identical source bytes and curation parameters, the browser conversion produces the same deterministic map package as the spec 028 offline CLI.
- NFR-285 (**Measurable performance**):
  - Browser-side conversion for a reference map (`<= 1,000` territories, side `<= 2,048 px`) completes in **`<= 15 s`** on a typical desktop browser without blocking UI input;
  - Server-side validation and persistence of a finished package (`<= 16 MiB`, `<= 1,000` territories) completes in **`<= 2 s` median / `<= 5 s` p95**;
  - Listing "Mis mapas" completes in **`<= 200 ms` p95**.
- NFR-286 (**Account deletion handling**): When a signed-in user deletes their account (spec 048 FR-827), their private maps not referenced by any match are deleted from storage and listings; versions referenced by already-played matches stay retained safely for match integrity while their ownership reference is anonymised/cleared.
- NFR-287 (**Language — Constitution #6**): Code, error kinds, identifiers, schemas, and docs in English; every user-facing UI string (Spanish) lives in the single UI strings module.
- NFR-288 (**Testability & visual verification**): Every FR and NFR has automated Vitest coverage using in-process fakes (no live Wikimedia Commons calls in tests), including tests for quota charging, incomplete-upload cutoff/expiry, pending-edit promotion, unlisted match scoping, `Cache-Control: private, no-store`, duplicate name/colour/sea-with-faction rejection, forbidden-licence vs manual-review badge separation, and dual-template Commons fixtures. Desktop (1280 px) and mobile (390 px) screenshots of "Mis mapas", the import + prepare flow (including error and flag badges), and the pending-edit notice are reviewed before completion.
- NFR-289 (**Predefined map compatibility**): Byte-identical predefined maps and zero performance overhead on predefined-map matches.

## Edge cases
- **Non-vector image selected (JPEG/PNG photo or internet map)**: rejected clearly in Spanish before conversion explaining that only vector polygon sources are supported (pending OD-1).
- **Projected CRS (UTM metres)**: rejected in the browser with `coordinates-not-degrees` and a clear Spanish explanation telling the user to reproject to WGS84 (`EPSG:4326`) first.
- **Sea zone assigned to a faction in prepare step**: blocked with `sea-with-faction`.
- **Duplicate faction/territory name or duplicate colour**: blocked in prepare step and re-rejected on server upload.
- **Incomplete or disconnected upload**: cut immediately, zero quota charged, zero catalog entry created, staging data swept within 1 hour.
- **Browser conversion cancelled by user**: stops locally, zero server request, zero quota charged.
- **Re-import while 2 matches are running**: saved as pending; new matches blocked (`map-edit-pending`); owner sees *"Tu cambio se aplicará cuando terminen 2 partidas"*; when match 1 ends it updates to `1`; when match 2 ends the pending version promotes automatically.
- **Re-import submitted twice while matches are running**: second validated pending version replaces the first; superseded pending files are deleted cleanly.
- **Match-link holder tries to access `/maps/:id/...` standalone or create a new match**: refused with `unauthorized` / `not-found`; assets are reachable only inside that specific unlisted match with `Cache-Control: private, no-store`.
- **Dual-template Wikimedia Commons flag (`PD-old` + `CC BY-SA`)**: server verification rejects the Commons claim with `forbidden-flag-licence` (red error badge; removable via "Quitar banderas no válidas").
- **External URL with valid declared licence**: shows amber "manual review required" badge (distinct from forbidden-licence error); never fetched by the server; not removed by "Quitar banderas no válidas".
- **Commons image hash mismatch**: user declared a Commons URL whose remote image hash differs from the uploaded cell → rejected with `provenance-cell-mismatch` (never silently trusted).
- **SVG or oversized custom flag image**: refused immediately (`<= 2 MiB`, PNG/WebP magic bytes required).
- **Concurrent upload attempts from two tabs**: second concurrent upload refused with `upload-in-progress`.
- **Deleting a map that has running/finished matches**: hidden from "Mis mapas" immediately; unreferenced versions deleted; match-referenced versions retained until no match references them.

## Out of scope
- Post-import in-place map editor (editing an already built map without re-importing) — future v2 (D2).
- Drawing, erasing, splitting, merging, or moving territory borders by hand (D2).
- Server-side execution of the spec 028 importer, import worker queues, or server-side reprojection/simplification (D1).
- Insets and context layers inside the v1 browser import form (FR-957; still available via the spec 028 offline CLI).
- Publishing maps to a public community catalog ("Comunidad"), public search, pre-moderation admin review queue, author rights declarations, the `CC BY` viewer credits panel, admin takedowns, and lifting the production IP allowlist (recommended for **spec 053**).
- Allowing Discord bot `/ff create` to pick private community maps.
- Painted-image / raster-to-map import (route A: flat-colour PNG + legend), pending OD-1.
- Automatic vectorization of arbitrary internet map images (JPG/PNG with labels, shading, anti-aliasing, or embedded legends).
- Changing predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`).
- Rendering flags on the WebGL map canvas or inside Discord select menus.
- Animated flags or raw third-party SVGs.

## Done criteria
- Remaining open decisions (OD-1..OD-6) are resolved and recorded in this spec.
- Every FR (FR-952..FR-985) and NFR (NFR-279..NFR-289) is implemented and covered by passing automated tests.
- Browser-side conversion reproduces the spec 028 offline importer output on the sample fixture within the NFR-285 budget.
- Server validates finished packages independently, cuts/sweeps incomplete uploads, enforces quotas on accepted uploads only, serves private assets with `Cache-Control: private, no-store`, and enforces match-scoped privacy for unlisted matches.
- Pending-edit lifecycle works end-to-end (blocks new matches, keeps running matches untouched, displays pending notice, promotes automatically when zero matches remain running).
- Prepare step enforces faction/name/colour/sea-zone validity rules and supports browser upload, built-in catalogue, stripe tool, Commons hash+licence verification, and separate forbidden-licence vs manual-review badges.
- Desktop (1280 px) and mobile (390 px) screenshots of "Mis mapas", the import + prepare flow, flag badges, and pending-edit notice are reviewed.
- Deployment documentation lists every new environment variable (names, defaults, volume layout).
- `npm run typecheck` and `npm test` pass green; CI is green.

## Open questions
- [NEEDS CLARIFICATION] **OD-1 (Non-vector / random internet map images — Route A)**: Only vector polygon sources (GeoJSON) work today. A random internet map image (JPG/PNG with text, borders, anti-aliasing, shading, or legends) cannot be converted reliably; even spec 028's deferred **route A** needs a clean flat-colour PNG with zero anti-aliasing/labels plus a colour→name legend. Options: (A, **recommended**) vector only in v1, route A in a later spec; (B) add route A in this spec; (C) defer route A and any pixel cleaner until after spec 053.
- [NEEDS CLARIFICATION] **OD-2 (Publishing to others — spec 053)**: Confirm keeping public catalog/publishing ("Comunidad", pre-moderation queue, author rights declaration, `CC BY` credits panel, takedowns) in **spec 053**. (**Recommended**: yes, spec 053.)
- [NEEDS CLARIFICATION] **OD-3 (Source file formats in v1)**: GeoJSON only vs also zipped Shapefiles (`.shp`+`.dbf`+optional `.cpg`/`.prj`)? (**Recommended**: GeoJSON only in v1, avoiding extra ZIP parsing code or a new dependency.)
- [NEEDS CLARIFICATION] **OD-4 (Limits and quotas defaults)**: Confirm the env-tunable defaults in FR-965 (`32 MiB` browser source, `16 MiB` finished package upload, `<= 4,096 px` side, `<= 10,000` territories, `<= 9,999` factions, `10` maps / `100 MiB` per account, `5` accepted uploads / 24 h, `1` concurrent upload / account, `60 s` upload timeout, `1 h` staging expiry, `5 GiB` global cap). (**Recommended**: approve these defaults.)
- [NEEDS CLARIFICATION] **OD-5 (New dependencies)**: Confirm **zero new runtime dependencies** in v1. (**Recommended**: approve.)
- [NEEDS CLARIFICATION] **OD-6 (Ineligible flags in private maps)**: Under spec 051 FR-937, confirm whether technically safe flags with ineligible licences (`CC BY-SA`, `NC`, `ND`, unverified Commons) are **allowed in private maps** with the red error badge + one-click drop button (**recommended**, matching spec 051 FR-937), or rejected even privately.
