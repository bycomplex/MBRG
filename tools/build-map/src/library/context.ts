// Spec 052 map library: one shared, simplified world-land context file for all library maps.
// It is drawn behind the selected territories as grey neighbouring land (importer context value 0).
// Pure and deterministic: same sources, same bytes. Every feature is a valid GeoJSON Feature/Polygon.

import type { SourcePolygon } from '../core/types';
import { readSource } from '../importer/read-source';
import { rotateContextBytes, rotatePolygons } from '../importer/rotate-context';

/** File name of the shared context inside the static library and in every curation that uses it. */
export const LIBRARY_CONTEXT_FILE = 'context.geojson';

export interface ContextBuildResult {
  bytes: Uint8Array;
  features: number;
  positions: number;
}

/** Stop at this coordinate precision (degrees, about 0.3 px at 2048 over Europe). */
const CONTEXT_DECIMALS = 2;
/** RDP tolerance in degrees: about one pixel at 2048 over Europe; keeps neighbouring silhouettes close. */
export const CONTEXT_TOLERANCE = 0.02;

type Point = [number, number];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sqSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return (px - ax) ** 2 + (py - ay) ** 2;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
}

function rdp(points: readonly Point[], tol: number): Point[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const tol2 = tol * tol;
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let bestDist = tol2;
    for (let i = a + 1; i < b; i++) {
      const p = points[i]!;
      const d = sqSegment(p[0], p[1], points[a]![0], points[a]![1], points[b]![0], points[b]![1]);
      if (d > bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

function readRing(value: unknown): Point[] | null {
  if (!Array.isArray(value)) return null;
  const out: Point[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length < 2) return null;
    const lon = item[0];
    const lat = item[1];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
    out.push([lon, lat]);
  }
  return out.length >= 4 ? out : null;
}

function round3(value: number): number {
  const factor = 10 ** CONTEXT_DECIMALS;
  return Math.round(value * factor) / factor;
}

function simplifyRing(ring: Point[]): Point[] | null {
  let points = ring;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) points = [...points, [first[0], first[1]]];
  let simplified = rdp(points, CONTEXT_TOLERANCE);
  if (simplified.length < 4) simplified = points;
  const out: Point[] = [];
  for (const [lon, lat] of simplified) {
    const x = round3(lon);
    const y = round3(lat);
    const prev = out[out.length - 1];
    if (prev !== undefined && prev[0] === x && prev[1] === y) continue;
    out.push([x, y]);
  }
  if (out.length > 0) {
    const a = out[0]!;
    const b = out[out.length - 1]!;
    if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  }
  return out.length >= 4 ? out : null;
}

function geometryOf(source: unknown): { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown } | null {
  if (!isObject(source)) return null;
  const type = source.type;
  const coords = source.coordinates;
  if (type !== 'Polygon' && type !== 'MultiPolygon') return null;
  const parts = type === 'Polygon' ? [coords] : coords;
  if (!Array.isArray(parts)) return null;
  const outParts: Point[][][] = [];
  for (const part of parts) {
    if (!Array.isArray(part)) continue;
    const rings: Point[][] = [];
    for (const rawRing of part) {
      const ring = readRing(rawRing);
      if (ring === null) continue;
      const simplified = simplifyRing(ring);
      if (simplified !== null) rings.push(simplified);
    }
    if (rings.length > 0) outParts.push(rings);
  }
  if (outParts.length === 0) return null;
  return outParts.length === 1 ? { type: 'Polygon', coordinates: outParts[0] } : { type: 'MultiPolygon', coordinates: outParts };
}

/**
 * Builds the shared simplified context: all features of the world-countries `provinces.json` and the fixed
 * `other-land.json` (features missing the `type` member are rebuilt as proper Features), with simplified rings
 * rounded to two decimals. Every feature validates with the importer's source reader.
 */
export function buildLibraryContext(provinces: unknown, otherLand: unknown): ContextBuildResult {
  const features: Record<string, unknown>[] = [];
  let positions = 0;
  const addList = (root: unknown): void => {
    if (!isObject(root) || !Array.isArray(root.features)) return;
    for (const item of root.features) {
      if (!isObject(item)) continue;
      const props = isObject(item.properties) ? item.properties : {};
      const geometry = geometryOf(item.geometry);
      if (geometry === null) continue;
      const adm0 = typeof dictGet(props, 'adm0_a3') === 'string' ? (dictGet(props, 'adm0_a3') as string) : '';
      features.push({ type: 'Feature', properties: { adm0_a3: adm0 }, geometry });
      const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : (geometry.coordinates as Point[][][]);
      for (const part of parts as Point[][][]) for (const ring of part) positions += ring.length;
    }
  };
  addList(provinces);
  addList(otherLand);
  const json = JSON.stringify({ type: 'FeatureCollection', features });
  return { bytes: new TextEncoder().encode(json + '\n'), features: features.length, positions };
}

function dictGet(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Reads the shared context bytes with the importer's own source reader; throws when any feature is invalid. */
export function readContextPolygons(bytes: Uint8Array): SourcePolygon[][] {
  const read = readSource({ file: LIBRARY_CONTEXT_FILE, bytes, usedProperties: [] }, { usedProperties: [] });
  if (!read.ok) throw new Error(`invalid context: ${JSON.stringify(read.errors)}`);
  return read.value.features.map((feature) => feature.polygons);
}

/** A context rotated by the same constant as a stored map whose geometry was rotated to one longitude range. */
export function rotateLibraryContext<T extends { bytes: Uint8Array; polygons: readonly (readonly SourcePolygon[])[] }>(context: T, shift: number): T {
  if (!Number.isFinite(shift) || shift === 0) return context;
  const rotated = rotateContextBytes(context.bytes, shift, LIBRARY_CONTEXT_FILE);
  if (!rotated.ok) throw new Error(JSON.stringify(rotated.errors));
  return {
    ...context,
    bytes: rotated.value,
    polygons: context.polygons.map((feature) => rotatePolygons(feature, shift)),
  };
}
