import { describe, expect, it } from 'vitest';
import { rotateContextBytes, rotatePolygons, wrapRotatedLon } from '../src/importer/rotate-context';

const featureCollection = (lon: number) =>
  new TextEncoder().encode(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [[[lon, 10], [lon + 2, 10], [lon + 2, 12], [lon, 12], [lon, 10]]],
          },
        },
      ],
    }),
  );

describe('importer rotate-context helpers', () => {
  it('rotates valid context bytes and polygons, wrapping longitudes', () => {
    const rotated = rotateContextBytes(featureCollection(178), 10);
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    const parsed = JSON.parse(new TextDecoder().decode(rotated.value)) as {
      features: { geometry: { coordinates: [number, number][][] } }[];
    };
    expect(parsed.features[0]!.geometry.coordinates[0]![0]![0]).toBeCloseTo(-172, 5);
    expect(parsed.features[0]!.geometry.coordinates[0]![1]![0]).toBeCloseTo(-170, 5);
    const polygons = rotatePolygons(
      [{ outer: { coords: [[178, 10], [180, 10]] as [number, number][] }, holes: [] }],
      10,
    );
    expect(polygons[0]!.outer.coords[0]![0]).toBeCloseTo(-172, 5);
    expect(wrapRotatedLon(180, 10)).toBe(-170);
    expect(rotateContextBytes(featureCollection(10), 0)).toEqual({ ok: true, value: featureCollection(10) });
  });

  it('fails invalid context bytes with the importer invalid-source errors instead of returning them unrotated', () => {
    expect(rotateContextBytes(new TextEncoder().encode('{not json'), 15)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'invalid-source', file: 'context.geojson', reason: 'not-json' }],
    });
    expect(rotateContextBytes(Uint8Array.of(0xff, 0xfe), 15, 'custom.geojson')).toStrictEqual({
      ok: false,
      errors: [{ kind: 'invalid-source', file: 'custom.geojson', reason: 'not-utf8' }],
    });
    expect(rotateContextBytes(new TextEncoder().encode('[]'), 15)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'invalid-source', file: 'context.geojson', reason: 'not-feature-collection' }],
    });
    expect(rotateContextBytes(new TextEncoder().encode('{"type":"FeatureCollection"}'), 15)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'invalid-source', file: 'context.geojson', reason: 'not-feature-collection' }],
    });
  });
});
