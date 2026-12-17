# Plan 050 — Faction Flags
Spec: `specs/archive/050-faction-flags/spec.md` (approved 2026-12-16). Tier: Full SDD (3 milestones).

## Milestones
- **M1 (`packages/shared`, `apps/server`)**: Optional `flags` descriptor + `flag` slot validation, atlas header/digest check, server delivery & versioned caching (FR-901..908, FR-913..915, NFR-260..262, NFR-266).
- **M2 (`apps/web`)**: Pure slot math, single-fetch verified atlas loader, Option 3 HUD (legend, chips, duel callout) & round capture caption with both flags (FR-916..923, FR-926..927, NFR-261..265, NFR-267).
- **M3 (`tools/build-map`, `maps/world-countries`)**: Deterministic 64×42 PNG packer (`pngjs`, zero new deps), builder/importer wiring, public-domain provenance catalogue, `world-countries` (193) + `world-1815` (~1815 states), visual verification (FR-909..912, FR-924..925, NFR-260, NFR-263, NFR-267..269).

## Files and responsibilities
- `packages/shared/src/package-types.ts`: `FlagFileName = 'flags.png' | 'flags.webp'`, `FlagsDescriptor` (`file`, `width`, `height`, `columns`, `count`, `sha256`), `PresentationData.flags?`, `FactionPresentation.flag?`.
- `packages/shared/src/{package-errors,presentation}.ts`: add `invalid-flags`, `invalid-flag`, `flag-without-atlas`; validate descriptor bounds, unknown keys, and faction slots in `checkPresentation` (FR-901..906).
- `packages/shared/src/flag-atlas.ts` (new, pure): `checkFlagAtlasHeader(bytes, descriptor)` — size <= 2 MiB, PNG/WebP magic bytes matching `file`, exact PNG IHDR / WebP VP8/VP8L/VP8X dimensions `columns*width` × `ceil(count/columns)*height` (FR-907).
- `apps/server/src/service/maps.ts`: `FLAG_FILE_NAMES`; `load()` validates atlas existence, header & SHA-256 when `presentation.json` has `flags` (else `map: null`, FR-908); `file()` serves `MapFileName | FlagFileName` via fixed allowlist with atlas SHA-256 (FR-913); `mapDigestBytes` stays 3-file unchanged (FR-903..904).
- `apps/server/src/http/{router,server,respond}.ts`: allow `FLAG_FILE_NAMES` on `/maps/:mapId/:file`; allow optional `?v=<64-hex>` only on flag files; `Cache-Control: public, max-age=31536000, immutable` when `?v` matches SHA-256, `public, max-age=3600` otherwise, `no-store` for core files; always `X-Content-Type-Options: nosniff` (FR-913..914).
- `apps/web/src/core/flags.ts` (new, pure): `hasFlags`, `flagSlotOf`, `flagSlotBox(desc, slot, w, h)`, icon-mode resolver `'flag' | 'aligned-swatch' | 'legacy-swatch'` (FR-918..922, NFR-261).
- `apps/web/src/ui/live-net.ts`: `readFlagAtlas(mapId, desc)` — single `GET /maps/${mapId}/${file}?v=${sha256}`, verifies header + Web Crypto SHA-256, returns `undefined` on any failure (FR-915..917).
- `apps/web/src/ui/{live-panel,live-panel-style,live-main}.ts`: one `Blob` URL per atlas (revoked on destroy); shared Option 3 icon helper (`24×16` inner + `2 px solid` faction-colour border, `aria-hidden="true"`, eliminated grayscale, selected-chip contrast ring, mixed-map aligned swatch, unchanged `12×12` swatch on flagless maps) wired into legend, prediction chips, and duel callout (FR-918..923, FR-926).
- `apps/web/src/ui/{capture-load,capture-main}.ts`: on `frame === 'round' && round >= 1` with `presentation.flags`, fetch/verify atlas once and render `[flag] <absorber> anexa [flag] <annexed>` in `addCaption` (swatch fallback per side); flagless, round 0, and full-map captures skip the fetch (FR-927, NFR-264..265).
- `tools/build-map/src/core/flag-atlas.ts` (new, pure): `fitFlagRgba` (aspect-preserving contain, transparent padding, rejects SVG/>2 MiB) and `packFlagAtlas` -> deterministic PNG + `FlagsDescriptor` (FR-909..912).
- `tools/build-map/src/{core/build,core/presentation,io/write-package,cli/build,importer/import,importer/curation}.ts`: optional flag mapping (`factionKey -> flagKey`), atomic `flags.png` write, emit `flags` + `flag` slots (FR-909, FR-912).
- `tools/build-map/data/flags/` + `PROVENANCE.md` + `manifest.json`: 64×42 PD/CC0 PNGs for `world-countries` (193) and `world-1815` (~1815 states), plus `world-countries/flags.json` and `world-1815` curation mapping (FR-911, FR-924..925).

## Pure functions & algorithm
All pure functions avoid ambient state, clock, DOM, and randomness (flags are static metadata keyed by `FactionId`).

```text
checkPresentation(map, data):
  if hasOwn(data, 'flags'):
    check file in {'flags.png','flags.webp'}, width 16..128, height 12..96,
    columns 1..64, count 1..1024, grid <= 4096x4096, sha256 /^[0-9a-f]{64}$/, no extra keys
  for f in factions:
    if hasOwn(f, 'flag'):
      if !flags -> 'flag-without-atlas'
      else if !int(f.flag) || f.flag < 0 || f.flag >= flags.count -> 'invalid-flag'

packFlagAtlas(uniqueFlags, cellW=64, cellH=42):
  cols = min(16, len); rows = ceil(len / cols)
  rgba = zeroed(cols*cellW * rows*cellH * 4)
  for slot, img in uniqueFlags:
    blit(rgba, (slot%cols)*cellW, floor(slot/cols)*cellH, fitFlagRgba(img, cellW, cellH))
  bytes = codec.encodeRgba(cols*cellW, rows*cellH, rgba)
  return { bytes, descriptor: { file: 'flags.png', width: cellW, height: cellH, columns: cols, count: len, sha256: sha256(bytes) } }

flagSlotBox(desc, slot, w, h):
  col = slot % desc.columns; row = floor(slot / desc.columns); rows = ceil(desc.count / desc.columns)
  return { bgSize: `${desc.columns*w}px ${rows*h}px`, bgPos: `${-col*w}px ${-row*h}px` }
```

## Justified decisions (discarded alternatives)
1. **Single packed atlas vs per-faction files**: 193–301 separate requests would trip `MBRG_LIMIT_ANONYMOUS` (120/min) and stall mobile loads; one atlas = 1 request, 1 decode.
2. **Atlas `sha256` in `presentation.json` vs changing `mapDigestBytes`**: cryptographically pins the atlas without touching `@mbrg/protocol`, enables `?v=<sha256>` immutable caching, and lets flagless/full-map captures skip flag fetches.
3. **PNG via `pngjs` vs WebP encoder dep**: format/server/viewer accept PNG & WebP; generating `flags.png` with existing `pngjs` adds zero dependencies (constitution rule 1) and guarantees byte-identical builds.
4. **Contain fit with transparent padding vs cover crop**: preserves square (Switzerland, Vatican) and pennant (Nepal) flags cleanly; 3:2 flags fill 100% of the cell.

## Test strategy (Vitest)
- **M1**: `packages/shared/test/{presentation-flags,flag-atlas}.test.ts` (bounds, unknown keys, PNG/WebP headers, SVG/size rejection, flagless compat); `apps/server/test/maps-flags.test.ts` (atlas validation, allowlist, `?v=` cache headers, `nosniff`, 3-file digest).
- **M2**: `apps/web/test/{flags,live-panel-flags,capture-flags}.test.ts` (slot math, Option 3 legend/eliminated/chips/duel/mixed/flagless DOM, round capture both flags + fallback + zero requests on flagless/round-0/full-map); mutation checks on key guards.
- **M3**: `tools/build-map/test/flag-atlas.test.ts` (determinism, aspect fit, SVG/size rejection, builder/importer round-trip), provenance manifest verification, `world-map.test.ts` rebuild, `dev`/`spain-provinces` byte-identical; desktop/mobile & capture screenshots under `.claude/review/050-faction-flags/`.
