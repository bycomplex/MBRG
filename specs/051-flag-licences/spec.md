# Spec 051 — Flag Licences and Credits for Public Community Maps
Status: draft
Tier: Full SDD (touches shared provenance validation, server publication gates, persistence, admin moderation/takedown, and optionally the presentation format and viewer credits UI).
Ids: FR-928..FR-950, NFR-270..NFR-278.

## Context and goal
Spec 050 introduced preprocessed raster faction flags (`64×42` cells packed into a single atlas per map) for predefined maps whose flags are curated and audited in the repository (`world-countries`, `world-1815`). When community-imported maps can be uploaded and published to a public catalog, user-supplied flags introduce legal and operational risks that predefined maps do not face:

1. **ShareAlike contagion**: all flags of a map are packed into one raster atlas and composited into round captures. A single ShareAlike or copyleft flag (`CC BY-SA`, `GFDL`, `GPL`, etc.) could legally bind the packed atlas or derivative captures.
2. **The Wikimedia Commons dual-template trap**: historical flag vectors on Wikimedia Commons frequently carry a `PD-old` template for the historic design alongside a `CC BY-SA` licence on the modern vector drawing. The Commons API summary licence field can report `"Public domain"` even when the file's categories or templates include `CC BY-SA`.
3. **Unverifiable provenance and takedowns**: without a per-flag provenance manifest, an author rights declaration, and a match-safe takedown mechanism, the operator cannot audit public maps or remove an infringing flag without breaking active matches.

**Goal**: define the provenance manifest, hardened licence verification, public-map eligibility rules, optional attribution path, author rights declaration, and match-safe takedown workflow for faction flags in community-imported maps made public.

### Dependencies and scope boundaries
- **Depends on (implemented)**:
  - Spec 028 (vector map importer): offline import pipeline and structured error reporting.
  - Spec 048 (accounts): Discord sign-in (`discord:<id>`), server-side sessions, and the operator-configured admin list.
  - Spec 050 (faction flags): optional `flags` descriptor in presentation data, `64×42` raster atlas, `<= 2 MiB` size cap, no-SVG rule, SHA-256 verification, colour-swatch fallback when a faction has no flag or the atlas fails to load (FR-917, FR-921, D8), and atlas HTTP caching (FR-914).
- **Depends on (not yet implemented — prerequisites for end-to-end community publishing)**:
  - **Uploaded community maps ("Mis mapas")**: server-side map upload, private per-account ownership, dynamic map catalog, and immutable map versions.
  - **Community catalog & publishing ("Comunidad")**: publish/unpublish lifecycle, pre-moderation admin queue, and public catalog listing.
  - *Staging note*: the provenance manifest schema, hardened licence check, and offline importer validation can be implemented and tested independently; the server publish gate, declaration storage, and admin takedown action plug into the community-map upload and catalog specs when those ship.
- **Left for the in-page map importer spec**:
  - Browser UI for browsing a built-in flag catalogue, looking up Wikimedia Commons files, or uploading custom images;
  - Client-side resizing, rasterization, and atlas packing;
  - Interactive provenance forms and one-click "drop non-compliant flags" controls.
  - Spec 051 defines the **rules, schema, gates, and closed error kinds** that every importer (offline or in-browser) and the server must enforce, not the importer UI.

## Users
- **Map author (signed-in user)**: attaches flags to a community map, sees which flags are eligible for public listing, chooses to keep a map private or drop ineligible flags to colour swatches, and confirms a rights declaration when submitting for publication.
- **Admin (moderator)**: reviews each flag's provenance summary during pre-moderation and executes flag takedowns when a copyright or licence issue is reported.
- **Spectator / player**: plays on public community maps safely; if CC BY flags are enabled (OQ2), can open a clear credits panel without cluttering the map.
- **Rights holder / reporter**: has a clear channel to report an infringing or misattributed flag for removal.
- **Operator**: enforces automated licence gates, retains a private audit trail of declarations and takedowns, and protects user privacy.

## User stories
- US-1. As a map author, I want clear feedback on which of my map's flags are eligible for public listing so that I can fix them, drop ineligible flags to colour swatches, or keep the map private.
- US-2. As a map author, I want to use flags from the built-in verified catalogue, verified public-domain/CC0 Wikimedia Commons files, or my own original drawings without worrying about ShareAlike traps.
- US-3. As an admin, I want to see a complete per-flag provenance summary before approving a community map for publication so that I can verify rights claims quickly.
- US-4. As an admin, I want to revoke a community map's flags immediately after a copyright report without halting or corrupting running or finished matches.
- US-5. As a spectator on a map containing CC BY flags (if enabled by OQ2), I want a visible credits panel listing author, source, and licence for each attributed flag.
- US-6. As a rights holder, I want a straightforward way to report an infringing or misattributed flag so that it is removed promptly.

## Definitions
- **Flag provenance manifest**: a structured JSON document describing the origin, licence, source, author/attribution, and preprocessed cell digest of every populated slot (`0 .. flags.count - 1`) in a map's flag atlas.
- **Eligible public licence**: a licence permitted on public community maps — unconditionally `PD` (Public Domain) and `CC0` (including author `own-work` dedicated to CC0), plus plain `CC-BY` (`CC-BY-4.0`, `CC-BY-3.0`, `CC-BY-2.0`; no ShareAlike, no NonCommercial, no NoDerivatives) *only* if OQ2 enables the optional CC BY path.
- **Forbidden licence**: any licence carrying ShareAlike, copyleft, NonCommercial, NoDerivatives, fair use, or all-rights-reserved terms — including `CC BY-SA`, `CC BY-NC`, `CC BY-ND`, `CC-SA`, `GFDL`, `GPL`, `OGL`, `Free Art`, `copyrighted`, and `non-free`.
- **Hardened Commons licence check**: a verification rule over Wikimedia Commons file metadata that inspects both the summary licence field AND the full list of categories and templates on the file page, rejecting the file if any category or template matches a forbidden licence marker — even when the summary licence reads `"Public domain"` or `"CC0"`.
- **Author rights declaration**: an explicit, versioned confirmation recorded server-side for a signed-in account when submitting a flagged map for public listing, attesting to the provenance manifest and (for `own-work` flags) confirming original creation and CC0 dedication.
- **Flag takedown**: an admin action that immediately revokes public delivery of a community map's flag atlas (and optionally unpublishes the map) without altering `map.json` or `ids.png` or halting matches.
- **Private map / Public map**: a community map visible and playable only by its owner ("Mis mapas") versus a community map submitted to and approved for the public catalog ("Comunidad").

## Functional requirements

### Flag provenance manifest
- FR-928: WHEN a community map package declares a `flags` descriptor (spec 050 FR-901) and is submitted for public listing (or validated by an importer for public distribution), THE SYSTEM SHALL require a **flag provenance manifest** containing exactly one entry for every populated slot `0 .. flags.count - 1`, with no missing, duplicate, or out-of-range slot indices.
- FR-929: EACH slot entry in the flag provenance manifest SHALL contain only the following fields (unknown fields rejected with `invalid-provenance`):
  - `slot`: integer in `0 .. flags.count - 1`;
  - `origin`: closed enum (`catalogue` | `wikimedia-commons` | `own-work`; plus `external-url` only if OQ4 allows it);
  - `licence`: closed enum of recognised eligible licence identifiers (`PD` | `CC0`; plus `CC-BY-4.0` | `CC-BY-3.0` | `CC-BY-2.0` only if OQ2 enables CC BY);
  - `licenceUrl`: canonical `https://` URL of the licence deed (required for `CC0` and any `CC-BY-*`; optional or empty string for `PD`);
  - `sourceUrl`: canonical `https://` URL of the source file page for external and catalogue origins (strictly `https://commons.wikimedia.org/...` for `wikimedia-commons`); omitted or fixed literal `'own-work'` for `own-work`;
  - `author`: plain-text author or rights-holder credit (`1..200` code units, no control characters; mandatory for `own-work` and any `CC-BY-*`, optional for `PD` and `CC0`);
  - `cellSha256`: 64 lowercase hexadecimal characters equal to the SHA-256 digest of that slot's preprocessed `64×42` cell bytes, binding the provenance entry to the atlas cell.
- FR-930: THE flag provenance manifest SHALL declare `atlasSha256` (64 lowercase hexadecimal characters); IF `atlasSha256` does not equal `flags.sha256` in the map's presentation data, OR any slot's `cellSha256` does not match the corresponding cell decoded from the atlas, THEN validation SHALL reject the manifest with `provenance-atlas-mismatch` or `provenance-cell-mismatch` naming the offending slot.
- FR-931: WHEN a slot entry has `origin: 'catalogue'`, THE SYSTEM SHALL verify that its `cellSha256` and `licence` match a flag in the platform's built-in verified catalogues; IF no built-in catalogue entry matches, THEN validation SHALL reject the slot with `unknown-catalogue-flag`.

### Hardened licence verification
- FR-932: THE SYSTEM SHALL unconditionally reject any flag whose licence identifier, metadata summary, categories, or templates indicate a forbidden licence (`CC BY-SA`, `CC BY-NC`, `CC BY-ND`, `CC-SA`, `GFDL`, `GPL`, `OGL`, `Free Art`, `copyrighted`, `fair use`, `non-free`, `share-alike`, or `attribution` when `CC BY` is disabled by OQ2) with closed error kind `forbidden-flag-licence` naming the slot and matched marker.
- FR-933: WHEN verifying a `wikimedia-commons` source, THE SYSTEM SHALL apply the **hardened Commons licence check**: it SHALL inspect both the summary licence metadata AND every category and template on the file page; IF the summary licence is not an eligible public licence, OR any category or template matches a forbidden licence marker (including `CC BY-SA` on a file that also carries a `PD-old` or `Public domain` template), THEN THE SYSTEM SHALL reject the flag with `forbidden-flag-licence` (or `unverified-flag-licence` if required metadata is absent).
- FR-934: WHEN the map importer builds a flagged map for public distribution, THE importer SHALL enforce FR-928..FR-933 and fail with closed error kinds naming every offending slot if any slot lacks valid provenance or carries a forbidden licence.
- FR-935: THE server SHALL NOT trust client-supplied verification results: at publication submission, THE server SHALL independently verify the provenance manifest schema (FR-928..FR-929), atlas and cell SHA-256 bindings (FR-930), built-in catalogue matches (FR-931), forbidden-licence rules (FR-932), and (subject to OQ4) Wikimedia Commons metadata via FR-933.

### Public vs private visibility and colour-swatch fallback
- FR-936: A flagged community map SHALL be eligible for submission to the public community catalog ONLY IF every populated flag slot passes FR-928..FR-935; IF one or more slots fail, THEN publication submission SHALL be refused with a closed error listing every failing slot and the faction(s) referencing it.
- FR-937: WHEN a map contains one or more flags ineligible for public listing, THE SYSTEM SHALL support two valid outcomes without blocking private play:
  1. **Stay private**: the map remains in the owner's private collection ("Mis mapas"), never listed publicly and never playable by other users, while still enforcing spec 050's technical safety rules (no SVG, `<= 2 MiB`, exact raster grid, SHA-256); OR
  2. **Drop ineligible flags**: the author removes the ineligible flag(s) before publishing, omitting `flag` on the affected factions (repacking the atlas with only the remaining eligible slots, or omitting the `flags` descriptor and atlas entirely if none remain) so those factions fall back cleanly to their colour swatch (spec 050 FR-921 / D8).
- FR-938: A flagless community map (no `flags` descriptor and no faction `flag` fields) SHALL require no flag provenance manifest and no flag rights declaration.

### Optional CC BY path and viewer credits panel (conditional on OQ2)
- FR-939 *(active only if OQ2 enables CC BY)*: IF a public map contains one or more `CC-BY-*` flag slots, THEN every such slot SHALL carry a non-empty `author`, a valid `https://` `sourceUrl`, and a valid `https://` `licenceUrl`; missing any required field SHALL refuse publication with `incomplete-flag-attribution`.
- FR-940 *(active only if OQ2 enables CC BY)*: WHILE displaying a public map that contains at least one `CC-BY-*` flag, THE viewer SHALL render a clearly accessible credits trigger that opens a **credits panel** listing, for every `CC-BY-*` flag: the faction name(s) using it, the `author`, the licence name linked to `licenceUrl`, the source link (`sourceUrl`, opened safely with `rel="noopener noreferrer"`), and a short change notice stating that the flag was resized to a `64×42` raster icon. Every UI label SHALL live in the single UI strings module (Spanish).
- FR-941 *(active only if OQ2 enables CC BY)*: WHILE displaying a flagless map or a map whose flags are exclusively `PD`, `CC0`, or `own-work`, THE viewer SHALL NOT show a mandatory attribution notice in the gameplay HUD.

### Author rights declaration and moderation visibility
- FR-942: WHEN a signed-in user submits a flagged community map for public listing, THE SYSTEM SHALL require an explicit, affirmative **author rights declaration** confirming that:
  - the provenance manifest is accurate for every flag slot;
  - for every `own-work` flag, the author is the original creator (incorporating no third-party copyrighted artwork) and dedicates the flag cell to `CC0` for public distribution on the platform;
  - the author acknowledges that any flag may be revoked immediately upon a copyright or licence claim.
  IF the declaration is missing or unconfirmed, THEN submission SHALL be refused with `missing-rights-declaration`.
- FR-943: THE server SHALL persist each accepted rights declaration bound to the submitting account id (`discord:<id>`), map id/version, `flags.sha256`, declaration text version, and UTC timestamp; this record SHALL remain private to the server and admin tools and SHALL NEVER appear in public match reads, public map packages, or plain-text server logs.
- FR-944: WHEN an admin inspects a pending community map in the moderation queue, THE SYSTEM SHALL present the map's flag provenance summary (slot count, breakdown by `origin` and `licence`, every external `sourceUrl`, a preview of every `own-work` flag cell, and the rights declaration version and timestamp) so the admin can approve or reject publication with full context.

### Takedown and copyright reporting path
- FR-945: THE SYSTEM SHALL provide a **takedown reporting path** (channel decided in OQ5) allowing a user or rights holder to report a public map's flag(s) for copyright infringement, invalid licence, or missing attribution, identifying the map id, affected faction(s) or slot(s), and reason.
- FR-946: AN admin SHALL be able to execute a **flag takedown** on any public community map with a closed reason (`copyright-claim` | `invalid-licence` | `misattributed` | `policy-violation`) and an optional internal note, choosing either:
  - **Revoke flags**: immediately stop serving that map version's flag atlas; OR
  - **Unpublish map**: remove the map from the public catalog and stop serving its flag atlas.
- FR-947: WHEN a map version's flags are revoked by a takedown, THE server SHALL immediately stop serving `/maps/:id/flags.png` and `/maps/:id/flags.webp` for that version, responding with `410 Gone`, `Cache-Control: no-store`, and a closed error (`flags-removed`), and SHALL delete or quarantine the revoked atlas bytes from public storage.
- FR-948: REVOKING a map version's flags via takedown SHALL NOT alter `map.json` or `ids.png` and SHALL NOT halt or corrupt any running or finished match on that map: viewers SHALL fall back silently to colour swatches when the flag atlas returns `410 Gone` (spec 050 FR-917).
- FR-949: EVERY takedown action SHALL be appended to a server-side audit log recording map id, revoked `flags.sha256`, action (`revoke-flags` | `unpublish-map`), closed reason, and UTC timestamp, without writing Discord user ids to plain-text server logs.

### Backward compatibility
- FR-950: ALL existing predefined maps (`dev`, `spain-provinces`, `spain-municipios`, `world-countries`, `world-1815`) SHALL continue to validate, load, and play unchanged, with byte-identical `map.json`, `ids.png`, `presentation.json`, and map digests.

## Non-functional requirements
- NFR-270 (**Pure validation core**): Provenance manifest parsing, schema checks, licence-enum validation, and forbidden-marker matching over Commons categories/templates SHALL be pure, deterministic functions with no I/O, no DOM, no `Math.random()`, and no `Date.now()`.
- NFR-271 (**Zero new dependencies**): No new runtime or build dependencies without explicit user approval.
- NFR-272 (**Security & SSRF/XSS hygiene**): `sourceUrl` and `licenceUrl` accept `https://` URLs only (never `javascript:`, `data:`, `http:`, or relative paths); `author` text is plain text escaped everywhere in the viewer and admin UI; any server-side Commons verification (OQ4) uses a strict host allowlist (`commons.wikimedia.org` only), bounded timeout, bounded response size, and per-account rate limit.
- NFR-273 (**Privacy & secrets — Constitution #5**): Discord user ids, session tokens, and reporter contact details are never written to plain-text server logs or exposed in public responses; rights declarations and takedown audit records live only in private server storage and admin views.
- NFR-274 (**Anti-spoiler and determinism unchanged**): Simulation rules, `MatchState`, round seeds, and the anti-spoiler boundary are untouched.
- NFR-275 (**Zero overhead on flagless and predefined maps**): Flagless maps and predefined maps add zero extra HTTP requests and zero gameplay HUD overhead; checking flag revocation on atlas delivery is a constant-time indexed or in-memory check.
- NFR-276 (**Cache behaviour on takedown**): Server-side takedown stops all fresh fetches immediately (`410 Gone`, `Cache-Control: no-store`); browser/proxy cache persistence for already-loaded community atlases is bounded by OQ3.
- NFR-277 (**Language**): Code, error kinds, manifest keys, and audit fields in English; all user-facing UI strings (Spanish) live in the single UI strings module.
- NFR-278 (**Testability**): Every FR and NFR has automated Vitest coverage using in-process fakes (no live Wikimedia Commons network calls in the test suite), including explicit regression tests for the `PD-old` + `CC BY-SA` dual-template trap.

## Edge cases
- **Dual-template Wikimedia Commons file (`PD-old` + `CC BY-SA`)**: API summary says `"Public domain"`, while a category or template contains `CC BY-SA` -> rejected with `forbidden-flag-licence`.
- **Shared flag slot**: Two factions reference the same slot index -> one provenance entry covers that slot; dropping that slot strips `flag` from every faction referencing it.
- **Dropping all flags**: An author drops all ineligible flags and zero flags remain -> the map becomes a valid flagless map (no `flags` descriptor, no atlas, no provenance manifest required).
- **Origin/URL mismatch**: `origin: 'wikimedia-commons'` with a non-Commons URL, or `origin: 'own-work'` with an external URL -> rejected with `invalid-provenance`.
- **Atlas tampered after manifest creation**: Atlas bytes differ from `atlasSha256`, or one cell differs from `cellSha256` -> rejected with `provenance-atlas-mismatch` / `provenance-cell-mismatch`.
- **Takedown during a live match**: Admin revokes flags mid-match -> server returns `410 Gone` (`Cache-Control: no-store`); viewers that fetch the atlas fall back to colour swatches (spec 050 FR-917), and the match continues without halting.
- **Re-publishing after takedown**: An author who wants flags back after a takedown uploads a new map version with the offending flag dropped or replaced; the new version gets a new `flags.sha256` and goes through full validation and pre-moderation again.
- **Account deletion after publishing**: Deleting a Discord account (spec 048 FR-827) does not erase the legal takedown audit trail or break matches already played on published maps; exact ownership handling on deletion follows the community-map upload/catalog specs.

## Out of scope
- In-page map importer UI (flag picker, Commons search box, image upload/cropper, client-side atlas packer, interactive drop-flag controls) — belongs to the in-page map importer spec.
- Community map upload, private storage ("Mis mapas"), dynamic map catalog, and public moderation queue ("Comunidad") — prerequisites defined by the community-maps roadmap (`specs/archive/048-community-maps/scope.md`).
- Automated reverse-image search or perceptual copyright fingerprinting for `own-work` uploads.
- Formal DMCA counter-notice workflow (handled out-of-band by the operator).
- Licensing rules for map geometry / GeoJSON sources (already noted in spec 028 FR-613).
- Changes to the predefined `world-countries` or `world-1815` flag atlases.

## Done criteria
- Every FR (FR-928..FR-950, with FR-939..FR-941 active only if OQ2 approves CC BY) and NFR (NFR-270..NFR-278) is implemented and covered by passing automated tests.
- Hardened licence verification is tested against synthetic Commons fixtures covering `PD`, `CC0`, the `PD-old` + `CC BY-SA` dual-template trap, `GFDL`, `GPL`, `OGL`, `CC BY-NC`, `CC BY-ND`, and (if enabled) plain `CC BY`.
- Provenance validation, author rights declaration persistence, moderation provenance summary, and match-safe takedown (`410 Gone` + swatch fallback) pass end-to-end tests.
- If OQ2 enables CC BY: desktop and mobile screenshots of the viewer credits panel are reviewed.
- `npm run typecheck` and `npm test` pass green; CI is green.

## Open questions
- [NEEDS CLARIFICATION] **OQ1 (Map/presentation format decision — where provenance lives)**:
  - **Option A (Recommended)**: Keep `map.json`, `ids.png`, and `presentation.json` (and thus spec 050's strict `flags` descriptor and core map digest) **unchanged**. Store the per-flag provenance manifest and rights declaration as server-side community-map metadata bound to `flags.sha256` (the offline importer writes a sibling provenance file alongside the package; if OQ2 enables CC BY, the server serves a compact read-only credits payload from a dedicated map-credits endpoint).
  - **Option B**: Extend `presentation.json`'s `flags` descriptor (or add a hashed provenance file to the map package format) so provenance/credits travel inside the package itself (changes spec 050's presentation format and map digest).
- [NEEDS CLARIFICATION] **OQ2 (CC BY in v1 vs PD/CC0/own-work only)**:
  - **Option A (Recommended)**: Allow **only `PD`, `CC0`, and `own-work` (CC0)** on public maps in v1 (no CC BY, no viewer credits panel needed yet), while keeping the provenance schema ready to enable CC BY later if authors need it.
  - **Option B**: Enable **plain `CC BY` (4.0/3.0/2.0 — never SA, NC, or ND)** in spec 051 alongside the mandatory viewer credits panel (FR-939..FR-941).
- [NEEDS CLARIFICATION] **OQ3 (Cache lifetime for community-map flag atlases)**:
  - **Option A (Recommended)**: Serve **community-map** flag atlases with `Cache-Control: public, max-age=86400` (24 hours) instead of spec 050 FR-914's 1-year `immutable` (predefined maps stay 1-year `immutable`), so a takedown clears from browser and proxy caches within 24 hours.
  - **Option B**: Keep 1-year `immutable` caching for community maps too (takedown stops fresh loads immediately with `410 Gone`, while already-cached browsers expire naturally).
- [NEEDS CLARIFICATION] **OQ4 (Allowed external origins & server-side Commons re-check)**:
  - **Option A (Recommended)**: For public maps, allow only `catalogue` (built-in verified flags), `wikimedia-commons` (independently re-verified by the server against the Wikimedia Commons API using the hardened check, with strict host allowlist and rate limit), and `own-work` (author declaration + admin visual review). Disallow arbitrary `external-url` hosts for public maps.
  - **Option B**: Also allow arbitrary `external-url` hosts for public maps, relying on author declaration and manual admin review during pre-moderation.
- [NEEDS CLARIFICATION] **OQ5 (Takedown reporting channel)**:
  - **Option A (Recommended)**: In-app report action for signed-in users (feeding the admin queue) **plus** a published operator contact address in the site's legal/about note for external rights holders without a Discord account (avoids exposing an unauthenticated write endpoint to spam).
  - **Option B**: Also expose a public unauthenticated web takedown form (rate-limited) for external rights holders.
