# Spec 050 — Faction Flags
Status: draft
Tier: Full SDD (extends the map package presentation format and validation, map build/import tooling, server map-asset delivery and caching, and web viewer UI).
Ids: FR-901..FR-925, NFR-260..NFR-269.

User decisions (from mockups, prior to this spec):
- **D1 (Visual style — Option 3)**: Faction flags are displayed as a compact rectangular icon framed by a 2 px border in the faction's map colour, in both the faction legend and the prediction choice chips. Eliminated factions show a desaturated flag. Factions or maps without a flag fall back to the faction colour swatch with no layout gap.
- **D2 (Real flags, preprocessed)**: Use real public-domain flags (e.g. Wikimedia Commons, with licence and attribution recorded), preprocessed offline at build/import time into small raster images (~64×42 px for 2× displays). Never serve raw third-party SVGs to clients.
- **D3 (Optional per-faction data)**: Flags are optional per faction in the map package, designed so a future in-page map importer/editor can assign flags from a built-in catalogue or user uploads without changing the package format (the editor itself is out of scope here).
- **D4 (Initial map coverage)**: Ship flags for `world-countries` and `world-1815` first. `spain-provinces` is deferred to a later content update; `spain-municipios` and `dev` stay without flags.

## Context and goal
Today every faction in the viewer is identified only by its name and a small colour square. On maps with many real-world or historical states (`world-countries` with 193 factions, `world-1815` with 301), players scan long lists of names and prediction chips where colour squares repeat across the 20-colour palette and carry no immediate identity.

Goal: allow any map package to optionally attach preprocessed raster flags to some or all of its factions, validate and serve those flags safely and efficiently without breaking existing maps, and display them in the viewer's faction legend and prediction chips using Option 3 (flag framed by a 2 px faction-colour border). Existing maps without flags continue to work identically.

## Users
- **Spectator / player**: recognises factions at a glance in the legend and prediction chips while still seeing each faction's map colour.
- **Map author / operator**: attaches curated real flags to predefined and imported maps with traceable public-domain licences and deterministic builds.
- **Future editor author (indirect)**: relies on a clean, optional per-faction package format that can later be populated from a built-in catalogue or uploaded images.

## User stories
- US-1. As a player, I want to see each faction's flag framed in its map colour in the legend and prediction chips so that I can identify factions faster without losing the link to the map colour.
- US-2. As a spectator on a map where some or all factions have no flag, I want unflagged factions to fall back cleanly to their colour square so that historical or custom maps still look consistent.
- US-3. As an operator, I want all flag assets to be small, validated, public-domain rasters served efficiently with caching so that large maps load quickly, stay within rate limits, and carry no third-party SVG or licensing risk.
- US-4. As a map author, I want the build and import tools to pack flags deterministically and record provenance so that map packages remain reproducible and auditable.

## Definitions
- **Flag atlas**: a single raster image file (PNG or WebP) inside a map package that packs all distinct faction flag cells of that map into a regular grid of equal-sized cells.
- **Flag slot**: a zero-based integer index (`0 .. count - 1`) identifying one cell in the flag atlas in row-major order (column = `slot mod columns`, row = `floor(slot / columns)`).
- **Flag descriptor**: an optional top-level object in the package's presentation data that declares the flag atlas file name, cell dimensions, grid column count, slot count, and SHA-256 digest of the atlas bytes.
- **Flagged faction**: a faction entry in the presentation data that carries a valid `flag` slot index.
- **Flagless map**: a map package whose presentation data has no flag descriptor and whose directory has no flag atlas.

## Functional requirements

### Map package format and backward compatibility
- FR-901: THE presentation data SHALL accept an optional top-level `flags` descriptor containing `file` (fixed raster filename, `flags.png` or `flags.webp`), `width` (cell width in pixels), `height` (cell height in pixels), `columns` (cells per row), `count` (number of populated slots), and `sha256` (64 lowercase hexadecimal characters).
- FR-902: EACH faction entry in the presentation data SHALL accept an optional `flag` field holding a non-negative integer slot index (`0 <= flag < flags.count`). Multiple factions MAY reference the same slot index.
- FR-903: WHEN a map package has no `flags` descriptor and no faction `flag` fields, THE SYSTEM SHALL accept it as a valid flagless map, compute the exact same map digest as today, and preserve all existing behaviour.
- FR-904: THE core map digest (computed over the three required package files) SHALL remain unchanged in structure; WHEN a `flags` descriptor is present, its `sha256` field SHALL cryptographically bind the flag atlas bytes to the presentation data and therefore to the map digest.

### Validation and safety limits
- FR-905: IF a faction entry carries a `flag` field while the top-level `flags` descriptor is absent, OR `flag` is not an integer in `[0, flags.count - 1]`, THEN presentation validation SHALL reject the presentation data with a closed error kind naming the offending entry.
- FR-906: IF a `flags` descriptor is present, THEN presentation validation SHALL enforce all of the following bounds and reject any violation with a closed error kind:
  - `file` is strictly `'flags.png'` or `'flags.webp'` (no path separators, no other formats, never SVG);
  - `width` is an integer in `16..128` and `height` is an integer in `12..96`;
  - `columns` is an integer in `1..64`;
  - `count` is an integer in `1..1024`;
  - total grid dimensions `columns * width` and `ceil(count / columns) * height` each do not exceed `4096` pixels;
  - `sha256` matches `/^[0-9a-f]{64}$/`;
  - no unknown fields appear in the `flags` descriptor.
- FR-907: WHEN validating a flag atlas file (at build/import time and at server load), THE SYSTEM SHALL verify that:
  - the file size does not exceed `2,097,152` bytes (2 MiB);
  - the file bytes start with valid PNG or WebP magic bytes matching `flags.file` (never SVG or other media types);
  - the decoded image dimensions match `columns * width` by `ceil(count / columns) * height` exactly;
  - the SHA-256 of the file bytes equals `flags.sha256`.
- FR-908: IF a map package's presentation data declares a `flags` descriptor and the corresponding atlas file is missing or fails FR-907 on the server, THEN the server SHALL treat the map package as invalid (refusing new matches on it, just as with a missing or corrupt core file).

### Build, import and provenance
- FR-909: THE map builder and vector map importer SHALL accept an optional flag mapping (faction key -> source flag asset from a curated raster catalogue or map-local directory) and, when at least one faction is mapped, deterministically pack the referenced flags into the package's flag atlas at `64×42` pixels per cell (2× resolution for crisp display) and emit the `flags` descriptor and per-faction `flag` indices in the presentation data.
- FR-910: WHEN preprocessing a source flag into a `64×42` raster cell, THE tooling SHALL reject raw SVG inputs from being copied into the package, reject source files larger than `2,097,152` bytes, and fit the flag without aspect-ratio distortion (preserving non-3:2 shapes such as 1:1 or non-rectangular flags with transparent padding rather than stretching).
- FR-911: EVERY shipped flag asset in the repository's flag catalogue SHALL be recorded in a provenance manifest listing its key, source URL, public-domain or compatible licence, attribution (if any), and SHA-256 digest of the preprocessed raster.
- FR-912: REBUILDING a map package with identical inputs (including flags) SHALL produce byte-identical outputs (`map.json`, `ids.png`, `presentation.json`, and `flags.*`).

### Server delivery and caching
- FR-913: THE server SHALL serve a listed map's flag atlas at `/maps/:id/flags.png` or `/maps/:id/flags.webp` (strict fixed-name allowlist, never arbitrary paths), returning `404` (`unknown-map` / `unknown-path`) when the map is unlisted or has no such file, with the matching `Content-Type` (`image/png` or `image/webp`) and `X-Content-Type-Options: nosniff`.
- FR-914: WHEN a flag atlas request includes a matching version query parameter `?v=<sha256>` equal to the atlas's digest, THE server SHALL respond with `Cache-Control: public, max-age=31536000, immutable`; WITHOUT a matching version parameter, THE server SHALL respond with `Cache-Control: public, max-age=3600` (never serving a mismatched digest as immutable).
- FR-915: LOADING all flags of a map in the viewer SHALL require at most one HTTP request per map package (the single flag atlas), regardless of whether the map has 10 or 301 flagged factions, so that anonymous rate limits are never strained.

### Viewer presentation (Option 3)
- FR-916: WHEN a map package declares a `flags` descriptor, THE viewer SHALL fetch the flag atlas once (with `?v=<sha256>`), verify its SHA-256 against `flags.sha256`, and decode it for reuse across the HUD.
- FR-917: IF the flag atlas fails to load, fails SHA-256 verification, or fails to decode in the viewer, THEN THE viewer SHALL NOT block or abort the match; it SHALL fall back silently to colour swatches for every faction.
- FR-918: WHILE displaying a flagged faction in the faction legend, THE viewer SHALL render its flag cell inside a compact 3:2 rectangular frame with a `2 px` solid border in the faction's assigned map colour (Option 3).
- FR-919: WHILE displaying an eliminated flagged faction in the faction legend, THE viewer SHALL desaturate the flag and its border (grayscale, dimmed consistently with the eliminated row style) while keeping the row legible.
- FR-920: WHILE displaying a flagged faction in the prediction choice chips (desktop and mobile), THE viewer SHALL render the same Option 3 icon (flag with `2 px` faction-colour border) before the faction name, preserving clear visual contrast when the chip is selected.
- FR-921: WHILE displaying a faction that has no `flag` on a map that has flags for other factions (mixed map, e.g. `world-1815`), THE viewer SHALL render a solid colour swatch in the faction's map colour sized to match the icon slot width so that faction names remain vertically aligned with flagged rows and chips.
- FR-922: WHILE displaying a flagless map (`dev`, `spain-provinces`, `spain-municipios`), THE viewer SHALL render the exact existing colour square with no layout change and make zero flag network requests.
- FR-923: THE viewer SHALL expose no new text that bypasses the single UI strings module; flag icons are decorative alongside the faction's visible text name (`aria-hidden="true"`).

### Initial map content
- FR-924: `world-countries` SHALL ship with verified public-domain flags for all 193 sovereign factions in the map.
- FR-925: `world-1815` SHALL ship with verified public-domain historical (circa 1815) flags for its sovereign states and major empires that have documented historical flags; polities without a documented historical flag (such as indigenous nations and regions) SHALL omit `flag` and use the FR-921 fallback.

## Non-functional requirements
- NFR-260: **Zero new runtime or build dependencies** for PNG atlas packing and validation (the existing PNG codec in the build tooling and platform Web Crypto / browser image decoding suffice); any new dependency (e.g. for WebP encoding) requires explicit user approval first.
- NFR-261: **Pure and deterministic core**: all presentation validation and slot-coordinate calculations in `packages/shared` and `apps/web/src/core` are pure, deterministic functions with no I/O, no DOM, no `Math.random()`, and no `Date.now()`.
- NFR-262: **Anti-spoiler unchanged**: flag loading reads only public map package data; future rounds never reach the client.
- NFR-263: **Performance on large maps**: on `world-countries` (193 flags) and `world-1815` (<= 301 flags), the packed flag atlas is `<= 512 KiB` (PNG) and loads in 1 HTTP request; filtering or expanding the faction list or prediction chips triggers zero additional network requests and causes no visible frame drops.
- NFR-264: **Zero overhead on flagless maps**: maps without flags (`dev`, `spain-provinces`, `spain-municipios`) add 0 bytes to `presentation.json`, 0 network requests, and 0 ms to load or capture time.
- NFR-265: **Capture performance**: Discord capture mode (`?capture=1`) does not regress in median capture time on `dev`, `world-countries`, `world-1815`, or `spain-municipios`.
- NFR-266: **Security**: no raw SVG is ever accepted into a map package or served by the server; atlas filenames are checked against a strict fixed allowlist; `X-Content-Type-Options: nosniff` is always sent.
- NFR-267: **Visual verification**: desktop (1280 px) and mobile (390 px) screenshots of the viewer with `world-countries` (all flagged), `world-1815` (mixed flagged/unflagged + eliminated), and `dev` (flagless fallback), plus before/after comparison, are reviewed before completion.
- NFR-268: **Test coverage**: every FR and NFR has automated unit/integration tests using the existing Vitest runner; `npm run typecheck` and `npm test` pass green.
- NFR-269: **Future editor readiness**: the format requires no changes when the future in-page importer/editor adds flag selection from a catalogue or custom image upload (it only needs to pack selected rasters into the atlas and write `flags` + `flag` slots).

## Edge cases
- **Mixed map (`world-1815`)**: some factions have flags and others do not; both appear side-by-side in the legend and prediction chips with aligned text baselines and zero missing-image icons.
- **Shared flag**: two factions (e.g. a metropole and a colonial territory in `world-1815`) point to the same slot index; both render the same flag cell with their own faction-colour 2 px border.
- **Non-3:2 flags**: Switzerland (1:1), Vatican (1:1), Nepal (pennant), and 2:1 flags (UK, Australia) fit inside the 64×42 cell without stretching; transparent areas show the dark HUD background cleanly inside the 2 px faction-colour border.
- **Light or white flags**: flags with white edges (Japan, South Korea, Cyprus, Finland) remain clearly separated from the selected gilt prediction chip and dark legend background because the 2 px faction-colour border frames all four sides.
- **Selected prediction chip**: when a faction's map colour is close to the selected chip's gold background, a subtle outer shadow/ring keeps the 2 px border readable.
- **High-DPI (2×/3×) mobile displays**: 64×42 cells rendered at ~24×16 CSS px stay crisp at 2× DPR.
- **Corrupt or unreachable atlas**: if the atlas request returns 500 or fails SHA-256 verification, the viewer falls back to colour swatches for the session without breaking gameplay.
- **Stale cache after map update**: because the viewer requests `?v=<sha256>` from the verified `presentation.json`, updating a map's flags immediately busts browser and proxy caches.

## Out of scope
- In-page map importer or map editor UI for picking or uploading flags (future spec; this spec only designs the package format so that editor can target it cleanly).
- Flags for `spain-provinces` (deferred to a small follow-up content update) and `spain-municipios` (8,778 municipalities; colour swatches remain).
- Rendering flags directly on the WebGL map canvas (territories keep their solid faction colours and text labels).
- Flag icons inside Discord text messages or Discord select menus (Discord API does not support arbitrary per-option images without custom server emojis).
- Animated flags or user-supplied raw SVGs.

## Done criteria
- All FRs (FR-901..FR-925) and NFRs (NFR-260..NFR-269) implemented and verified by passing tests.
- Provenance manifest complete for every flag shipped in `world-countries` and `world-1815`.
- `world-countries` and `world-1815` rebuilt deterministically and verified; `dev` and `spain-provinces` remain byte-identical.
- Desktop and mobile visual checks reviewed (including before/after comparison).
- `npm run typecheck` and `npm test` pass green.

## Open questions
- [NEEDS CLARIFICATION] **OQ1 — Discord round captures (`?capture=1`)**: Today, round captures show a 68 px bottom caption bar (`[colour swatch] <absorber> anexa <annexed>`). Should round captures stay unchanged (colour swatch only, zero extra network request, byte-identical capture tests), or should the caption bar show the absorber's flag (Option 3) when the map has flags?
  - **Recommendation**: Keep captures unchanged in 050 (colour swatch only). It guarantees zero capture-time regression and preserves byte-identical capture pins; adding the flag to the caption bar is a tiny, isolated follow-up if desired later.
- [NEEDS CLARIFICATION] **OQ2 — Reveal duel callout in the live viewer**: Besides the faction legend and prediction chips, the live viewer shows a reveal duel callout (`[swatch] <victim> → [swatch] <absorber>`). Should the duel callout also use the Option 3 flag icon when available, or keep colour swatches?
  - **Recommendation**: Use the same Option 3 flag icon in the reveal duel callout (reusing the exact same icon component as the legend and chips) so the entire live match HUD is visually consistent.
- [NEEDS CLARIFICATION] **OQ3 — Atlas image format (PNG vs WebP)**: PNG uses the existing PNG library in `tools/build-map` with zero new dependencies, deterministic byte-identical builds, and crisp lossless edges (~150–350 KiB for 193–301 flags at 64×42). WebP would be ~2× smaller (~80–180 KiB) but requires adding a new encoding dependency (or native binary) to `tools/build-map`. Which should we generate in 050?
  - **Recommendation**: Support both `flags.png` and `flags.webp` in the format/validation/server/viewer, and generate `flags.png` in 050 with zero new dependencies (constitution rule 1). If atlas size ever becomes an issue later, switching the encoder to WebP is a one-module change with no format break.
- [NEEDS CLARIFICATION] **OQ4 — `world-1815` flag coverage threshold**: `world-1815` has 301 factions, combining sovereign states/empires (Europe, Asia, Americas, North Africa) with many regional/indigenous polities that had no historical flag. Should we curate flags for all sovereign states and major empires with verifiable public-domain circa-1815 flags (roughly ~80–120 factions) and let the rest use the colour-swatch fallback?
  - **Recommendation**: Yes — only assign flags that are historically accurate for ~1815 and verifiably public domain; never invent or force modern flags onto 1815 polities, and let the rest cleanly use the aligned colour-swatch fallback.
