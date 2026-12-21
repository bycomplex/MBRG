// Spec 052 FR-959: the outlines the "prepare the map" step draws, simplified so that a large source stays small. Pure.
import type { Extent } from '@mbrg/build-map/importer';
import type { Rings } from './import-messages';

interface Polygon {
  outer: { coords: readonly (readonly [number, number])[] };
  holes: readonly { coords: readonly (readonly [number, number])[] }[];
}

/** The drawing is about this many pixels across: points closer than one of them to the last kept are dropped. */
const DRAWN_PIXELS = 2048;

export function toleranceOf(extent: Extent | null): number {
  return extent === null ? 0 : Math.max(extent.east - extent.west, extent.north - extent.south) / DRAWN_PIXELS;
}

/** One ring with no two kept points nearer than `tolerance`; a ring that would vanish keeps a few of its own points. */
function simplified(coords: readonly (readonly [number, number])[], tolerance: number): Float32Array {
  const kept: number[] = [];
  let lastX = Infinity;
  let lastY = Infinity;
  for (const [x, y] of coords) {
    if (Math.abs(x - lastX) < tolerance && Math.abs(y - lastY) < tolerance) continue;
    kept.push(x, y);
    lastX = x;
    lastY = y;
  }
  if (kept.length >= 6) return Float32Array.from(kept);
  const step = Math.max(1, Math.floor(coords.length / 4));
  return Float32Array.from(coords.filter((_, i) => i % step === 0).flatMap(([x, y]) => [x, y]));
}

export function ringsOf(polygons: readonly Polygon[], tolerance: number): Rings {
  return polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes].map((ring) => simplified(ring.coords, tolerance)));
}
