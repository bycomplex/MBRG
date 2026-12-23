// Spec 052 map library: a stored map whose geometry was rotated so its longitudes sit in one range
// also needs its shared context file rotated by the same constant before conversion. Pure.

/** Wraps one rotated longitude into (-180, 180], exactly like the generator's rotation. */
export function wrapRotatedLon(lon: number, shift: number): number {
  let value = lon + shift;
  while (value > 180) value -= 360;
  while (value <= -180) value += 360;
  return value;
}

/** Rotates a GeoJSON FeatureCollection (Polygon/MultiPolygon positions) by `shift` degrees, wrapping longitudes. */
export function rotateContextBytes(bytes: Uint8Array, shift: number): Uint8Array {
  if (!Number.isFinite(shift) || shift === 0) return bytes;
  let root: unknown;
  try {
    root = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return bytes;
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) return bytes;
  const features = (root as { features?: unknown }).features;
  if (!Array.isArray(features)) return bytes;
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
  return new TextEncoder().encode(JSON.stringify(root) + '\n');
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
