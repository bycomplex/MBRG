# Tasks 050 — M1: Format, Validation & Server Delivery
Spec: `spec.md`. Plan: `plan.md`. Index: `tasks.md`.

- [x] **T1. Extend `PresentationData` types and `checkPresentation` for optional flags (`packages/shared`).** FR-901, FR-902, FR-903, FR-905, FR-906, NFR-261
  - Add `FlagFileName`, `FlagsDescriptor`, optional `flags` on `PresentationData`, and optional `flag` on `FactionPresentation`.
  - Add closed error kinds `invalid-flags`, `invalid-flag`, `flag-without-atlas` to `PresentationError` and `PRESENTATION_KIND_ORDER`.
  - Validate descriptor bounds (`file`, `width` 16..128, `height` 12..96, `columns` 1..64, `count` 1..1024, grid <= 4096×4096, 64-hex `sha256`, no unknown fields) and per-faction `flag` slots (own-property rule everywhere).
  - Done when: `packages/shared/test/presentation-flags.test.ts` covers valid flagged, shared slots, flagless backward compatibility, and every invalid bound/error kind; existing shared tests pass unchanged.

- [x] **T2. Add pure flag atlas binary header validator (`packages/shared`).** FR-907, NFR-261, NFR-266
  - Add `packages/shared/src/flag-atlas.ts` exporting `checkFlagAtlasHeader(bytes, descriptor)` (pure, no I/O).
  - Verify `bytes.length <= 2,097,152`, magic bytes matching `flags.png` (PNG signature + IHDR width/height) or `flags.webp` (RIFF/WEBP + VP8/VP8L/VP8X width/height), rejecting SVG/HTML/other, and exact pixel dimensions `columns * width` × `ceil(count / columns) * height`.
  - Done when: `packages/shared/test/flag-atlas.test.ts` passes for valid PNG & WebP headers, wrong magic bytes (including SVG), oversized buffer, truncated buffer, and mismatched dimensions.

- [x] **T3. Validate flag atlas in server map catalog without altering 3-file `mapDigest` (`apps/server`).** FR-903, FR-904, FR-908, NFR-262
  - Update `apps/server/src/service/maps.ts`: when `presentation.json` declares `flags`, `load()` reads the declared atlas file, verifies `checkFlagAtlasHeader` and `sha256Bytes(bytes) === flags.sha256`, returning `{ map: null, digest: '' }` if missing or invalid.
  - Keep `mapDigestBytes` strictly 3-file (`map.json`, `ids.png`, `presentation.json`); flagless maps remain untouched.
  - Extend `MapCatalog.file` to serve `flags.png` / `flags.webp` via strict fixed allowlist and return the file's SHA-256 digest for cache header decisions.
  - Done when: server catalog tests verify valid flagged map loads with 3-file digest, missing/corrupt/hash-mismatched atlas refuses the map, and flagless maps keep identical digests.

- [x] **T4. Serve `/maps/:mapId/flags.{png,webp}` with versioned caching headers (`apps/server`).** FR-913, FR-914, FR-915, NFR-266
  - Update `apps/server/src/http/{router,server,respond}.ts` to allow `flags.png` and `flags.webp` on `/maps/:mapId/:file`, accept optional `?v=<64-hex>` query on flag files only, and send `Cache-Control: public, max-age=31536000, immutable` when `?v` matches the atlas SHA-256 (else `public, max-age=3600`), plus `X-Content-Type-Options: nosniff` and exact `Content-Type`.
  - Keep `noQuery` and `Cache-Control: no-store` unchanged for core map files and all other routes; reject path traversal and unknown filenames.
  - Done when: `apps/server/test/maps-flags.test.ts` passes all status, header, caching, and rejection cases; `npm run typecheck` and `npm test` pass green for M1.
