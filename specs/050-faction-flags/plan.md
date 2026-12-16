# Plan 050 — Faction Flags
Spec: `specs/050-faction-flags/spec.md` (approved 2026-12-16). Tier: Full SDD (3 milestones).

## Milestones
- **M1 (`packages/shared`, `apps/server`)**: Optional `flags` descriptor + per-faction `flag` slot validation, atlas header/digest check, server map loading & cached `/maps/:mapId/flags.{png,webp}` delivery (FR-901..FR-908, FR-913..FR-915, NFR-260..NFR-262, NFR-266).
- **M2 (`apps/web`)**: Pure sprite-slot math, single-fetch verified atlas loader, Option 3 rendering in faction legend (with desaturated eliminated state), prediction chips, reveal duel callout, and round capture caption bar for both factions (FR-916..FR-923, FR-926..FR-927, NFR-261..NFR-265, NFR-267).
- **M3 (`tools/build-map`, `maps/world-countries`)**: Deterministic 64×42 PNG atlas packer (reusing `pngjs`, zero new deps), builder + importer integration, public-domain provenance catalogue, `world-countries` (193) + `world-1815` (~1815 states) curation and rebuild, visual verification (FR-909..FR-912, FR-924..FR-925, NFR-260, NFR-263, NFR-267..NFR-269).

## Files and responsibilities
- `packages/shared/src/package-types.ts`: add `FlagFileName = 'flags.png' | 'flags.webp'`, `FlagsDescriptor` (`file`, `width`, `height`, `columns`, `count`, `sha256`), optional `flags?: FlagsDescriptor` on `PresentationData`, optional `flag?: number` on `FactionPresentation`.
- `packages/shared/src/package-errors.ts`, `presentation.ts`: add closed error kinds `invalid-flags`, `invalid-flag`, `flag-without-atlas` to `PresentationError` and `PRESENTATION_KIND_ORDER`; validate descriptor bounds, unknown fields, and per-faction slot indices in `checkPresentation` (FR-901..FR-906).
- `packages/shared/src/flag-atlas.ts` (new, pure): `checkFlagAtlasHeader(bytes, descriptor)` — checks byte length `<= 2 MiB`, PNG/WebP magic bytes matching `descriptor.file`, and exact PNG IHDR / WebP VP8/VP8L/VP8X pixel dimensions `columns * width` × `ceil(count / columns) * height` (FR-907).
- `apps/server/src/service/maps.ts`: add `FLAG_FILE_NAMES = ['flags.png', 'flags.webp']`; when `presentation.json` has `flags`, `load()` verifies atlas existence, `checkFlagAtlasHeader`, and SHA-256 == `flags.sha256` (invalid atlas makes `map: null`, FR-908); `file()` accepts `MapFileName | FlagFileName` via fixed allowlist, returning `{ name, size, sha256, open }` for flag files (FR-913). `mapDigestBytes` stays 3-file unchanged (FR-903..FR-904).
- `apps/server/src/http/{router,server,respond}.ts`: allow `FLAG_FILE_NAMES` in `:file` segment; allow optional `?v=<64-hex>` query only on flag files; `sendFile` accepts optional `cacheControl` (`public, max-age=31536000, immutable` when `?v` matches atlas SHA-256, `public, max-age=3600` otherwise, `no-store` for core files; FR-913..FR-914).
- `apps/web/src/core/flags.ts` (new, pure): `flagSlotBox(descriptor, slot)` computing CSS `backgroundPosition` & `backgroundSize` percentages/px for Option 3 frames; `hasFlags(presentation)`; `flagSlotOf(presentation, factionId)` (FR-918..FR-922, NFR-261).
- `apps/web/src/ui/live-net.ts`: `readFlagAtlas(mapId, descriptor)` — single `GET /maps/${mapId}/${file}?v=${sha256}`, checks `checkFlagAtlasHeader` + Web Crypto SHA-256, returns `Uint8Array | undefined` (never throws/blocks match, FR-915..FR-917).
- `apps/web/src/ui/{live-panel,live-panel-style,live-main}.ts`: create one `Blob` object URL per loaded atlas (revoked on destroy); helper `buildFactionIcon(factionId, rgb, atlas, eliminated)` renders Option 3 `<span>` (`24×16` inner + `2 px solid rgb(...)` border, `aria-hidden="true"`) or aligned swatch fallback on mixed maps, or existing `12×12` swatch on flagless maps; wired into legend, prediction chips, and reveal duel callout (FR-918..FR-923, FR-926).
- `apps/web/src/ui/{capture-load,capture-main}.ts`: only when `request.frame === 'round' && request.round >= 1` and `presentation.flags` exists, fetch + verify atlas once and render Option 3 icons for both absorber and annexed in `addCaption` (`[flag] <absorber> anexa [flag] <annexed>`); flagless maps, round 0, and full-map captures skip the fetch completely (FR-927, NFR-264..NFR-265).
- `tools/build-map/src/core/flag-atlas.ts` (new, pure): `fitFlagRgba(src, srcW, srcH, dstW=64, dstH=42)` (bilinear/area aspect-preserving contain fit with transparent padding, rejects non-raster/SVG and >2 MiB inputs), `packFlagAtlas(cells, codec, sha256)` producing deterministic PNG bytes + `FlagsDescriptor` (FR-909..FR-912).
- `tools/build-map/src/{core/build,core/presentation,io/write-package,cli/build,importer/import,importer/curation}.ts`: accept optional flag map (`factionKey -> flagKey`), write `flags.png` atomically alongside the 3 core files when present, emit `flags` + per-faction `flag` slots (FR-909, FR-912).
- `tools/build-map/data/flags/` + `PROVENANCE.md` + `manifest.json`: preprocessed 64×42 public-domain PNGs for `world-countries` (193) and `world-1815` (~1815 sovereign states/empires), plus `world-countries/flags.json` and `world-1815` curation mapping (FR-911, FR-924..FR-925).

## Pure functions & algorithm
No pure function reads ambient state, clock, or randomness; seed/round are never needed for flag lookup (flags are static presentation metadata keyed by `FactionId`).

```text
validatePresentation(map, data):
  if hasOwn(data, 'flags'):
    validate descriptor shape, file in {'flags.png','flags.webp'},
    width in 16..128, height in 12..96, columns in 1..64, count in 1..1024,
    columns*width <= 4096, ceil(count/columns)*height <= 4096,
    sha256 matches /^[0-9a-f]{64}$/, no unknown keys
  for each faction entry:
    if hasOwn(entry, 'flag'):
      if !descriptor -> emit 'flag-without-atlas'
      else if !int(flag) || flag < 0 || flag >= descriptor.count -> emit 'invalid-flag'

packFlagAtlas(orderedUniqueFlags, cellW=64, cellH=42):
  cols = min(16, orderedUniqueFlags.length)
  rows = ceil(orderedUniqueFlags.length / cols)
  canvas = new Uint8Array(cols * cellW * rows * cellH * 4) // zeroed RGBA
  for slot, img in orderedUniqueFlags:
    fitted = fitFlagRgba(img, cellW, cellH) // aspect-preserving contain
    blit(canvas, (slot % cols) * cellW, floor(slot / cols) * cellH, fitted)
  bytes = codec.encodeRgba(cols * cellW, rows * cellH, canvas)
  return { bytes, descriptor: { file: 'flags.png', width: cellW, height: cellH, columns: cols, count: orderedUniqueFlags.length, sha256: sha256(bytes) } }

flagSlotBox(desc, slot, renderW, renderH):
  col = slot % desc.columns; row = floor(slot / desc.columns)
  rows = ceil(desc.count / desc.columns)
  bgSize = `${desc.columns * renderW}px ${rows * renderH}px`
  bgPos  = `${-col * renderW}px ${-row * renderH}px`
```

## Justified decisions (and discarded alternatives)
1. **Single packed flag atlas vs per-faction files**: Per-faction files would trigger 193–301 HTTP requests and immediately trip `MBRG_LIMIT_ANONYMOUS` (120/min). One atlas = 1 request, 1 decode, zero waterfall.
2. **Atlas `sha256` inside `presentation.json` vs changing `mapDigestBytes`**: Embedding `sha256` in `presentation.json` binds the atlas cryptographically to `mapDigest` without touching `@mbrg/protocol`, enables `?v=<sha256>` immutable caching, and lets flagless/full-map captures skip downloading flags entirely.
3. **PNG via existing `pngjs` vs WebP encoder dependency**: Format/server/viewer accept both PNG and WebP, while `tools/build-map` emits `flags.png` using `pngjs` (already installed), honoring constitution rule 1 (zero new dependencies) and deterministic rebuilds.
4. **Aspect-preserving `contain` with transparent padding vs `cover` cropping**: Preserves square (Switzerland, Vatican) and pennant (Nepal) flags without slicing emblems; 3:2 flags fill 100% of the 64×42 cell.

## Test strategy (Vitest)
- **M1**: Unit tests in `packages/shared/test/presentation-flags.test.ts` and `flag-atlas.test.ts` (bounds, unknown fields, missing atlas, magic bytes, PNG/WebP header dimensions, 2 MiB cap, backward compatibility); server tests in `apps/server/test/maps-flags.test.ts` (valid/invalid/missing atlas, allowlist rejection, `?v=` immutable vs non-immutable `Cache-Control`, `nosniff`, 3-file digest stability).
- **M2**: Unit tests in `apps/web/test/flags.test.ts` (slot math, fallback rules), `live-panel-flags.test.ts` (Option 3 DOM in legend, eliminated grayscale, prediction chips, duel callout, mixed-map alignment, flagless unchanged), `capture-flags.test.ts` (round capture both flags, mixed fallback, flagless/round-0/full-map zero requests); mutation checks on key guards.
- **M3**: Unit tests in `tools/build-map/test/flag-atlas.test.ts` (packing determinism, aspect preservation, SVG/size rejection, builder + importer round-trip), provenance manifest verification test, `world-map.test.ts` byte-identical rebuild, `dev` & `spain-provinces` untouched; desktop/mobile & capture screenshots reviewed under `.claude/review/050-faction-flags/`.
