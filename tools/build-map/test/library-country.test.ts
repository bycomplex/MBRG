import { describe, expect, it } from 'vitest';
import { buildCountry, uniqueFactionNames } from '../src/library/country';
import { decodeRing, gridToClosedLonLat, type LonLat } from '../src/library/encoding';
import type { RawZone } from '../src/library/zones';

function square(key: string, name: string, region: string | undefined, west: number, south: number, east: number, north: number): RawZone {
  return {
    key,
    name,
    ...(region === undefined ? {} : { region }),
    polygons: [
      {
        outer: [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
        holes: [],
      },
    ],
  };
}

function sampleZones(): RawZone[] {
  return [
    square('M1', 'Uno', 'Norte', -4, 0, -2, 2),
    square('M2', 'Dos', 'Norte', -2, 0, 0, 2),
    square('M3', 'Tres', 'Sur', -2, 2, 0, 4),
    square('M4', 'Cuatro', 'Sur', 0, 2, 2, 4),
    square('I1', 'Isla', 'Isla', 7, 0, 8, 1),
  ];
}

function decodedPolygons(file: ReturnType<typeof buildCountry> & { ok: true }, zoneIndex: number): LonLat[][] {
  const entry = file.file.geometry.find(([index]) => index === zoneIndex);
  if (entry === undefined) return [];
  return entry[1].map((rings) => gridToClosedLonLat(decodeRing(rings[0]!)!, file.file.grid));
}

describe('spec 052 library country generation', () => {
  it('builds a deterministic country file with a valid region grouping, an inset for a far zone and a conversion', () => {
    const zones = sampleZones();
    const first = buildCountry({ id: 'ZZ', name: 'Pais Prueba', zones }, { side: 512, margin: 0.05, minPieceSize: 20 });
    const second = buildCountry({ id: 'ZZ', name: 'Pais Prueba', zones }, { side: 512, margin: 0.05, minPieceSize: 20 });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    expect(first.report).toMatchObject({ id: 'ZZ', name: 'Pais Prueba', zones: 5, playable: 5, regions: 3, insets: 1, excluded: [], attempts: 1 });
    expect(first.file.v).toBe(1);
    expect(first.file.params).toMatchObject({ side: 512, margin: 0.05, minPieceSize: 20, projection: 'laea', tiling: false });
    expect(first.file.insets).toHaveLength(1);
    expect(first.file.insets[0]!.at.every(Number.isInteger)).toBe(true);
    expect(first.file.zones.every((zone) => typeof zone.r === 'string')).toBe(true);
    expect(JSON.parse(new TextDecoder().decode(first.bytes))).toStrictEqual(first.file);
  });

  it('drops small pieces far from a zone main piece (Easter Island case) and leaves the rest intact', () => {
    const zones = sampleZones();
    zones[0]!.polygons.push({
      outer: [
        [20, 0],
        [20.01, 0],
        [20.01, 0.01],
        [20, 0.01],
        [20, 0],
      ],
      holes: [],
    });
    const out = buildCountry({ id: 'ZY', name: 'Pais Lejano', zones }, { side: 512, margin: 0.05, minPieceSize: 20 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const polys = decodedPolygons(out, 0);
    expect(polys).toHaveLength(1);
    expect(Math.max(...polys[0]!.map((p) => p[0]))).toBeLessThan(5);
    expect(out.report.excluded).toStrictEqual([]);
  });

  it('leaves a zone that cannot convert in exclude with its name in the file and reports it', () => {
    const zones = sampleZones();
    zones.push(square('I0', 'Pequena', 'Isla', 8.2, 0, 8.20001, 0.00001));
    const out = buildCountry({ id: 'ZX', name: 'Pais Minusculo', zones }, { side: 512, margin: 0.05, minPieceSize: 20 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.report.excluded).toStrictEqual([{ key: 'I0', name: 'Pequena' }]);
    expect(out.file.exclude).toStrictEqual(['I0']);
    expect(out.file.zones.find((z) => z.k === 'I0')?.n).toBe('Pequena');
    expect(out.report.playable).toBe(5);
    expect(out.report.regions).toBe(3);
  });

  it('omits region from the stored file unless every playable zone has a region and 2..zones-1 groups exist', () => {
    const zones = sampleZones().map((zone, index) => (index === 3 ? { ...zone, region: undefined } : zone));
    const out = buildCountry({ id: 'ZW', name: 'Pais Sin Regiones', zones }, { side: 512, margin: 0.05, minPieceSize: 20 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.report.regions).toBe(0);
    expect(out.file.zones.every((zone) => zone.r === undefined)).toBe(true);
  });

  it('makes duplicate faction names unique within the name limit', () => {
    expect(uniqueFactionNames(['Moscu', 'Moscu', 'Moscu'])).toStrictEqual(['Moscu', 'Moscu (2)', 'Moscu (3)']);
    const long = 'A'.repeat(80);
    const names = uniqueFactionNames([long, long]);
    expect(names[0]).toBe(long);
    expect([...names[1]!].length).toBeLessThanOrEqual(80);
    expect(names[1]).not.toBe(names[0]);
    expect(names[1]!.endsWith(' (2)')).toBe(true);
  });

  it('refuses fewer than two zones', () => {
    const out = buildCountry({ id: 'ZV', name: 'Vacio', zones: [square('A', 'A', 'R', 0, 0, 1, 1)] }, { side: 256 });
    expect(out.ok).toBe(false);
    expect(out.report.error).toBe('too-few-zones');
  });
});
