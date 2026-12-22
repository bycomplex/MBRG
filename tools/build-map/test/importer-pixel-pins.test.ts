import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCuration } from '../src/importer/curation';
import { buildPackage } from '../src/importer/import';
import { generateScaleFixture, type ScaleOptions } from '../src/importer/scale-fixture';
import { pngCodec } from '../src/io/png-codec';

// Spec 052 NFR-285: the output pixels of the import, pinned BEFORE `assignWater` was optimised (T3.2), so a faster sea
// pass cannot change a single pixel. SHA-256 of the pixel values as little-endian 32-bit integers.
const sample = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'importer', 'sample');
const read = (file: string): Uint8Array => new Uint8Array(readFileSync(join(sample, file)));

function hashOf(curationBytes: Uint8Array, source: (file: string) => Uint8Array): string {
  const curation = parseCuration(curationBytes, 'curation.json');
  if (!curation.ok) throw new Error(JSON.stringify(curation.errors));
  const { primary, context } = curation.value;
  const outcome = buildPackage({
    curation: curation.value,
    primary: { file: primary, bytes: source(primary) },
    context: context.map((file) => ({ file, bytes: source(file) })),
    codec: pngCodec,
  });
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors.slice(0, 3)));
  return createHash('sha256').update(new Uint8Array(outcome.pixels.buffer, outcome.pixels.byteOffset, outcome.pixels.byteLength)).digest('hex');
}

function scaleHash(options: ScaleOptions): string {
  const fixture = generateScaleFixture(options);
  const curation = { ...fixture.curation, factionBy: { property: 'prov', nameProperty: 'prov' }, ...(options.islandUnits === 0 ? { insets: [] } : {}) };
  return hashOf(new TextEncoder().encode(JSON.stringify(curation)), (file) => (file === 'context.geojson' ? fixture.context : fixture.primary));
}

const BASE = { units: 1000, side: 2048, minPieceSize: 8, insetAt: [10, 1785] as [number, number] };

describe('NFR-285 the pixels of the import', () => {
  it('sample', () => {
    expect(hashOf(read('curation.json'), read)).toBe('85a7d24bace51a0f52fff51dfce36cf9790371c706f706510196156b2b8f9012');
  }, 120_000);

  it('the NFR-285 reference: 1,000 units, 2,048 px, tiling off', () => {
    expect(scaleHash({ ...BASE, islandUnits: 12, columns: 40, factions: 52, seas: 59, verticesPerSide: 154 })).toBe('8da356917b9e5fe80a22f5e5b2b978de1e04ada0c7265ff93794052bfb3776d0');
  }, 120_000);

  it('the same without an inset', () => {
    expect(scaleHash({ ...BASE, islandUnits: 0, columns: 40, factions: 52, seas: 10, verticesPerSide: 30 })).toBe('d85a3ef943f63919d746dbc062cef611bd6469e106350f37eb3ce8b0bface91a');
  }, 120_000);

  it('the suite fixture of 1,000 units', () => {
    expect(scaleHash({ ...BASE, islandUnits: 12, columns: 50, factions: 12, seas: 10, verticesPerSide: 30 })).toBe('f1babd654fb04cc41dbe108a909af330bc95cecdb5a73daa0ae344764e829e60');
  }, 120_000);

  it('a tiled map', () => {
    expect(scaleHash({ units: 300, islandUnits: 4, columns: 24, factions: 8, seas: 4, verticesPerSide: 4, side: 512, minPieceSize: 4, insetAt: [8, 440], tiling: true })).toBe('af01c0159c2e4f43b603a185769c3bf9bce03b7df664fcdade42315d56eee326');
  }, 120_000);
});
