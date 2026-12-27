// Spec 052 map library: grow tiny zone geometry so every playable territory has a visible,
// touchable piece instead of being excluded. Growth happens in the stored grid geometry.
// A tiny zone gets one compact blob around its own centre: islands grow it in open sea; coastal and
// landlocked zones grow it over their own land and their neighbours, and the exact blob outline is
// punched out of every neighbour (no neighbour is scaled or moved, and no gap is left behind).
// Existing polygons of the zone stay, so no playable pixel is lost. Pure and deterministic.

import { gridToClosedLonLat, gridToLonLat, type GridPoint, type LonLat } from './encoding';
import { checkCuration } from '../importer/check-curation';
import type { Curation, Params } from '../importer/curation';
import type { Converted } from '../importer/import';
import type { ImportFeature } from '../importer/types';
import type { Unit } from '../importer/units';
import { buildMainView, buildViews, type View, type ViewItem } from '../importer/views';
import type { QPolygon, WZone } from './country';

/** Area safety factor over the requested minimum pixels (raster area is a little under its polygon area). */
export const GROW_SAFETY = 1;

const BLOB_SIDES = 16;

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

/** The main view of a set of zones with the given params, used in tests and historical helpers. */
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

/** Views (main and insets) planned from a curation without needing a pixel conversion to succeed. */
export function viewsOfCuration(features: readonly ImportFeature[], curation: Curation): Map<string, View> | null {
  const checked = checkCuration(features, curation);
  if (!checked.ok) return null;
  const others: ViewItem[] = checked.value.selection.other.map((unit) => ({ origin: { unit: unit.key }, polygons: unit.polygons }));
  const built = buildViews({ selected: checked.value.selection.selected, others, params: curation.params, insets: curation.insets });
  if (!built.ok) return null;
  const out = new Map<string, View>();
  for (const unit of built.value.mainUnits) out.set(unit.key, built.value.main);
  for (const inset of built.value.insets) for (const unit of inset.units) out.set(unit.key, inset);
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

function clusterBox(zone: WZone, cluster: PolyCluster): Box | null {
  const points: GridPoint[] = [];
  for (const index of cluster.indices) for (const p of zone.polygons[index]!.gridOuter) points.push(p);
  return gridBox(points);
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
        if (boxesGap(mine.box, entry.box) > 3 && !boxesOverlap(mine.box, entry.box)) continue;
        if (ringsNear(mine.polygon.gridOuter, entry.polygon.gridOuter, 0.25)) return true;
        if (ringOverlapsPolygon(mine.polygon.gridOuter, entry.polygon)) return true;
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
  // The grid quantization rounds every vertex to a whole cell, so scaling a continuous radius can
  // overshoot the projected area badly on coarse grids. Scan the discrete radii around the estimate
  // and keep the ring whose projected area is closest to the desired one.
  const cellArea = Math.max(1e-9, gridRingProjectedArea(view, squareRing(cx, cy, 2), step) / 4);
  const estimate = Math.sqrt(desired / (Math.PI * cellArea));
  const stepR = estimate > 20 ? 0.5 : 0.25;
  const first = Math.max(1, Math.floor((estimate * 0.55) / stepR) * stepR);
  const last = Math.max(first + stepR, Math.ceil((estimate * 1.75 + 2) / stepR) * stepR);
  let best: { ring: GridPoint[]; rx: number; ry: number; area: number } | null = null;
  let bestDiff = Infinity;
  const candidate = (r: number): { ring: GridPoint[]; rx: number; ry: number; area: number } | null => {
    const ring = makeBlobRing(cx, cy, r, r);
    if (ring.length < 3 || !gridRingValid(ring)) return null;
    const area = gridRingProjectedArea(view, ring, step);
    if (!(area > 0)) return null;
    return { ring, rx: r, ry: r, area };
  };
  const scan = (from: number, to: number): boolean => {
    for (let r = from; r <= to + 1e-9; r += stepR) {
      const cand = candidate(Number(r.toFixed(4)));
      if (cand === null) continue;
      const diff = Math.abs(cand.area - desired);
      if (best === null || diff < bestDiff - 1e-9 || (Math.abs(diff - bestDiff) <= 1e-9 && cand.area > best.area)) {
        best = cand;
        bestDiff = diff;
      }
    }
    return best !== null;
  };
  if (!scan(first, last)) {
    // Very coarse grids can jump over the scan window; widen the search upward.
    scan(last, last * 4 + 8);
  }
  return best === null ? null : { ring: (best as { ring: GridPoint[] }).ring, rx: (best as { rx: number }).rx, ry: (best as { ry: number }).ry };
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

function ringOverlapsZone(ring: readonly GridPoint[], zone: WZone): boolean {
  for (const polygon of zone.polygons) {
    const box = gridBox(polygon.gridOuter);
    if (box === null) continue;
    const rbox = gridBox(ring);
    if (rbox === null || !boxesOverlap(box, rbox)) continue;
    if (ringOverlapsPolygon(ring, polygon)) return true;
  }
  return false;
}

function tryOpenBlob(
  zone: WZone,
  view: View,
  desired: number,
  step: number,
  others: readonly OtherInfo[],
  center: { cx: number; cy: number },
  fits: (ring: readonly GridPoint[]) => boolean,
): GridPoint[] | null {
  const cx0 = Math.round(center.cx);
  const cy0 = Math.round(center.cy);
  const base = blobRingAt(view, cx0, cy0, desired, step);
  if (base === null) return null;
  const away = nearestAwayAngle(zone, center.cx, center.cy, others);
  const offsets = [0, 0.4, 0.8, 1.2, 1.6];
  const angleSteps = [0, 1, -1, 2, -2, 3, -3, 4];
  const side = view.side;
  const fitsView = (ring: readonly GridPoint[]): boolean => {
    for (const [gx, gy] of ring) {
      const [lon, lat] = gridToLonLat([[gx, gy]], step)[0]!;
      const [u, v] = view.toUV(lon, lat);
      if (u < 0 || v < 0 || u >= side || v >= side) return false;
    }
    return true;
  };
  for (const factor of offsets) {
    const order = factor === 0 ? [0] : angleSteps;
    for (const stepAngle of order) {
      const angle = away + (stepAngle * Math.PI) / 4;
      const radius = Math.max(base.rx, base.ry);
      const cx = Math.round(center.cx + Math.cos(angle) * factor * radius);
      const cy = Math.round(center.cy + Math.sin(angle) * factor * radius);
      const ring = factor === 0 ? base.ring : blobRingAt(view, cx, cy, desired, step)?.ring;
      if (ring === undefined || ring.length < 3) continue;
      if (!fits(ring)) continue;
      const box = gridBox(ring);
      if (box === null) continue;
      const hit = ringOverlapAny(ring, box, others);
      if (hit === null && fitsView(ring) && ringOverlapsZone(ring, zone)) return ring;
    }
  }
  return null;
}

/** True when sample points inside `ring` lie on land of the zone itself or its neighbours. */
function blobOnLand(zone: WZone, ring: readonly GridPoint[], center: { cx: number; cy: number }, others: readonly OtherInfo[]): boolean {
  const ownPolys = zone.polygons.map((polygon) => ({ polygon, box: gridBox(polygon.gridOuter) }));
  const covered = (px: number, py: number): boolean => {
    for (const own of ownPolys) {
      if (own.box === null || px < own.box.west || px > own.box.east || py < own.box.south || py > own.box.north) continue;
      if (pointInPolygonSet(px, py, own.polygon.gridOuter, own.polygon.gridHoles)) return true;
    }
    for (const other of others) {
      for (const entry of other.polys) {
        if (px < entry.box.west || px > entry.box.east || py < entry.box.south || py > entry.box.north) continue;
        if (pointInPolygonSet(px, py, entry.polygon.gridOuter, entry.polygon.gridHoles)) return true;
      }
    }
    return false;
  };
  if (!covered(center.cx, center.cy)) return false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (!covered(center.cx + (a[0] - center.cx) * 0.96, center.cy + (a[1] - center.cy) * 0.96)) return false;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    if (!covered(center.cx + (mx - center.cx) * 0.96, center.cy + (my - center.cy) * 0.96)) return false;
  }
  return true;
}

function findCompactBlob(
  zone: WZone,
  view: View,
  desired: number,
  step: number,
  others: readonly OtherInfo[],
  center: { cx: number; cy: number },
  fits: (ring: readonly GridPoint[]) => boolean,
): { ring: GridPoint[]; enclosed: boolean } | null {
  const base = blobRingAt(view, Math.round(center.cx), Math.round(center.cy), desired, step);
  if (base === null) return null;
  const radius = Math.max(base.rx, base.ry);
  const offsets = [0.35, 0.7, 1];
  const dirs = 8;
  const candidates: { cx: number; cy: number }[] = [{ cx: Math.round(center.cx), cy: Math.round(center.cy) }];
  for (const factor of offsets) {
    for (let d = 0; d < dirs; d++) {
      const angle = (Math.PI * 2 * d) / dirs;
      candidates.push({
        cx: Math.round(center.cx + Math.cos(angle) * factor * radius),
        cy: Math.round(center.cy + Math.sin(angle) * factor * radius),
      });
    }
  }
  for (const candidate of candidates) {
    if (candidate.cx === Math.round(center.cx) && candidate.cy === Math.round(center.cy)) {
      if (fits(base.ring) && blobOnLand(zone, base.ring, center, others) && ringOverlapsZone(base.ring, zone)) return { ring: base.ring, enclosed: true };
      continue;
    }
    const ring = blobRingAt(view, candidate.cx, candidate.cy, desired, step)?.ring;
    if (ring === undefined || ring.length < 3) continue;
    if (!fits(ring)) continue;
    const point = { cx: candidate.cx, cy: candidate.cy };
    if (blobOnLand(zone, ring, point, others) && ringOverlapsZone(ring, zone)) return { ring, enclosed: true };
  }
  return fits(base.ring) ? { ring: base.ring, enclosed: false } : null;
}

export interface GrowResult {
  grew: boolean;
  /** Outline rings (grid space) of the newly added blob, for cutting neighbours when it overlaps land. */
  outlines: GridPoint[][];
}

/**
 * Grows `zone` by adding one compact blob whose projected area reaches `targetPixels * safety`
 * around the zone's main cluster. Island zones first look for open water; coastal and landlocked zones
 * place the blob over their own land and neighbouring land when possible, and return its outline so
 * neighbours can lose exactly that piece.
 */
export function growZoneGeometry(
  zone: WZone,
  view: View,
  targetPixels: number,
  step: number,
  options: { onlyBelow?: boolean; force?: boolean; safety?: number; minFactor?: number; desiredPixels?: number; others?: readonly WZone[]; withinBounds?: (ring: readonly GridPoint[]) => boolean } = {},
): GrowResult {
  if (zone.polygons.length === 0) return { grew: false, outlines: [] };
  const safety = options.safety ?? GROW_SAFETY;
  const desired = options.desiredPixels ?? targetPixels * safety * Math.max(1, options.minFactor ?? 1);
  const clusters = polygonClusters(view, zone);
  const main = clusters[0];
  if (main === undefined) return { grew: false, outlines: [] };
  if (options.onlyBelow === true && main.area >= targetPixels * 0.95) return { grew: false, outlines: [] };
  const othersRaw = (options.others ?? []).filter((z) => z !== zone);
  const others = prepareOthers(othersRaw);
  const box = clusterBox(zone, main);
  if (box === null) return { grew: false, outlines: [] };
  const center = { cx: (box.west + box.east) / 2, cy: (box.south + box.north) / 2 };

  const island = others.length === 0 || !hasLandNeighbour(zone, others);
  const fits = options.withinBounds ?? ((): boolean => true);
  let ring = island ? tryOpenBlob(zone, view, desired, step, others, center, fits) : null;
  if (ring === null) ring = findCompactBlob(zone, view, desired, step, others, center, fits)?.ring ?? null;
  if (ring === null || !gridRingValid(ring)) return { grew: false, outlines: [] };
  const newPolygon: QPolygon = {
    gridOuter: ring,
    gridHoles: [],
    outer: gridToClosedLonLat(ring, step),
    holes: [],
  };
  zone.polygons.push(newPolygon);
  return { grew: true, outlines: [ring] };
}

/** Punches the grown blob outline rings out of every overlapping polygon of the other zones. */
export function punchNeighbours(
  zones: readonly WZone[],
  source: WZone,
  outlines: readonly (readonly GridPoint[])[],
  step: number,
  skip?: ReadonlySet<WZone>,
  skipPolygons?: ReadonlySet<QPolygon>,
): void {
  if (outlines.length === 0) return;
  const outlineBoxes = outlines.map((ring) => gridBox(ring)).map((box) => box!);
  for (const zone of zones) {
    if (zone === source || skip?.has(zone) === true) continue;
    for (const polygon of zone.polygons) {
      if (skipPolygons?.has(polygon) === true) continue;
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

function squareRing(cx: number, cy: number, side: number): GridPoint[] {
  const x0 = Math.round(cx - side / 2);
  const y0 = Math.round(cy - side / 2);
  return [
    [x0, y0],
    [x0 + side, y0],
    [x0 + side, y0 + side],
    [x0, y0 + side],
  ];
}

export interface GrowEntry {
  zone: WZone;
  view: View;
  /** Projected area in map pixels that this zone's compact blob should reach. */
  desired: number;
}

/** Side length (grid cells) of a square at (cx,cy) whose projected area reaches `desired` pixels. */
function squareSideFor(view: View, cx: number, cy: number, desired: number, step: number): number {
  const cellArea = Math.max(1e-9, gridRingProjectedArea(view, squareRing(cx, cy, 2), step) / 4);
  let side = Math.max(1, Math.ceil(Math.sqrt(desired / cellArea)));
  let guard = 0;
  while (gridRingProjectedArea(view, squareRing(cx, cy, side), step) < desired && guard++ < 2000) side++;
  return side;
}

/**
 * Lays out one disjoint square cell per entry on a square lattice, choosing the lattice phase
 * that keeps every cell as close as possible to its zone's real centre. Unlike a single grid
 * collapsed around the average, the lattice extends across scattered clusters (Caribbean/Pacific
 * islands), so an isolated island gets a cell at its own position and dense neighbours share
 * adjacent lattice cells. Cells keep their own requested pixel area and never overlap.
 */
function layoutCells(
  view: View,
  entries: readonly GrowEntry[],
  step: number,
  fits: (ring: readonly GridPoint[]) => boolean,
): { zone: WZone; ring: GridPoint[] }[] {
  const info: { entry: GrowEntry; cx: number; cy: number; side: number }[] = [];
  for (const entry of entries) {
    if (entry.zone.polygons.length === 0) continue;
    const main = polygonClusters(view, entry.zone)[0];
    const box = main === undefined ? null : clusterBox(entry.zone, main);
    if (box === null) continue;
    const cx = (box.west + box.east) / 2;
    const cy = (box.south + box.north) / 2;
    info.push({ entry, cx, cy, side: squareSideFor(view, cx, cy, entry.desired, step) });
  }
  if (info.length === 0) return [];
  const slot = info.reduce((max, item) => Math.max(max, item.side), 1);
  const n = info.length;
  const avgX = info.reduce((sum, item) => sum + item.cx, 0) / n;
  const avgY = info.reduce((sum, item) => sum + item.cy, 0) / n;
  // 8x8 lattice phases let a cell boundary pass between two close island centres (distance 0),
  // while most isolated centres keep a cell containing their real position.
  const phases = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
  const radius = Math.max(3, Math.ceil(Math.sqrt(n)) + 1);
  let best: { rings: { zone: WZone; ring: GridPoint[] }[]; maxD: number; sumD: number; spread: number } | null = null;
  const bboxDistance = (cx: number, cy: number, ring: GridPoint[]): number => {
    const box = gridBox(ring)!;
    const dx = Math.max(box.west - cx, 0, cx - box.east);
    const dy = Math.max(box.south - cy, 0, cy - box.north);
    return Math.hypot(dx, dy);
  };
  for (const phaseX of phases) {
    for (const phaseY of phases) {
      interface Pair {
        i: number;
        key: string;
        sx: number;
        sy: number;
        d: number;
        centre: number;
      }
      const pairs: Pair[] = [];
      for (let i = 0; i < n; i++) {
        const item = info[i]!;
        const col0 = Math.round((item.cx - avgX) / slot - phaseX);
        const row0 = Math.round((item.cy - avgY) / slot - phaseY);
        for (let dRow = -radius; dRow <= radius; dRow++) {
          for (let dCol = -radius; dCol <= radius; dCol++) {
            const col = col0 + dCol;
            const row = row0 + dRow;
            const sx = avgX + (col + phaseX) * slot;
            const sy = avgY + (row + phaseY) * slot;
            const ring = squareRing(sx, sy, item.side);
            if (!gridRingValid(ring)) continue;
            if (!fits(ring)) continue;
            const d = bboxDistance(item.cx, item.cy, ring);
            const centre = Math.hypot(item.cx - sx, item.cy - sy);
            pairs.push({ i, key: `${col},${row}`, sx, sy, d, centre });
          }
        }
      }
      pairs.sort((a, b) => a.d - b.d || a.centre - b.centre || a.i - b.i || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const assign = new Array<Pair | null>(n).fill(null);
      const taken = new Set<string>();
      let matched = 0;
      for (const pair of pairs) {
        if (assign[pair.i] !== null || taken.has(pair.key)) continue;
        assign[pair.i] = pair;
        taken.add(pair.key);
        matched++;
        if (matched === n) break;
      }
      if (matched !== n) continue;
      let maxD = 0;
      let sumD = 0;
      const rings: { zone: WZone; ring: GridPoint[] }[] = [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < n; i++) {
        const pair = assign[i]!;
        const item = info[i]!;
        const ring = squareRing(pair.sx, pair.sy, item.side);
        const d = bboxDistance(item.cx, item.cy, ring);
        if (d > maxD) maxD = d;
        sumD += d;
        const box = gridBox(ring)!;
        if (box.west < minX) minX = box.west; if (box.south < minY) minY = box.south;
        if (box.east > maxX) maxX = box.east; if (box.north > maxY) maxY = box.north;
        rings.push({ zone: item.entry.zone, ring });
      }
      const spread = (maxX - minX) * (maxY - minY);
      if (
        best === null || maxD < best.maxD - 1e-9 ||
        (Math.abs(maxD - best.maxD) <= 1e-9 && (sumD < best.sumD - 1e-9 ||
          (Math.abs(sumD - best.sumD) <= 1e-9 && spread < best.spread - 1e-9)))
      ) {
        best = { rings, maxD, sumD, spread };
      }
    }
  }
  return best?.rings ?? [];
}

function ringsConflict(a: readonly GridPoint[], b: readonly GridPoint[]): boolean {
  const boxA = gridBox(a);
  const boxB = gridBox(b);
  if (boxA === null || boxB === null) return false;
  if (boxesGap(boxA, boxB) >= 1) return false;
  const ringPolygon = (ring: readonly GridPoint[]): QPolygon => ({
    gridOuter: ring.map(([x, y]) => [x, y] as GridPoint),
    gridHoles: [],
    outer: [],
    holes: [],
  });
  return ringOverlapsPolygon(a, ringPolygon(b)) || ringOverlapsPolygon(b, ringPolygon(a));
}

interface PlacedBlob {
  entry: GrowEntry;
  ring: GridPoint[];
}

function addPolygon(zone: WZone, ring: GridPoint[], step: number): QPolygon {
  const polygon: QPolygon = {
    gridOuter: ring,
    gridHoles: [],
    outer: gridToClosedLonLat(ring, step),
    holes: [],
  };
  zone.polygons.push(polygon);
  return polygon;
}

/**
 * Grows every listed zone from the current (pristine) geometry. Each zone is probed alone first
 * (islands get an open-sea blob, land zones a compact blob at their own place and punch their
 * outline out of neighbours). Zones whose individual blobs would overlap or touch form connected
 * clusters; only those clusters are packed into disjoint cells around their common centre, so
 * isolated microstates keep their own spot. Packed cells never punch each other.
 */
export function growZonesPacked(
  zones: readonly WZone[],
  entries: readonly GrowEntry[],
  step: number,
  options: { withinBounds?: (view: View, ring: readonly GridPoint[]) => boolean } = {},
): boolean {
  const byView = new Map<View, GrowEntry[]>();
  for (const entry of entries) {
    const list = byView.get(entry.view);
    if (list === undefined) byView.set(entry.view, [entry]);
    else list.push(entry);
  }
  let anyGrew = false;
  for (const [view, group] of byView) {
    const fits = (ring: readonly GridPoint[]): boolean => options.withinBounds?.(view, ring) ?? true;
    // Probe each zone at its own place without mutating the scene.
    const placed: PlacedBlob[] = [];
    for (const entry of group) {
      const probe: WZone = { ...entry.zone, polygons: entry.zone.polygons.slice() };
      const result = growZoneGeometry(probe, view, Math.max(1, entry.desired), step, {
        force: true,
        desiredPixels: entry.desired,
        others: zones,
        withinBounds: fits,
      });
      if (result.grew && result.outlines.length > 0) placed.push({ entry, ring: result.outlines[0]! });
    }
    type BlobChoice = { entry: GrowEntry; ring: GridPoint[]; cell: boolean };
    let finalBlobs: BlobChoice[] = [];
    const packAll = (): void => {
      const cells = layoutCells(view, group, step, fits);
      if (cells.length === group.length) {
        finalBlobs = group.map((entry, i) => ({ entry, ring: cells[i]!.ring, cell: true }));
      } else {
        finalBlobs = placed.map((item) => ({ entry: item.entry, ring: item.ring, cell: false }));
      }
    };
    if (placed.length === group.length && placed.length > 0) {
      // Connected components of clashing individual blobs.
      const parent = placed.map((_, index) => index);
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
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          if (ringsConflict(placed[i]!.ring, placed[j]!.ring)) parent[find(i)] = find(j);
        }
      }
      const groups = new Map<number, PlacedBlob[]>();
      for (let i = 0; i < placed.length; i++) {
        const root = find(i);
        const list = groups.get(root);
        if (list === undefined) groups.set(root, [placed[i]!]);
        else list.push(placed[i]!);
      }
      const components = [...groups.values()].sort((a, b) => a[0]!.entry.zone.key.localeCompare(b[0]!.entry.zone.key));
      const componentOf = new Map<GrowEntry, number>();
      let usable = true;
      for (let ci = 0; ci < components.length && usable; ci++) {
        const component = components[ci]!;
        if (component.length === 1) {
          finalBlobs.push({ entry: component[0]!.entry, ring: component[0]!.ring, cell: false });
          componentOf.set(component[0]!.entry, -1);
          continue;
        }
        const cells = layoutCells(view, component.map((item) => item.entry), step, fits);
        if (cells.length !== component.length) {
          usable = false;
          break;
        }
        for (let k = 0; k < cells.length; k++) {
          finalBlobs.push({ entry: component[k]!.entry, ring: cells[k]!.ring, cell: true });
          componentOf.set(component[k]!.entry, ci);
        }
      }
      // A packed cell must not cover another component's blob or another component's cell.
      if (usable) {
        for (let i = 0; i < finalBlobs.length && usable; i++) {
          const a = finalBlobs[i]!;
          for (let j = i + 1; j < finalBlobs.length; j++) {
            const b = finalBlobs[j]!;
            if (!a.cell && !b.cell) continue;
            if (a.cell && b.cell && componentOf.get(a.entry) === componentOf.get(b.entry)) continue;
            if (ringsConflict(a.ring, b.ring)) {
              usable = false;
              break;
            }
          }
        }
      }
      if (!usable) {
        finalBlobs = [];
        packAll();
      }
    } else if (group.length > 0) {
      packAll();
    }
    if (finalBlobs.length > 0) {
      const cellPolygons = new Set<QPolygon>();
      for (const blob of finalBlobs) {
        const polygon = addPolygon(blob.entry.zone, blob.ring, step);
        if (blob.cell) cellPolygons.add(polygon);
      }
      // Punch every blob outline from other polygons, but never from a packed cell (cells may touch).
      for (const blob of finalBlobs) {
        punchNeighbours(zones, blob.entry.zone, [blob.ring], step, undefined, cellPolygons);
      }
      anyGrew = true;
    }
  }
  return anyGrew;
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

/** Grows several zones against one view, then cuts every blob outline out of the remaining zones. */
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
