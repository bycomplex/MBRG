// Spec 052 map library: grow tiny zone geometry so every playable territory has a visible,
// touchable piece instead of being excluded. Growth happens in the stored grid geometry.
// Islands and coastal pieces grow as a compact blob in open sea without touching other land;
// landlocked enclaves scale their largest cluster and punch the grown outline out of every
// overlapping neighbour, so they eat exactly the piece they need and stay surrounded by land.
// Pure and deterministic.

import { gridToClosedLonLat, gridToLonLat, type GridPoint, type LonLat } from './encoding';
import type { Params } from '../importer/curation';
import type { Unit } from '../importer/units';
import type { View } from '../importer/views';
import { buildMainView } from '../importer/views';
import type { Converted } from '../importer/import';
import type { ImportFeature } from '../importer/types';
import type { QPolygon, WZone } from './country';

/** Area safety factor over the requested minimum pixels (raster area is a little under its polygon area). */
export const GROW_SAFETY = 1.25;

const BLOB_SIDES = 16;

/** Zones that already grew in this build: other zones never punch holes into them (no mutual cuts). */
const grownZones = new WeakSet<WZone>();

interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

function zoneUnits(zones: readonly WZone[]): Unit[] {
  const units: Unit[] = [];
  for (const zone of zones) {
    if (zone.polygons.length === 0) continue;
    units.push({
      key: zone.key,
      features: [],
      firstFeature: 0,
      polygons: zone.polygons.map((polygon) => ({
        outer: { coords: polygon.outer.map(([lon, lat]) => [lon, lat] as [number, number]) },
        holes: polygon.holes.map((hole) => ({ coords: hole.map(([lon, lat]) => [lon, lat] as [number, number]) })),
      })),
      sourceName: undefined,
      name: zone.name,
      kind: 'land',
      territory: undefined,
      faction: undefined,
      layer: undefined,
    });
  }
  return units;
}

/** The main view of a set of zones with the given params, used to estimate pixel scale and grow geometry. */
export function growthView(zones: readonly WZone[], params: Params): View | null {
  const units = zoneUnits(zones);
  if (units.length === 0) return null;
  const built = buildMainView({ units, params });
  return built.ok ? built.value : null;
}

/** Map every selected zone key to the view that draws it (main or one inset) after a successful conversion. */
export function viewOfOutcome(outcome: Converted): Map<string, View> {
  const out = new Map<string, View>();
  for (const unit of outcome.details.views.mainUnits) out.set(unit.key, outcome.details.views.main);
  for (const inset of outcome.details.views.insets) for (const unit of inset.units) out.set(unit.key, inset);
  return out;
}

function ringProjectedArea(view: View, ring: readonly LonLat[]): number {
  let sum = 0;
  let px = 0;
  let py = 0;
  let count = 0;
  for (const [lon, lat] of ring) {
    const [x, y] = view.toUV(lon, lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (count > 0) sum += px * y - x * py;
    px = x;
    py = y;
    count++;
  }
  if (count > 2) {
    const [fx, fy] = view.toUV(ring[0]![0], ring[0]![1]);
    sum += px * fy - fx * py;
  }
  return Math.abs(sum) / 2;
}

function gridRingProjectedArea(view: View, ring: readonly GridPoint[], step: number): number {
  return ringProjectedArea(view, gridToLonLat(ring, step));
}

function polygonProjectedArea(view: View, polygon: QPolygon, outerOnly = true): number {
  let area = ringProjectedArea(view, polygon.outer);
  if (!outerOnly) for (const hole of polygon.holes) area -= ringProjectedArea(view, hole);
  return Math.max(0, area);
}

function gridBox(points: readonly GridPoint[]): Box | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [x, y] of points) {
    if (x < west) west = x;
    if (x > east) east = x;
    if (y < south) south = y;
    if (y > north) north = y;
  }
  return west > east ? null : { west, south, east, north };
}

function boxesTouch(a: Box, b: Box): boolean {
  return !(a.east < b.west || b.east < a.west || a.north < b.south || b.north < a.south);
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.west <= b.east && b.west <= a.east && a.south <= b.north && b.south <= a.north;
}

function boxesGap(a: Box, b: Box): number {
  const dx = a.east < b.west ? b.west - a.east : b.east < a.west ? a.west - b.east : 0;
  const dy = a.north < b.south ? b.south - a.north : b.north < a.south ? a.south - b.north : 0;
  return Math.hypot(dx, dy);
}

interface PolyCluster {
  indices: number[];
  area: number;
}

function polygonClusters(view: View, zone: WZone): PolyCluster[] {
  const boxes = zone.polygons.map((p) => gridBox(p.gridOuter));
  const parent = zone.polygons.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[i] !== root) {
      const next = parent[i]!;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i]!;
    if (a === null) continue;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j]!;
      if (b === null) continue;
      if (!boxesTouch(a, b)) continue;
      const ra = find(i);
      const rb = find(j);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < zone.polygons.length; i++) {
    if (boxes[i] === null) continue;
    const root = find(i);
    const list = groups.get(root);
    if (list === undefined) groups.set(root, [i]);
    else list.push(i);
  }
  const out: PolyCluster[] = [];
  for (const indices of groups.values()) {
    let area = 0;
    for (const i of indices) area += polygonProjectedArea(view, zone.polygons[i]!);
    out.push({ indices, area });
  }
  out.sort((a, b) => b.area - a.area || a.indices[0]! - b.indices[0]!);
  return out;
}

function ringsArea(points: readonly GridPoint[]): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return twice / 2;
}

/** True when a grid ring has at least three points and a non-zero shoelace area. */
export function gridRingValid(points: readonly GridPoint[]): boolean {
  return points.length >= 3 && ringsArea(points) !== 0;
}

function cleanGridRing(points: readonly GridPoint[]): GridPoint[] {
  const out: GridPoint[] = [];
  for (const [x, y] of points) {
    const last = out[out.length - 1];
    if (last !== undefined && last[0] === x && last[1] === y) continue;
    out.push([x, y]);
  }
  while (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) break;
    out.pop();
  }
  return out.length >= 3 && ringsArea(out) !== 0 ? out : [];
}

function refreshPolygon(polygon: QPolygon, step: number): void {
  polygon.outer = gridToClosedLonLat(polygon.gridOuter, step);
  polygon.holes = polygon.gridHoles.map((hole) => gridToClosedLonLat(hole, step));
}

function clusterGeometry(zone: WZone, cluster: PolyCluster): { cx: number; cy: number; points: GridPoint[] } {
  const points: GridPoint[] = [];
  for (const index of cluster.indices) for (const p of zone.polygons[index]!.gridOuter) points.push(p);
  if (points.length === 0) return { cx: 0, cy: 0, points: [] };
  let sx = 0;
  let sy = 0;
  for (const [x, y] of points) {
    sx += x;
    sy += y;
  }
  return { cx: sx / points.length, cy: sy / points.length, points };
}

function scaleCluster(zone: WZone, cluster: PolyCluster, factor: number, step: number, center?: { cx: number; cy: number }): boolean {
  const c = center ?? clusterGeometry(zone, cluster);
  const cx = c.cx;
  const cy = c.cy;
  const maxX = Math.floor(180 / step);
  const maxY = Math.floor(90 / step);
  const scaleRing = (ring: readonly GridPoint[]): GridPoint[] | null => {
    const scaled: GridPoint[] = [];
    for (const [x, y] of ring) {
      const nx = Math.round(cx + (x - cx) * factor);
      const ny = Math.round(cy + (y - cy) * factor);
      if (Math.abs(nx) > maxX || Math.abs(ny) > maxY) return null;
      scaled.push([nx, ny]);
    }
    const clean = cleanGridRing(scaled);
    return clean.length === 0 ? null : clean;
  };
  const updates: { index: number; outer: GridPoint[]; holes: GridPoint[][] }[] = [];
  for (const index of cluster.indices) {
    const polygon = zone.polygons[index]!;
    const outer = scaleRing(polygon.gridOuter);
    if (outer === null) return false;
    const holes: GridPoint[][] = [];
    for (const hole of polygon.gridHoles) {
      const scaled = scaleRing(hole);
      if (scaled !== null) holes.push(scaled);
    }
    updates.push({ index, outer, holes });
  }
  for (const update of updates) {
    const polygon = zone.polygons[update.index]!;
    polygon.gridOuter = update.outer;
    polygon.gridHoles = update.holes;
    refreshPolygon(polygon, step);
  }
  return true;
}

function pointInRing(x: number, y: number, ring: readonly GridPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInPolygonSet(x: number, y: number, outer: readonly GridPoint[], holes: readonly (readonly GridPoint[])[]): boolean {
  if (!pointInRing(x, y, outer)) return false;
  for (const hole of holes) if (pointInRing(x, y, hole)) return false;
  return true;
}

function segmentsCross(a: GridPoint, b: GridPoint, c: GridPoint, d: GridPoint): boolean {
  const orient = (p: GridPoint, q: GridPoint, r: GridPoint): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

function ringEdgesTouch(a: readonly GridPoint[], b: readonly GridPoint[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i]!;
    const a2 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a1, a2, b[j]!, b[(j + 1) % b.length]!)) return true;
    }
  }
  return false;
}

function ringOverlapsPolygon(ring: readonly GridPoint[], polygon: QPolygon): boolean {
  for (const p of ring) if (pointInPolygonSet(p[0], p[1], polygon.gridOuter, polygon.gridHoles)) return true;
  for (const p of polygon.gridOuter) if (pointInRing(p[0], p[1], ring)) return true;
  if (ringEdgesTouch(ring, polygon.gridOuter)) return true;
  for (const hole of polygon.gridHoles) {
    for (const p of hole) if (pointInRing(p[0], p[1], ring)) return true;
    if (ringEdgesTouch(ring, hole)) return true;
  }
  return false;
}

interface OtherPoly {
  polygon: QPolygon;
  box: Box;
}

interface OtherInfo {
  zone: WZone;
  polys: OtherPoly[];
}

function prepareOthers(others: readonly WZone[]): OtherInfo[] {
  const out: OtherInfo[] = [];
  for (const zone of others) {
    const polys: OtherPoly[] = [];
    for (const polygon of zone.polygons) {
      const box = gridBox(polygon.gridOuter);
      if (box !== null) polys.push({ polygon, box });
    }
    if (polys.length > 0) out.push({ zone, polys });
  }
  return out;
}

function ringOverlapAny(ring: readonly GridPoint[], box: Box, others: readonly OtherInfo[]): WZone | null {
  for (const other of others) {
    for (const entry of other.polys) {
      if (!boxesOverlap(box, entry.box)) continue;
      if (ringOverlapsPolygon(ring, entry.polygon)) return other.zone;
    }
  }
  return null;
}

function pointNearSegment(px: number, py: number, a: GridPoint, b: GridPoint, d: number): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - a[0]) * dx + (py - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  const qx = a[0] + t * dx;
  const qy = a[1] + t * dy;
  return (px - qx) ** 2 + (py - qy) ** 2 <= d * d;
}

function ringsNear(a: readonly GridPoint[], b: readonly GridPoint[], d: number): boolean {
  const ba = gridBox(a);
  const bb = gridBox(b);
  if (ba === null || bb === null || boxesGap(ba, bb) > d + 1) return false;
  for (const p of a) {
    for (let j = 0; j < b.length; j++) {
      if (pointNearSegment(p[0], p[1], b[j]!, b[(j + 1) % b.length]!, d)) return true;
    }
  }
  for (const p of b) {
    for (let j = 0; j < a.length; j++) {
      if (pointNearSegment(p[0], p[1], a[j]!, a[(j + 1) % a.length]!, d)) return true;
    }
  }
  return false;
}

function hasLandNeighbour(zone: WZone, others: readonly OtherInfo[]): boolean {
  const own: OtherPoly[] = [];
  for (const polygon of zone.polygons) {
    const box = gridBox(polygon.gridOuter);
    if (box !== null) own.push({ polygon, box });
  }
  if (own.length === 0) return false;
  for (const other of others) {
    for (const entry of other.polys) {
      for (const mine of own) {
        if (boxesGap(mine.box, entry.box) > 3) continue;
        if (ringsNear(mine.polygon.gridOuter, entry.polygon.gridOuter, 2)) return true;
      }
    }
  }
  return false;
}

function makeBlobRing(cx: number, cy: number, rx: number, ry: number): GridPoint[] {
  const out: GridPoint[] = [];
  for (let i = 0; i < BLOB_SIDES; i++) {
    const angle = (Math.PI * 2 * i) / BLOB_SIDES;
    out.push([Math.round(cx + Math.cos(angle) * rx), Math.round(cy + Math.sin(angle) * ry)]);
  }
  return cleanGridRing(out);
}

/** Radius (grid cells) of a regular blob around (cx,cy) whose projected area reaches `desired` pixels. */
function blobRingAt(view: View, cx: number, cy: number, desired: number, step: number): { ring: GridPoint[]; rx: number; ry: number } | null {
  let rx = 4;
  let ry = 4;
  let ring = makeBlobRing(cx, cy, rx, ry);
  let area = gridRingProjectedArea(view, ring, step);
  let guard = 0;
  while (area < 1e-9 && guard++ < 8) {
    rx *= 2;
    ry *= 2;
    ring = makeBlobRing(cx, cy, rx, ry);
    area = gridRingProjectedArea(view, ring, step);
  }
  for (let pass = 0; pass < 5; pass++) {
    if (ring.length < 3) break;
    const factor = Math.sqrt(desired / Math.max(area, 1e-9));
    if (Math.abs(factor - 1) < 0.03 && area >= desired) break;
    rx = Math.max(1, rx * factor);
    ry = Math.max(1, ry * factor);
    ring = makeBlobRing(cx, cy, rx, ry);
    area = gridRingProjectedArea(view, ring, step);
  }
  if (ring.length < 3 || area <= 0) return null;
  return { ring, rx, ry };
}

function nearestAwayAngle(zone: WZone, cx: number, cy: number, others: readonly OtherInfo[]): number {
  let best = Infinity;
  let angle = -Math.PI / 2;
  for (const other of others) {
    for (const entry of other.polys) {
      const b = entry.box;
      const ox = (b.west + b.east) / 2;
      const oy = (b.south + b.north) / 2;
      const dist = Math.hypot(ox - cx, oy - cy);
      if (dist < best) {
        best = dist;
        angle = Math.atan2(cy - oy, cx - ox);
      }
    }
  }
  return angle;
}

function tryOpenBlob(
  zone: WZone,
  view: View,
  targetPixels: number,
  step: number,
  others: readonly OtherInfo[],
  center: { cx: number; cy: number },
  desired: number,
): GridPoint[] | null {
  const cx0 = Math.round(center.cx);
  const cy0 = Math.round(center.cy);
  const base = blobRingAt(view, cx0, cy0, desired, step);
  if (base === null) return null;
  const away = nearestAwayAngle(zone, center.cx, center.cy, others);
  const offsets = [0, 0.5, 1.0, 1.6, 2.3];
  const angleSteps = [0, 1, -1, 2, -2, 3, -3, 4, -4];
  for (const factor of offsets) {
    const order = factor === 0 ? [0] : angleSteps;
    for (const stepAngle of order) {
      const angle = away + (stepAngle * Math.PI) / (BLOB_SIDES / 2);
      const radius = Math.max(base.rx, base.ry);
      const cx = Math.round(center.cx + Math.cos(angle) * factor * radius);
      const cy = Math.round(center.cy + Math.sin(angle) * factor * radius);
      const ring = factor === 0 ? base.ring : blobRingAt(view, cx, cy, desired, step)?.ring;
      if (ring === undefined || ring.length < 3) continue;
      const box = gridBox(ring);
      if (box === null) continue;
      const hit = ringOverlapAny(ring, box, others);
      if (hit === null) return ring;
      if (factor === 0 && angleSteps.length > 1 && stepAngle === 0 && hit !== null) {
        // Keep searching around this point in all directions.
      }
    }
  }
  return null;
}

export interface GrowResult {
  grew: boolean;
  /** Outline rings (grid space) of the grown cluster, for punching neighbours when it overlaps land. */
  outlines: GridPoint[][];
}

/**
 * Grows the largest contiguous cluster of `zone` so its projected area reaches `targetPixels * GROW_SAFETY`
 * in `view`. First tries an open-sea blob that overlaps no other zone's land; if there is no open spot
 * (landlocked enclave), it scales the cluster in place and returns its outlines so the caller can cut it
 * out of the overlapping neighbours.
 */
export function growZoneGeometry(
  zone: WZone,
  view: View,
  targetPixels: number,
  step: number,
  options: { onlyBelow?: boolean; force?: boolean; safety?: number; minFactor?: number; others?: readonly WZone[] } = {},
): GrowResult {
  if (zone.polygons.length === 0) return { grew: false, outlines: [] };
  const safety = options.safety ?? GROW_SAFETY;
  const desired = targetPixels * safety;
  const clusters = polygonClusters(view, zone);
  const main = clusters[0];
  if (main === undefined) return { grew: false, outlines: [] };
  if (options.onlyBelow === true && main.area >= targetPixels * 0.95) return { grew: false, outlines: [] };
  const othersRaw = (options.others ?? []).filter((z) => z !== zone);
  const others = prepareOthers(othersRaw);
  const center = clusterGeometry(zone, main);

  // 1. Islands (no land neighbour) grow as an open-sea blob without touching other land.
  const island = others.length === 0 || !hasLandNeighbour(zone, others);
  const blob = island ? tryOpenBlob(zone, view, targetPixels, step, others, center, desired) : null;
  if (blob !== null && !options.force) {
    const newPolygon: QPolygon = {
      gridOuter: blob,
      gridHoles: [],
      outer: gridToClosedLonLat(blob, step),
      holes: [],
    };
    zone.polygons.push(newPolygon);
    grownZones.add(zone);
    return { grew: true, outlines: [] };
  }
  if (options.force) {
    // Forced growth after a real measurement: still only use open sea, with a larger blob on retries.
    const scale = options.minFactor ?? 1;
    const forcedBlob = scale > 1 ? tryOpenBlob(zone, view, targetPixels, step, others, center, desired * scale) : blob;
    if (forcedBlob !== null) {
      const newPolygon: QPolygon = {
        gridOuter: forcedBlob,
        gridHoles: [],
        outer: gridToClosedLonLat(forcedBlob, step),
        holes: [],
      };
      zone.polygons.push(newPolygon);
      grownZones.add(zone);
      return { grew: true, outlines: [] };
    }
  }

  // 2. Landlocked: scale the cluster around its centre; the grown outline will be punched out of donors.
  let area = main.area;
  let grew = false;
  for (let pass = 0; pass < 4; pass++) {
    let factor: number;
    if (!grew) {
      if (area <= 0) factor = 4;
      else factor = Math.sqrt(desired / area);
      if (options.force === true) factor = Math.max(factor, options.minFactor ?? 1.35);
      if (factor <= 1.02) break;
    } else {
      if (area >= targetPixels) break;
      factor = Math.max(1.25, Math.sqrt(desired / Math.max(area, 1e-9)));
    }
    if (!scaleCluster(zone, main, factor, step, center)) break;
    if (!gridRingValid(zone.polygons[main.indices[0]!]?.gridOuter ?? [])) break;
    const newArea = polygonClusters(view, zone)[0]?.area ?? 0;
    if (newArea <= area + 1e-9 && grew) break;
    area = newArea;
    grew = true;
  }
  if (!grew) return { grew: false, outlines: [] };
  const outlines: GridPoint[][] = [];
  for (const index of main.indices) {
    const polygon = zone.polygons[index];
    if (polygon !== undefined && polygon.gridOuter.length >= 3) outlines.push(polygon.gridOuter);
  }
  if (grew) grownZones.add(zone);
  return { grew, outlines };
}

/** Punches the grown outline rings out of every overlapping polygon of the other zones in `zones`. */
export function punchNeighbours(zones: readonly WZone[], source: WZone, outlines: readonly (readonly GridPoint[])[], step: number): void {
  if (outlines.length === 0) return;
  const outlineBoxes = outlines.map((ring) => gridBox(ring)).map((box) => box!);
  for (const zone of zones) {
    if (zone === source || grownZones.has(zone)) continue;
    for (const polygon of zone.polygons) {
      const box = gridBox(polygon.gridOuter);
      if (box === null) continue;
      let touched = false;
      for (let i = 0; i < outlines.length && !touched; i++) {
        if (!boxesOverlap(box, outlineBoxes[i]!)) continue;
        const outline = outlines[i]!;
        if (ringOverlapsPolygon(outline, polygon)) {
          polygon.gridHoles.push(outline.map(([x, y]) => [x, y] as GridPoint));
          refreshPolygon(polygon, step);
          touched = true;
        }
      }
    }
  }
}

/** Grows one zone (if needed) and punches its grown outline out of its neighbours in the same zone list. */
export function growZoneInList(
  zones: readonly WZone[],
  zone: WZone,
  view: View,
  targetPixels: number,
  step: number,
  options: { onlyBelow?: boolean; force?: boolean; safety?: number; minFactor?: number } = {},
): boolean {
  const result = growZoneGeometry(zone, view, targetPixels, step, { ...options, others: zones });
  if (!result.grew) return false;
  punchNeighbours(zones.filter((z) => z !== zone), zone, result.outlines, step);
  return true;
}

/**
 * Grows several zones against one view. Grown zones are never cut by each other (overlap goes
 * to the map draw order); every static zone still loses the exact pieces the tiny zones took.
 */
export function growZonesInList(
  zones: readonly WZone[],
  view: View,
  targetPixels: number,
  step: number,
  options: { onlyBelow?: boolean; force?: boolean; safety?: number; minFactor?: number } = {},
): boolean {
  const grown: { zone: WZone; outlines: GridPoint[][] }[] = [];
  for (const zone of zones) {
    const result = growZoneGeometry(zone, view, targetPixels, step, { ...options, others: zones });
    if (result.grew) grown.push({ zone, outlines: result.outlines });
  }
  if (grown.length === 0) return false;
  for (const entry of grown) punchNeighbours(zones, entry.zone, entry.outlines, step);
  return true;
}

/** Quantizes a raw zone with a provisional 1-cell square when its outer ring collapses at this grid step. */
export function provisionalGridRing(outer: readonly LonLat[], step: number): GridPoint[] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of outer) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  if (west > east) return [[0, 0], [1, 0], [1, 1], [0, 1]];
  const cx = Math.round(((west + east) / 2) / step);
  const cy = Math.round(((south + north) / 2) / step);
  return [
    [cx, cy],
    [cx + 1, cy],
    [cx + 1, cy + 1],
    [cx, cy + 1],
  ];
}

