import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCuration, type Curation, type CropRect } from '../src/importer/curation';
import { buildPackage, convertMap, type Converted } from '../src/importer/import';
import { buildPackageAsync } from '../src/importer/async-package';
import { pngCodec } from '../src/io/png-codec';
import { bytesOf, collection, feat, textBytes } from './helpers/geo-fixture';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const sample = join(root, 'tools', 'build-map', 'data', 'importer', 'sample');
const read = (file: string): Uint8Array => new Uint8Array(readFileSync(file));

function rect(x0: number, y0: number, x1: number, y1: number): unknown {
  return { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] };
}

/** Three land units of two countries in a row, a marine region on top, a strip of context land and a seed below. */
function worldCuration(): { curation: Curation; primary: Uint8Array; context: Uint8Array } {
  const features = [
    feat({ code: 'A', name: 'Alfa', adm: 'X' }, rect(0, 0, 2, 2)),
    feat({ code: 'B', name: 'Beta', adm: 'X' }, rect(2, 0, 4, 2)),
    feat({ code: 'C', name: 'Gamma', adm: 'Y' }, rect(4, 0, 6, 2)),
    feat({ code: 'D', name: 'North Gulf' }, rect(0, 2, 6, 3.5)),
    feat({ code: 'E', name: 'Far Gulf' }, rect(0, -3, 2, -2)),
  ];
  const context = collection([feat({ name: 'Strip' }, rect(0, -1.5, 6, -1.2))]);
  const raw = {
    primary: 'primary.geojson',
    context: ['context.geojson'],
    columns: { key: 'code', name: ['name'] },
    params: { side: 96, margin: 0.02, minPieceSize: 4, projection: 'laea', tiling: false },
    factionBy: { property: 'adm' },
    factions: [{ key: 'X', name: 'Xland' }, { key: 'Y', name: 'Yland' }],
    units: { D: { kind: 'sea' }, E: { kind: 'sea' } },
    seas: [{ name: 'South Sea', lon: 3, lat: -0.7 }],
  };
  const parsed = parseCuration(textBytes(JSON.stringify(raw)), 'curation.json');
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return {
    curation: parsed.value,
    primary: bytesOf(collection(features)),
    context: bytesOf(context),
  };
}

function convertFull(w: ReturnType<typeof worldCuration>): Converted {
  const outcome = convertMap({
    curation: w.curation,
    primary: { file: 'primary.geojson', bytes: w.primary },
    context: [{ file: 'context.geojson', bytes: w.context }],
  });
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
  return outcome;
}

function withCrop(curation: Curation, crop: CropRect): Curation {
  return { ...curation, params: { ...curation.params, crop } };
}

describe('spec 052 optional final crop of the frame', () => {
  it('keeps an existing map without crop byte for byte (the synthetic sample)', () => {
    const curation = parseCuration(read(join(sample, 'curation.json')), 'curation.json');
    if (!curation.ok) throw new Error(JSON.stringify(curation.errors));
    const { primary, context } = curation.value;
    const outcome = buildPackage({
      curation: curation.value,
      primary: { file: primary, bytes: read(join(sample, primary)) },
      context: context.map((file) => ({ file, bytes: read(join(sample, file)) })),
      codec: pngCodec,
    });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors.slice(0, 3)));
    expect(Buffer.from(outcome.files.map).equals(readFileSync(join(sample, 'expected', 'map.json')))).toBe(true);
    expect(Buffer.from(outcome.files.presentation).equals(readFileSync(join(sample, 'expected', 'presentation.json')))).toBe(true);
    expect(Buffer.from(outcome.files.image).equals(readFileSync(join(sample, 'expected', 'ids.png')))).toBe(true);
    expect('crop' in curation.value.params).toBe(false);
    expect(outcome.width).toBe(128);
    expect(outcome.height).toBe(128);
  });

  it('crops to a rectangle with the same pixel values and scale, dropping sea entries outside', () => {
    const w = worldCuration();
    const full = convertFull(w);
    const landIds = new Set(full.map.territories.filter((t) => !('kind' in t)).map((t) => t.id));
    let minX = full.width;
    let minY = full.width;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < full.width; y++) {
      for (let x = 0; x < full.width; x++) {
        if (!landIds.has(full.pixels[y * full.width + x]!)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const crop: CropRect = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
    const outcome = convertMap({
      curation: withCrop(w.curation, crop),
      primary: { file: 'primary.geojson', bytes: w.primary },
      context: [{ file: 'context.geojson', bytes: w.context }],
    });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    expect(outcome.width).toBe(crop.width);
    expect(outcome.height).toBe(crop.height);
    expect(outcome.width === full.width && outcome.height === full.width).toBe(false);
    expect(outcome.pixels.length).toBe(crop.width * crop.height);
    for (let y = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++) {
        expect(outcome.pixels[y * crop.width + x]).toBe(full.pixels[(y + crop.y) * full.width + x + crop.x]);
      }
    }
    // Every land entry stays and every remaining entry has pixels and neighbours.
    for (const entry of full.map.territories) {
      if ('kind' in entry) continue;
      expect(outcome.map.territories.some((t) => t.id === entry.id)).toBe(true);
    }
    for (const entry of outcome.map.territories) {
      expect(entry.neighbors.length, `entry ${entry.id} neighbours`).toBeGreaterThan(0);
      expect(outcome.pixels.includes(entry.id), `entry ${entry.id} pixels`).toBe(true);
    }
    // Sea entries whose pixels were all outside the crop disappear from map and presentation.
    const keptIds = new Set(outcome.map.territories.map((t) => t.id));
    const removed = full.map.territories.filter((t) => 'kind' in t && t.kind === 'sea' && !keptIds.has(t.id));
    expect(removed.length).toBeGreaterThan(0);
    for (const entry of removed) {
      expect(outcome.pixels.includes(entry.id)).toBe(false);
      expect(outcome.presentation.territories.some((t) => t.id === entry.id)).toBe(false);
    }
    expect(outcome.presentation.territories.map((t) => t.id).sort((a, b) => a - b)).toStrictEqual(
      outcome.map.territories.map((t) => t.id).sort((a, b) => a - b),
    );
  });

  it('fails invalid-curation when the crop leaves out a selected land territory', () => {
    const w = worldCuration();
    const full = convertFull(w);
    const landIds = new Map(full.map.territories.filter((t) => !('kind' in t)).map((t) => [t.id, full.width] as const));
    for (let y = 0; y < full.width; y++) {
      for (let x = 0; x < full.width; x++) {
        const id = full.pixels[y * full.width + x]!;
        if (landIds.has(id) && x < landIds.get(id)!) landIds.set(id, x);
      }
    }
    // Crop left of the rightmost land territory: that territory loses all of its pixels.
    const rightmostMinX = Math.max(...landIds.values());
    expect(rightmostMinX).toBeGreaterThan(0);
    const crop: CropRect = { x: 0, y: 0, width: rightmostMinX, height: full.width };
    const outcome = convertMap({
      curation: withCrop(w.curation, crop),
      primary: { file: 'primary.geojson', bytes: w.primary },
      context: [{ file: 'context.geojson', bytes: w.context }],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe('pixels');
    expect(outcome.errors).toStrictEqual([{ kind: 'invalid-curation', path: 'params.crop.land' }]);
  });

  it('drops stray sea-only pieces cut off from the chosen land, leaving every remaining territory with neighbours', () => {
    const w = worldCuration();
    const outcome = convertMap({
      curation: withCrop(w.curation, { x: 22, y: 38, width: 60, height: 50 }),
      primary: { file: 'primary.geojson', bytes: w.primary },
      context: [{ file: 'context.geojson', bytes: w.context }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect([outcome.width, outcome.height]).toStrictEqual([60, 50]);
    // Sea zone 5 is the piece that lost every contact inside the crop.
    expect(outcome.map.territories.some((t) => t.id === 5)).toBe(false);
    expect(outcome.pixels.includes(5)).toBe(false);
    expect(outcome.presentation.territories.some((t) => t.id === 5)).toBe(false);
    for (const entry of outcome.map.territories) expect(entry.neighbors.length, `entry ${entry.id} neighbours`).toBeGreaterThan(0);
    // The remaining adjacency graph is one connected component.
    const byId = new Map(outcome.map.territories.map((t) => [t.id, t]));
    const seen = new Set<number>([outcome.map.territories[0]!.id]);
    const queue = [outcome.map.territories[0]!.id];
    while (queue.length > 0) {
      for (const n of byId.get(queue.shift()!)!.neighbors) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    expect(seen.size).toBe(outcome.map.territories.length);
    // The library generator can ask for the strict check first to trim the boundary and keep every pixel.
    const strict = convertMap({
      curation: withCrop(w.curation, { x: 22, y: 38, width: 60, height: 50 }),
      primary: { file: 'primary.geojson', bytes: w.primary },
      context: [{ file: 'context.geojson', bytes: w.context }],
      rejectOrphanSea: true,
    });
    expect(strict.ok).toBe(false);
    if (strict.ok) return;
    expect(strict.errors).toStrictEqual([{ kind: 'invalid-curation', path: 'params.crop.orphan.5' }]);
    expect(strict.preview === undefined ? undefined : [strict.preview.width, strict.preview.height ?? strict.preview.width]).toStrictEqual([60, 50]);
  });

  it('gives the same cropped files on the async path and a non-square ids.png', async () => {
    const w = worldCuration();
    const full = convertFull(w);
    const landIds = new Set(full.map.territories.filter((t) => !('kind' in t)).map((t) => t.id));
    let minX = full.width;
    let minY = full.width;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < full.width; y++) {
      for (let x = 0; x < full.width; x++) {
        if (!landIds.has(full.pixels[y * full.width + x]!)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const crop: CropRect = {
      x: Math.max(0, minX - 3),
      y: Math.max(0, minY - 2),
      width: Math.min(full.width, maxX + 4) - Math.max(0, minX - 3),
      height: Math.min(full.width, maxY + 3) - Math.max(0, minY - 2),
    };
    const curation = withCrop(w.curation, crop);
    const sync = buildPackage({
      curation,
      primary: { file: 'primary.geojson', bytes: w.primary },
      context: [{ file: 'context.geojson', bytes: w.context }],
      codec: pngCodec,
    });
    const asyncOutcome = await buildPackageAsync({
      curation,
      primary: { file: 'primary.geojson', bytes: w.primary },
      context: [{ file: 'context.geojson', bytes: w.context }],
    });
    if (!sync.ok || !asyncOutcome.ok) throw new Error('crop conversion failed');
    expect(Buffer.from(asyncOutcome.files.map).equals(Buffer.from(sync.files.map))).toBe(true);
    expect(Buffer.from(asyncOutcome.files.presentation).equals(Buffer.from(sync.files.presentation))).toBe(true);
    expect([asyncOutcome.width, asyncOutcome.height]).toStrictEqual([crop.width, crop.height]);
    const decoded = pngCodec.decode(sync.files.image);
    if (!decoded.ok) throw new Error('unreadable png');
    expect([decoded.value.width, decoded.value.height]).toStrictEqual([crop.width, crop.height]);
  });

  it('accepts valid crop rectangles in curation params and refuses invalid ones', () => {
    const base = {
      primary: 'p.geojson',
      columns: { key: 'code', name: ['name'] },
      params: { side: 128, margin: 0.02, minPieceSize: 4, projection: 'laea', crop: { x: 10, y: 20, width: 64, height: 48 } },
    };
    const ok = parseCuration(textBytes(JSON.stringify(base)), 'c.json');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.params.crop).toStrictEqual({ x: 10, y: 20, width: 64, height: 48 });
    const pathsOf = (crop: unknown): string[] => {
      const raw = { ...base, params: { ...base.params, crop } };
      const parsed = parseCuration(textBytes(JSON.stringify(raw)), 'c.json');
      return parsed.ok ? [] : parsed.errors.map((e) => (e.kind === 'invalid-curation' ? e.path : e.kind));
    };
    expect(pathsOf({ x: 0, y: 0, width: 128, height: 128 })).toStrictEqual([]);
    expect(pathsOf({ x: -1, y: 0, width: 128, height: 128 })).toContain('params.crop.x');
    expect(pathsOf({ x: 0, y: -1, width: 128, height: 128 })).toContain('params.crop.y');
    expect(pathsOf({ x: 0, y: 0, width: 0, height: 128 })).toContain('params.crop.width');
    expect(pathsOf({ x: 0, y: 0, width: 128, height: 0 })).toContain('params.crop.height');
    expect(pathsOf({ x: 1, y: 0, width: 128, height: 128 })).toContain('params.crop.width');
    expect(pathsOf({ x: 0, y: 1, width: 128, height: 128 })).toContain('params.crop.height');
    expect(pathsOf({ x: 0.5, y: 0, width: 10, height: 10 })).toContain('params.crop.x');
    expect(pathsOf({ x: 0, y: 0, width: 10 })).toContain('params.crop.height');
    expect(pathsOf({ x: 0, y: 0, width: 10, height: 10, extra: 1 })).toContain('params.crop.extra');
    expect(pathsOf('crop')).toContain('params.crop');
  });
});
