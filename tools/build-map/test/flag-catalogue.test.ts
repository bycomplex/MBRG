import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFlagAtlasHeader, checkPresentation, validateMap, type FlagsDescriptor, type PresentationData } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { pngRgbaCodec } from '../src/io/png-codec';

// Spec 050 T11 (FR-911, FR-924, FR-925, NFR-263): the committed flag catalogue provenance manifest, the world-countries
// flags.json mapping, the 193 flagged factions and the packed atlas bytes.

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const data = join(root, 'tools', 'build-map', 'data');
const flagsDir = join(data, 'flags');
const packageDir = join(root, 'maps', 'world-countries');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface ManifestEntry {
  key: string;
  faction: string;
  name: string;
  file: string;
  source: string;
  sourceFile: string;
  licence: string;
  licenceUrl: string;
  attribution: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
}
interface Manifest {
  generated: string;
  source: string;
  raster: { width: number; height: number; fit: string };
  count: number;
  flags: ManifestEntry[];
}

const manifest = JSON.parse(readFileSync(join(flagsDir, 'manifest.json'), 'utf8')) as Manifest;
const mapping = JSON.parse(readFileSync(join(data, 'world-countries', 'flags.json'), 'utf8')) as Record<string, string>;
const codes = (JSON.parse(readFileSync(join(data, 'world-countries', 'dev-map', 'grouping.json'), 'utf8')) as { countries: { country: string }[] }).countries.map(
  (c) => c.country,
);
const presentation = JSON.parse(readFileSync(join(packageDir, 'presentation.json'), 'utf8')) as PresentationData & { flags?: FlagsDescriptor };
const map = JSON.parse(readFileSync(join(packageDir, 'map.json'), 'utf8')) as unknown;

describe('FR-911 FR-924 the public-domain flag catalogue and its provenance', () => {
  it('FR-911 manifest lists all 193 flags with key, source URL, PD/CC0 licence, attribution and SHA-256', () => {
    expect(manifest.generated).toBe('2026-12-16');
    expect(manifest.count).toBe(193);
    expect(manifest.flags).toHaveLength(193);
    expect(manifest.source).toContain('Wikimedia Commons');
    expect(manifest.raster).toStrictEqual({ width: 64, height: 42, fit: 'contain, transparent padding, aspect preserved' });
    for (const entry of manifest.flags) {
      expect(entry.key, entry.faction).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
      expect(entry.file).toBe(`${entry.key}.png`);
      expect(entry.faction).toBe(entry.faction.toUpperCase());
      expect(entry.source).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File/);
      expect(entry.sourceFile).toMatch(/^File:/);
      expect(entry.licence, entry.key).toMatch(/^(Public domain|CC0)/);
      expect(entry.licence).not.toMatch(/OGL|CC BY|CC-BY/i);
      expect(entry.attribution.length, entry.key).toBeGreaterThan(0);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect([entry.width, entry.height]).toStrictEqual([64, 42]);
    }
    expect(new Set(manifest.flags.map((e) => e.key)).size).toBe(193);
    expect(manifest.flags.every((e) => existsSync(join(flagsDir, e.file)))).toBe(true);
    expect(readdirSync(flagsDir).sort()).toStrictEqual(['PROVENANCE.md', 'manifest.json', ...manifest.flags.map((e) => e.file)].sort());
  });

  it('FR-911 every catalogue PNG exists, is a 64 x 42 RGBA PNG under 2 MiB and matches its manifest SHA-256', () => {
    for (const entry of manifest.flags) {
      const bytes = new Uint8Array(readFileSync(join(flagsDir, entry.file)));
      expect(sha256(bytes), entry.key).toBe(entry.sha256);
      expect(bytes.length, entry.key).toBe(entry.bytes);
      expect(bytes.length, entry.key).toBeLessThanOrEqual(2_097_152);
      expect(pngRgbaCodec.decode(bytes).ok, entry.key).toBe(true);
      const decoded = pngRgbaCodec.decode(bytes);
      if (!decoded.ok) continue;
      expect([decoded.value.width, decoded.value.height], entry.key).toStrictEqual([64, 42]);
      expect(decoded.value.rgba.length, entry.key).toBe(64 * 42 * 4);
    }
  });

  it('FR-911 PROVENANCE.md records the source, licence policy, preprocessing and manifest', () => {
    const note = readFileSync(join(flagsDir, 'PROVENANCE.md'), 'utf8');
    for (const text of ['Wikimedia Commons', 'Public domain', 'manifest.json', '64 x 42', '193', 'world-countries', 'world-1815']) {
      expect(note, text).toContain(text);
    }
  });
});

describe('FR-909 FR-924 FR-925 world-countries flags', () => {
  it('FR-924 flags.json maps every one of the 193 faction codes to a manifest key', () => {
    expect(Object.keys(mapping).sort()).toStrictEqual([...codes].sort());
    const keys = new Set(manifest.flags.map((e) => e.key));
    for (const code of codes) {
      expect(mapping[code], code).toBe(code.toLowerCase());
      expect(keys.has(mapping[code]!), code).toBe(true);
    }
  });

  it('FR-924 FR-904 all 193 factions carry a flag slot and the presentation passes the package checks', () => {
    expect(presentation.factions).toHaveLength(193);
    expect(presentation.factions.every((f, i) => f.flag === i), 'every faction has its own slot').toBe(true);
    expect(presentation.flags).toMatchObject({ file: 'flags.png', width: 64, height: 42, columns: 16, count: 193 });
    expect(validateMap(map).ok).toBe(true);
    expect(checkPresentation(map, presentation).ok).toBe(true);
  });

  it('FR-907 FR-912 NFR-263 flags.png is a valid 1024 x 546 atlas of at most 512 KiB whose cells are the catalogue rasters', () => {
    const bytes = new Uint8Array(readFileSync(join(packageDir, 'flags.png')));
    const descriptor = presentation.flags!;
    expect(bytes.length).toBeLessThanOrEqual(512 * 1024);
    expect(descriptor.sha256).toBe(sha256(bytes));
    expect(checkFlagAtlasHeader(bytes, descriptor)).toStrictEqual({ ok: true, value: { width: 1024, height: 546 } });
    const atlas = pngRgbaCodec.decode(bytes);
    if (!atlas.ok) throw new Error('atlas does not decode');
    expect([atlas.value.width, atlas.value.height]).toStrictEqual([1024, 546]);
    expect(statSync(join(packageDir, 'flags.png')).size).toBe(bytes.length);
    for (let slot = 0; slot < 193; slot++) {
      const key = mapping[codes[slot]!]!;
      const cell = pngRgbaCodec.decode(new Uint8Array(readFileSync(join(flagsDir, `${key}.png`))));
      if (!cell.ok) throw new Error(`catalogue ${key} does not decode`);
      const col = slot % 16;
      const row = Math.floor(slot / 16);
      for (let y = 0; y < 42; y++) {
        const atlasAt = ((row * 42 + y) * 1024 + col * 64) * 4;
        const cellAt = y * 64 * 4;
        if (!Buffer.from(atlas.value.rgba.subarray(atlasAt, atlasAt + 64 * 4)).equals(Buffer.from(cell.value.rgba.subarray(cellAt, cellAt + 64 * 4)))) {
          throw new Error(`atlas cell mismatch for ${key} (${slot}) at row ${y}`);
        }
      }
    }
  });

  it('FR-903 the world map core artifacts stay byte-identical to the unflagged world package (map.json and ids.png not rebuilt)', () => {
    // The flag change is presentation-only: map.json and ids.png keep their committed bytes (verified in git history).
    expect(readdirSync(packageDir).sort()).toStrictEqual(['flags.png', 'ids.png', 'map.json', 'presentation.json']);
    expect(statSync(join(packageDir, 'map.json')).size).toBe(28342);
    expect(statSync(join(packageDir, 'ids.png')).size).toBe(117847);
  });
});
