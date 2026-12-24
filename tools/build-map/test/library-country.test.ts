import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isValidName } from '@mbrg/shared';
import { buildCountry, resolveZoneNames, uniqueFactionNames } from '../src/library/country';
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

  it('stores a tight optional crop even for a map without insets, keeping the same pixels inside it', () => {
    const zones = [
      square('A', 'Uno', 'R', 0, 0, 2, 2),
      square('B', 'Dos', 'R', 2, 0, 4, 2),
      square('C', 'Tres', 'R', 0, 2, 2, 4),
      square('D', 'Cuatro', 'R', 2, 2, 4, 4),
    ];
    const out = buildCountry({ id: 'ZC', name: 'Pais Recorte', zones }, { side: 256, margin: 0.05, minPieceSize: 8 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.file.insets).toHaveLength(0);
    const crop = out.file.params.crop;
    expect(crop).toBeDefined();
    if (crop === undefined) return;
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.width).toBeGreaterThan(0);
    expect(crop.height).toBeGreaterThan(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(out.file.params.side);
    expect(crop.y + crop.height).toBeLessThanOrEqual(out.file.params.side);
    expect(crop.width).toBeLessThanOrEqual(out.file.params.side);
    expect(crop.height).toBeLessThanOrEqual(out.file.params.side);
    expect(crop.width * crop.height).toBeLessThanOrEqual(out.file.params.side * out.file.params.side);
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
    expect(out.report.droppedPieces).toHaveLength(1);
    expect(out.report.droppedPieces[0]).toMatchObject({ key: 'M1', name: 'Uno' });
    expect(out.report.droppedPieces[0]!.pieces).toHaveLength(1);
    expect(out.report.droppedPieces[0]!.pieces[0]!.index).toBe(1);
    expect(out.report.droppedPieces[0]!.pieces[0]!.bbox).toMatchObject({ west: 20, south: 0 });
  });

  it('disambiguates repeated zone names using source name or readable type, and fails on leftovers', () => {
    const resolved = resolveZoneNames([
      { key: 'A', name: 'Valmiera', sourceName: 'Rujienas', typeEn: 'Municipality', polygons: [] },
      { key: 'B', name: 'Valmiera', sourceName: 'Apes', typeEn: 'Municipality', polygons: [] },
      { key: 'C', name: 'Buenos Aires', sourceName: 'Buenos Aires', typeEn: 'Federal District', polygons: [] },
      { key: 'D', name: 'Buenos Aires', sourceName: 'Ciudad de Buenos Aires', typeEn: 'Federal District', polygons: [] },
      { key: 'E', name: 'Minsk', sourceName: 'Minsk', typeEn: 'Municipality', polygons: [] },
      { key: 'F', name: 'Minsk', sourceName: 'City of Minsk', typeEn: 'Region', polygons: [] },
      { key: 'G', name: 'Chitipa', sourceName: 'Chitipa', typeEn: 'District', polygons: [] },
      { key: 'H', name: 'Chitipa', sourceName: 'Chitipa', typeEn: 'District', polygons: [] },
    ]);
    expect(resolved).toStrictEqual({
      ok: true,
      names: ['Rujienas', 'Apes', 'Buenos Aires', 'Buenos Aires (ciudad)', 'Minsk (municipio)', 'Minsk (región)', 'Chitipa (distrito)', 'Chitipa (distrito 2)'],
    });
    const leftover = resolveZoneNames([
      { key: 'A', name: 'Valmiera', sourceName: 'Valmiera', typeEn: 'City', polygons: [] },
      { key: 'B', name: 'X', sourceName: 'Valmiera', typeEn: '', polygons: [] },
      { key: 'C', name: 'X', sourceName: 'Y', typeEn: '', polygons: [] },
    ]);
    expect(leftover).toStrictEqual({ ok: false, duplicate: 'Valmiera' });
    const zones = [
      square('A', 'Valmiera', 'R', 0, 0, 2, 2),
      { ...square('B', 'X', 'R', 2, 0, 4, 2), sourceName: 'Valmiera' },
      { ...square('C', 'X', 'R', 0, 2, 2, 4), sourceName: 'Y' },
      square('D', 'Otra', 'R', 2, 2, 4, 4),
    ];
    const failed = buildCountry({ id: 'ZD', name: 'Pais Nombres', zones }, { side: 512, margin: 0.05, minPieceSize: 20 });
    expect(failed.ok).toBe(false);
    expect(failed.report.error).toBe('duplicate-zone-name:Valmiera');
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

  it('widens the canvas instead of shrinking an inset below the readable scale, keeping its real direction', () => {
    const zones = [
      square('A', 'Uno', 'R', 0, 0, 2, 2),
      square('B', 'Dos', 'R', 2, 0, 4, 2),
      square('C', 'Tres', 'R', 0, 2, 2, 4),
      square('D', 'Cuatro', 'R', 2, 2, 4, 4),
      square('I', 'Isla', 'I', 8, 0, 8.3, 0.3),
    ];
    const out = buildCountry({ id: 'ZM', name: 'Pais Margen', zones }, { side: 512, margin: 0.02, minPieceSize: 8 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.report.excluded).toStrictEqual([]);
    expect(out.report.insets).toBe(1);
    expect(out.file.params.margin).toBeGreaterThan(0.02);
    expect(out.file.params.side % 2).toBe(0);
    expect(out.file.params.side).toBeGreaterThan(512);
    // The main map keeps its pixel scale (so its provinces stay readable), while the canvas gains the room.
    expect((1 + 2 * out.file.params.margin) / out.file.params.side).toBeCloseTo((1 + 2 * 0.02) / 512, 12);
    expect(out.file.insets[0]!.scale).toBeGreaterThan(0);
    expect(out.file.insets[0]!.scale).toBeLessThanOrEqual(1);
    // the island is east (and far), so the inset sits on the right half
    expect(out.file.insets[0]!.at[0]).toBeGreaterThan(out.file.params.side / 2);
    expect(JSON.parse(new TextDecoder().decode(out.bytes))).toStrictEqual(out.file);
    // an inset that already fits at the main scale carries no scale member (byte-identical to before)
    const fitting = buildCountry(
      {
        id: 'ZN',
        name: 'Pais Encaje',
        zones: [
          square('A', 'Uno', 'R', 0, 0, 2, 2),
          square('B', 'Dos', 'R', 2, 0, 4, 2),
          square('C', 'Tres', 'R', 4, 0, 6, 2),
          square('D', 'Cuatro', 'R', 6, 0, 8, 2),
          square('I', 'Isla', 'I', 2, 12, 2.3, 12.3),
        ],
      },
      { side: 512, margin: 0.02, minPieceSize: 4 },
    );
    expect(fitting.ok).toBe(true);
    if (!fitting.ok) return;
    expect('scale' in fitting.file.insets[0]!).toBe(false);
    expect(fitting.file.params.margin).toBe(0.02);
  });

  it('places an inset in the real direction of the outlying zone (southwest here) and closest within it', () => {
    const zones = [
      square('A', 'Uno', 'N', 0, 2, 2, 4),
      square('B', 'Dos', 'S', 2, 2, 4, 4),
      square('C', 'Tres', 'N', 2, 0, 4, 2),
      square('D', 'Cuatro', 'S', 4, 2, 6, 4),
      square('I', 'Isla', 'N', -8, -5, -7, -4),
    ];
    const out = buildCountry({ id: 'ZD', name: 'Pais Direccion', zones }, { side: 256, margin: 0.05, minPieceSize: 8 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const inset = out.file.insets[0]!;
    expect(inset.at[0]).toBeLessThan(128);
    expect(inset.at[1]).toBeGreaterThan(100);
    expect(out.report.excluded).toStrictEqual([]);
    expect(out.report.insets).toBe(1);
  });

  it('translates region names with the reviewable table and fails when a used region is missing', () => {
    const ok = buildCountry(
      { id: 'ZR', name: 'Pais Regiones', zones: sampleZones() },
      { side: 512, margin: 0.05, minPieceSize: 20, regions: { Norte: 'Norte', Sur: 'Sur', Isla: 'Islas Canarias' } },
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.report.regions).toBe(3);
    expect(ok.file.zones.find((z) => z.k === 'I1')?.r).toBe('Islas Canarias');
    const missing = buildCountry(
      { id: 'ZR', name: 'Pais Regiones', zones: sampleZones() },
      { side: 512, margin: 0.05, minPieceSize: 20, regions: { Norte: 'Norte', Sur: 'Sur' } },
    );
    expect(missing.ok).toBe(false);
    expect(missing.report.error).toBe('region-not-in-table:Isla');
  });

  it('keeps the reviewable region table of the 34 countries with Spanish names', () => {
    const table = JSON.parse(readFileSync(new URL('../data/library/regions.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>;
    expect(Object.keys(table)).toHaveLength(34);
    expect(table.ES!['Canary Is.']).toBe('Canarias');
    expect(table.ES!['Valenciana']).toBe('Comunidad Valenciana');
    expect(table.IT!.Sicily).toBe('Sicilia');
    expect(table.IT!.Apulia).toBe('Apulia');
    expect(table.US!.West).toBe('Oeste');
    expect(table.FR!['Guyane française']).toBe('Guayana Francesa');
    for (const [iso, names] of Object.entries(table)) {
      for (const [raw, spanish] of Object.entries(names)) {
        expect(raw.length, iso).toBeGreaterThan(0);
        expect(isValidName(spanish), `${iso}: ${raw}`).toBe(true);
      }
    }
  });
});
