import { describe, expect, it } from 'vitest';
import { cleanName, clusterZones, dropFarPieces, extractZones, type RawZone } from '../src/library/zones';

const ring = (west: number, south: number, east: number, north: number): [number, number][] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

const feature = (props: Record<string, unknown>, west = 0, south = 0, east = 1, north = 1) => ({
  type: 'Feature',
  properties: props,
  geometry: { type: 'Polygon', coordinates: [ring(west, south, east, north)] },
});

describe('spec 052 library zone extraction and helpers', () => {
  it('groups by adm0_a3, keeps named zones of countries with at least four zones and valid ISO codes', () => {
    const letters = [
      feature({ adm1_code: 'A-1', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Uno', name: 'One', type_en: 'Province' }),
      feature({ adm1_code: 'A-2', adm0_a3: 'AAA', iso_a2: 'AA', name: 'Dos es' }),
      feature({ adm1_code: 'A-3', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Tres' }),
      feature({ adm1_code: 'A-4', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Cuatro', region: 'R' }),
      feature({ adm1_code: 'A-5', adm0_a3: 'AAA', iso_a2: 'AA', name_es: '   ' }),
      feature({ adm1_code: 'B-1', adm0_a3: 'BBB', iso_a2: 'BB', name_es: 'Solo' }),
      feature({ adm1_code: 'W-1', adm0_a3: 'ESB', iso_a2: '-1', name_es: 'Base' }),
      feature({ adm1_code: 'W-2', adm0_a3: 'SOL', iso_a2: '-1', name_es: 'Otra' }),
      feature({ adm1_code: 'W-3', adm0_a3: 'CYN', iso_a2: '-1', name_es: 'Mas' }),
      feature({ adm1_code: 'W-4', adm0_a3: 'IOA', iso_a2: '-1', name_es: 'Cuarta' }),
    ];
    const zones = extractZones({ type: 'FeatureCollection', features: letters }, 4);
    expect([...zones.keys()]).toStrictEqual(['AA']);
    const aa = zones.get('AA')!;
    expect(aa.map((z) => [z.key, z.name, z.region])).toStrictEqual([
      ['A-1', 'Uno', undefined],
      ['A-2', 'Dos es', undefined],
      ['A-3', 'Tres', undefined],
      ['A-4', 'Cuatro', 'R'],
    ]);
    expect(aa[0]!.sourceName).toBe('One');
    expect(aa[0]!.typeEn).toBe('Province');
    expect(aa[1]!.sourceName).toBe('Dos es');
  });

  it('makes duplicate zone keys unique and cleans names to valid short NFC text', () => {
    const features = [
      feature({ adm1_code: 'K', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Uno' }),
      feature({ adm1_code: 'K', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Dos' }),
      feature({ adm1_code: 'K-2', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Tres' }),
      feature({ adm1_code: 'K-2-2', adm0_a3: 'AAA', iso_a2: 'AA', name_es: 'Cuatro' }),
    ];
    const zones = extractZones({ type: 'FeatureCollection', features }, 4).get('AA')!;
    expect(zones.map((z) => z.key)).toStrictEqual(['K', 'K-2', 'K-2-2', 'K-2-2-2']);
    expect(cleanName('  Nombre\u0000largo   con   espacios ', 'x')).toBe('Nombre largo con espacios');
    expect([...cleanName('x'.repeat(100), 'x')].length).toBe(80);
    expect(cleanName('', 'fallback')).toBe('fallback');
  });

  it('clusters distant zones separately and drops small far pieces of one zone', () => {
    const zone = (key: string, polygons: { outer: [number, number][] }[]): { polygons: RawZone['polygons'] } => ({ polygons: polygons.map((p) => ({ outer: p.outer, holes: [] })) });
    const main = zone('main', [{ outer: ring(0, 0, 2, 2) }, { outer: ring(2, 0, 4, 2) }]);
    const far = zone('far', [{ outer: ring(10, 0, 11, 1) }]);
    const clusters = clusterZones([main, far], 2);
    expect(clusters.map((c) => c.indices)).toStrictEqual([[0], [1]]);

    const dropped = dropFarPieces([
      { outer: ring(0, 0, 2, 2), holes: [] },
      { outer: ring(10, 0, 10.1, 0.1), holes: [] },
      { outer: ring(2, 0, 2.2, 0.2), holes: [] },
    ]);
    expect(dropped.dropped).toBe(1);
    expect(dropped.polygons).toHaveLength(2);
    expect(dropped.pieces).toHaveLength(1);
    expect(dropped.pieces[0]!.index).toBe(1);
    expect(dropped.pieces[0]!.bbox).toStrictEqual({ west: 10, south: 0, east: 10.1, north: 0.1 });
    expect(dropped.pieces[0]!.gap).toBeGreaterThan(5);
    expect(dropped.pieces[0]!.area).toBeCloseTo(0.01, 12);
  });
});
