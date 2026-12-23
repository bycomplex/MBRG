// Spec 052 map library: a stored map whose geometry was rotated so its longitudes sit in one range
// also needs its shared context file rotated by the same constant before conversion. Pure.
import type { Result } from '@mbrg/shared';
import type { SourceError } from './types';

/** Wraps one rotated longitude into (-180, 180], exactly like the generator's rotation. */
export function wrapRotatedLon(lon: number, shift: number): number {
  let value = lon + shift;
  while (value > 180) value -= 360;
  while (value <= -180) value += 360;
  return value;
}

/**
 * Rotates a GeoJSON FeatureCollection (Polygon/MultiPolygon positions) by `shift` degrees, wrapping longitudes.
 * Invalid UTF-8/JSON or a non-FeatureCollection fails with the importer's existing `invalid-source` errors instead
 * of silently returning the context unrotated.
 */
export function rotateContextBytes(
  bytes: Uint8Array,
  shift: number,
  file = 'context.geojson',
): Result<Uint8Array, SourceError> {
  const noop = !Number.isFinite(shift) || shift === 0;
  const fail = (reason: 'not-utf8' | 'not-json' | 'not-feature-collection'): Result<Uint8Array, SourceError> => ({
    ok: false,
    errors: [{ kind: 'invalid-source', file, reason }],
  });
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('not-utf8');
  }
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return fail('not-json');
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) return fail('not-feature-collection');
  const features = (root as { features?: unknown }).features;
  if (!Array.isArray(features)) return fail('not-feature-collection');
  if (noop) return { ok: true, value: bytes };
  const rotate = (ring: unknown): unknown => {
    if (!Array.isArray(ring)) return ring;
    return ring.map((position) => {
      if (!Array.isArray(position) || position.length < 2) return position;
      const lon = position[0];
      const lat = position[1];
      if (typeof lon !== 'number' || typeof lat !== 'number') return position;
      return [wrapRotatedLon(lon, shift), lat, ...position.slice(2)];
    });
  };
  for (const feature of features) {
    if (typeof feature !== 'object' || feature === null) continue;
    const geometry = (feature as { geometry?: unknown }).geometry;
    if (typeof geometry !== 'object' || geometry === null) continue;
    const type = (geometry as { type?: unknown }).type;
    const coords = (geometry as { coordinates?: unknown }).coordinates;
    if (type === 'Polygon' && Array.isArray(coords)) {
      (geometry as { coordinates: unknown }).coordinates = coords.map(rotate);
    } else if (type === 'MultiPolygon' && Array.isArray(coords)) {
      (geometry as { coordinates: unknown }).coordinates = coords.map((polygon) =>
        Array.isArray(polygon) ? polygon.map(rotate) : polygon,
      );
    }
  }
  return { ok: true, value: new TextEncoder().encode(JSON.stringify(root) + '\n') };
}

/** Rotates SourcePolygon rings into new polygon objects for the generator's in-memory context. */
export function rotatePolygons<T extends { outer: { coords: readonly [number, number][] }; holes: readonly { coords: readonly [number, number][] }[] }>(
  polygons: readonly T[],
  shift: number,
): T[] {
  if (!Number.isFinite(shift) || shift === 0) return [...polygons];
  const ring = (coords: readonly [number, number][]): [number, number][] =>
    coords.map(([lon, lat]) => [wrapRotatedLon(lon, shift), lat]);
  return polygons.map((polygon) => ({
    ...polygon,
    outer: { coords: ring(polygon.outer.coords) },
    holes: polygon.holes.map((hole) => ({ coords: ring(hole.coords) })),
  }));
}
