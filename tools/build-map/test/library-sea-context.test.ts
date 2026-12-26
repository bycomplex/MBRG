import { describe, expect, it } from 'vitest';
import { buildLibraryContext, readContextPolygons, rotateLibraryContext } from '../src/library/context';
import { appendHoleFills, extractHoleFills } from '../src/library/fills';
import { renderRegionThumb, THUMB_BORDER, THUMB_GREY, THUMB_SEA } from '../src/library/thumb';
import type { RawZone } from '../src/library/zones';
import { encodePalettePng } from '../src/io/palette-png';

const ring = (west: number, south: number, east: number, north: number): [number, number][] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

describe('spec 052 library sea/context helpers', () => {
  it('builds a deterministic shared context with valid Features and rotates it with a stored map', () => {
    const provinces = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { adm0_a3: 'AAA' }, geometry: { type: 'Polygon', coordinates: [ring(170, 10, 178, 14)] } }],
    };
    // other-land features lack the `type` member in the source data; the context builder fixes them.
    const other = { type: 'FeatureCollection', features: [{ properties: { adm0_a3: 'BBB' }, geometry: { type: 'Polygon', coordinates: [ring(-178, 10, -174, 14)] } }] };
    const first = buildLibraryContext(provinces, other);
    const second = buildLibraryContext(provinces, other);
    expect(first.bytes).toEqual(second.bytes);
    expect(first.features).toBe(2);
    const parsed = JSON.parse(new TextDecoder().decode(first.bytes)) as { features: { type: string; geometry: { type: string } }[] };
    expect(parsed.features.every((f) => f.type === 'Feature')).toBe(true);
    const polygons = readContextPolygons(first.bytes);
    expect(polygons).toHaveLength(2);
    const rotated = rotateLibraryContext({ bytes: first.bytes, polygons }, 180);
    expect(rotated.polygons[0]![0]!.outer.coords[0]![0]).toBeCloseTo(-10, 5);
    expect(rotated.polygons[1]![0]!.outer.coords[0]![0]).toBeCloseTo(2, 5);
    expect(rotated.bytes).not.toEqual(first.bytes);
    expect(readContextPolygons(rotated.bytes)).toHaveLength(2);
  });

  it('fills Baikonur and other invalid-ISO holes into the nearest zone of their surrounding country', () => {
    const source = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { adm0_a3: 'KAB', iso_a2: '-1', name: 'Baikonur' }, geometry: { type: 'Polygon', coordinates: [ring(63, 45, 64, 46)] } },
        { type: 'Feature', properties: { adm0_a3: 'USG', iso_a2: '-1', name: 'Guantanamo' }, geometry: { type: 'Polygon', coordinates: [ring(-75.2, 19.9, -75.1, 20)] } },
        { type: 'Feature', properties: { adm0_a3: 'ZZZ', iso_a2: '-1', name: 'Other' }, geometry: { type: 'Polygon', coordinates: [ring(0, 0, 1, 1)] } },
      ],
    };
    const fills = extractHoleFills(source);
    expect([...fills.keys()].sort()).toStrictEqual(['CU', 'KZ']);
    const zone = (key: string, west: number, south: number, east: number, north: number): RawZone => ({
      key,
      name: key,
      polygons: [{ outer: ring(west, south, east, north), holes: [] }],
    });
    const zones = new Map<string, RawZone[]>([
      ['KZ', [zone('KZ-a', 60, 44, 63, 46), zone('KZ-b', 64, 44, 67, 47)]],
      ['CU', [zone('CU-a', -78, 19, -75.05, 20), zone('CU-b', -74, 20, -72, 21)]],
    ]);
    appendHoleFills(zones, fills);
    // Baikonur touches both zones at x=63/64; the first in order wins its tie at gap 0.
    expect(zones.get('KZ')![0]!.polygons).toHaveLength(2);
    expect(zones.get('KZ')![1]!.polygons).toHaveLength(1);
    expect(zones.get('CU')![0]!.polygons).toHaveLength(2);
  });
});

describe('spec 052 library thumbnails', () => {
  it('renders flat viewer colours with thin country borders, grey neighbours, dark sea and area downsampling deterministically', () => {
    const width = 200;
    const height = 200;
    const pixels = new Uint32Array(width * height);
    // Left half: selected country A; right half: selected country B; top quarter grey neighbour; bottom-right sea.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (y < 30) pixels[y * width + x] = 0;
        else if (x < 100) pixels[y * width + x] = 1;
        else if (y > 160 && x > 140) pixels[y * width + x] = 3;
        else pixels[y * width + x] = 2;
      }
    }
    const input = {
      width,
      pixels,
      territories: [{ id: 1, owner: 1 }, { id: 2, owner: 2 }, { id: 3 }],
      factions: [{ id: 1, color: '#c0504d' }, { id: 2, color: '#6aa84f' }],
    };
    const first = renderRegionThumb(input);
    const second = renderRegionThumb(input);
    expect(first.rgb).toEqual(second.rgb);
    expect(first.width).toBe(480);
    expect(first.height).toBe(300);
    expect(first.distinctColors).toBeGreaterThanOrEqual(5);
    expect(first.sourceLandShare).toBeGreaterThan(0.4);
    expect(first.sourceLandShare).toBeLessThan(0.65);
    expect(Math.abs(first.landShare - first.sourceLandShare)).toBeLessThan(0.02);
    expect(encodePalettePng(first.width, first.height, first.indices, first.palette)).toEqual(
      encodePalettePng(second.width, second.height, second.indices, second.palette),
    );
    const colors = new Set<string>();
    for (let i = 0; i < first.rgb.length; i += 3) colors.add(`${first.rgb[i]},${first.rgb[i + 1]},${first.rgb[i + 2]}`);
    expect(colors.has(THUMB_SEA.join(','))).toBe(true);
    expect(colors.has(THUMB_GREY.join(','))).toBe(true);
    expect(colors.has(THUMB_BORDER.join(','))).toBe(true);
    expect(colors.has('192,80,77')).toBe(true);
    expect(colors.has('106,168,79')).toBe(true);
  });

  it('fills the output from an explicit source crop and rejects crops outside the raster', () => {
    const width = 160;
    const height = 100;
    const pixels = new Uint32Array(width * height).fill(1);
    const input = {
      width,
      pixels,
      territories: [{ id: 1, owner: 1 }],
      factions: [{ id: 1, color: '#c0504d' }],
      crop: { x: 20, y: 10, width: 80, height: 50 },
    };
    const thumb = renderRegionThumb(input);
    expect(thumb.width).toBe(480);
    expect(thumb.height).toBe(300);
    expect(thumb.landShare).toBe(1);
    expect(thumb.sourceLandShare).toBe(1);
    for (let i = 0; i < thumb.rgb.length; i += 3) {
      expect([thumb.rgb[i], thumb.rgb[i + 1], thumb.rgb[i + 2]]).toStrictEqual([192, 80, 77]);
    }
    expect(() => renderRegionThumb({ ...input, crop: { x: 100, y: 10, width: 80, height: 50 } })).toThrow('thumb:crop');
    expect(() => renderRegionThumb({ ...input, crop: { x: 0, y: 0, width: 0, height: 50 } })).toThrow('thumb:crop');
  });
});
