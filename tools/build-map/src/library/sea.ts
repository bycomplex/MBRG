// Spec 052 map library: automatic sea seeds for a map. Rasterises the selected land plus the shared grey
// context land with the importer's own views/rasterizer, finds each water body and places a seed in the
// open ocean, in every enclosed sea or lake large enough, and in every inset's own water. Unseeded tiny
// enclosed waters stay lakes (the importer's enclosedReach = 1 rule). Pure and deterministic.

import { WATER } from '../core/rasterize';
import { unproject } from '../core/projection';
import type { SourcePolygon } from '../core/types';
import type { Filter, Params, SeaEntry } from '../importer/curation';
import { closeContextGaps, defaultContextGap } from '../importer/context-gap';
import { composePixels } from '../importer/pixels';
import { buildViews, locateSeed, type InsetView, type View, type ViewSet } from '../importer/views';
import type { Unit } from '../importer/units';

export type ContextPolygons = readonly (readonly SourcePolygon[])[];

export interface AutoSeaInput {
  selected: readonly Unit[];
  other: readonly Unit[];
  context: ContextPolygons;
  params: Params;
  insets: readonly { select: Filter[]; at: [number, number]; scale?: number }[];
  /** Historical maps: seed every water body touching selected land, even if it only touches one faction and no border. */
  seedSingleLand?: boolean;
}

export type AutoSeaOutcome = { ok: true; seeds: SeaEntry[] } | { ok: false; error: string };

function pixelToLonLat(view: View, side: number, u: number, v: number): [number, number] {
  const pixel = view.frame.side / side;
  const px = view.frame.west + u * pixel;
  const py = view.frame.north - v * pixel;
  const [lon, lat] = unproject({ lon0: view.lon0, lat0: view.lat0 }, px, py);
  return [lon, lat];
}

/**
 * Chooses seed coordinates for the water bodies of a map. Returns an empty list when there is no water
 * (a landlocked country with context land filling the frame) or when the projection is not `laea`.
 */
export function planAutoSea(input: AutoSeaInput): AutoSeaOutcome {
  const { params, insets, selected, other, context } = input;
  if (params.projection !== 'laea') return { ok: true, seeds: [] };
  if (selected.length === 0) return { ok: true, seeds: [] };
  const others = [
    ...context.map((polygons, feature) => ({ origin: { file: 'context.geojson', feature }, polygons })),
    ...other.map((unit) => ({ origin: { unit: unit.key }, polygons: unit.polygons })),
  ];
  const built = buildViews({ selected, others, params, insets });
  if (!built.ok) return { ok: false, error: `views:${built.errors.map((e) => e.kind).join(',')}` };
  const views: ViewSet = built.value;
  const composed = composePixels({
    views,
    land: selected.map((unit, i) => ({ value: i + 1, units: [unit] })),
    seas: [],
    context,
    other,
  });
  if (!composed.ok) return { ok: false, error: `composition:${composed.errors.map((e) => e.kind).join(',')}` };
  const raster = composed.value;
  const width = params.side;
  const total = width * width;
  // The importer closes thin coastal channels between selected land and other land before sea seeding, so plan
  // seeds only from the water that remains after that rule (FR-602).
  const pixelKm = (views.main.frame.side / width) * 6371;
  const contextGap = params.contextGap ?? defaultContextGap(pixelKm);
  closeContextGaps(width, raster, contextGap, (value) => value >= 1 && value <= selected.length);
  const insetIndex = new Int8Array(total);
  views.insets.forEach((inset, i) => {
    const { x, y, w, h } = inset.rect;
    for (let row = Math.max(0, y); row < Math.min(width, y + h); row++) {
      const from = row * width + Math.max(0, x);
      const to = row * width + Math.min(width, x + w);
      if (to > from) insetIndex.fill(i + 1, from, to);
    }
  });

  // Connected pieces of the selected land, by territory value: a piece smaller than minPieceSize is removed by
  // cleanup later, so it cannot be the contact that keeps a sea basin connected to the map.
  const landComp = new Int32Array(total).fill(-1);
  const compSize: number[] = [];
  const queue = new Int32Array(total);
  let landComps = 0;
  for (let i = 0; i < total; i++) {
    const v = raster[i]!;
    if (v === WATER || v === 0 || landComp[i] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    landComp[i] = landComps;
    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      const tryVisit = (q: number): void => {
        if (raster[q] !== v || landComp[q] !== -1) return;
        landComp[q] = landComps;
        queue[tail++] = q;
      };
      if (p >= width) tryVisit(p - width);
      if (p + width < total) tryVisit(p + width);
      if (x > 0) tryVisit(p - 1);
      if (x < width - 1) tryVisit(p + 1);
    }
    compSize.push(tail);
    landComps++;
  }

  const seeds: SeaEntry[] = [];
  let seedCount = 0;
  const addSeed = (lon: number, lat: number): void => {
    seedCount++;
    seeds.push({ name: `Mar ${seedCount}`, lon, lat });
  };
  const verifySeed = (sea: SeaEntry, expectedInset: number): boolean => {
    const located = locateSeed(views, sea.lon, sea.lat);
    if (located === null) return false;
    if (expectedInset > 0) return located.view.kind === 'inset' && (located.view as InsetView).index === expectedInset - 1;
    return located.view.kind === 'main';
  };
  /** Try a few candidate pixels of a component until locateSeed maps the coordinate back to the intended view. */
  const seedFromComponent = (pixels: Int32Array, count: number, expectedInset: number, view: View, offsetX: number, offsetY: number): boolean => {
    if (count <= 0) return false;
    let sumX = 0;
    let sumY = 0;
    for (let k = 0; k < count; k++) {
      const p = pixels[k]!;
      sumX += p % width;
      sumY += Math.floor(p / width);
    }
    const cx = sumX / count;
    const cy = sumY / count;
    // Candidate pixels sorted implicitly: probe the pixel nearest the centroid, then a few spread ones.
    const probeIndexes: number[] = [];
    let bestI = 0;
    let bestD = Infinity;
    for (let k = 0; k < count; k++) {
      const p = pixels[k]!;
      const x = p % width;
      const y = Math.floor(p / width);
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bestD) {
        bestD = d;
        bestI = k;
      }
    }
    probeIndexes.push(bestI);
    for (const frac of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      probeIndexes.push(Math.min(count - 1, Math.max(0, Math.round(frac * (count - 1)))));
    }
    for (const k of probeIndexes) {
      const p = pixels[k]!;
      const x = p % width;
      const y = Math.floor(p / width);
      const [lon, lat] = pixelToLonLat(view, width, x - offsetX + 0.5, y - offsetY + 0.5);
      const sea = { name: `Mar ${seedCount + 1}`, lon, lat };
      if (verifySeed(sea, expectedInset)) {
        addSeed(lon, lat);
        return true;
      }
    }
    return false;
  };

  // Main view water: pixels outside every inset rectangle.
  const visited = new Uint8Array(total);
  const landNeighbours = new Set<number>();
  const probe = new Int32Array(total);
  for (let start = 0; start < total; start++) {
    if (raster[start] !== WATER || insetIndex[start] !== 0 || visited[start] === 1) continue;
    let head = 0;
    let tail = 0;
    probe[tail++] = start;
    visited[start] = 1;
    let touchesBorder = false;
    landNeighbours.clear();
    while (head < tail) {
      const p = probe[head++]!;
      const x = p % width;
      const y = Math.floor(p / width);
      if (x === 0 || y === 0 || x === width - 1 || y === width - 1) touchesBorder = true;
      const visit = (q: number): void => {
        const v = raster[q]!;
        if (v !== WATER || insetIndex[q] !== 0) {
          if (v !== WATER && v !== 0) {
            const comp = landComp[q]!;
            if (comp >= 0 && compSize[comp]! >= params.minPieceSize) landNeighbours.add(comp);
          }
          return;
        }
        if (visited[q] === 1) return;
        visited[q] = 1;
        probe[tail++] = q;
      };
      if (p >= width) visit(p - width);
      if (p + width < total) visit(p + width);
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
    }
    // A water body is seeded only when it touches selected land at least once (open ocean at the border, or a sea
    // between selected lands). Water in a frame corner cut off by grey context land alone is left as background.
    // Historical maps also seed enclosed water that touches only one selected land (Marmara, Azov, lakes on a coast).
    const shouldSeed = landNeighbours.size >= 1 && (input.seedSingleLand === true || touchesBorder || landNeighbours.size >= 2);
    if (!shouldSeed) continue;
    if (tail < params.minPieceSize) continue;
    seedFromComponent(probe, tail, 0, views.main, 0, 0);
  }

  // Every inset with water gets its own sea (the largest water piece of the inset); this seals its rectangle.
  const insetProbe = new Int32Array(total);
  for (const inset of views.insets) {
    const { x: rx, y: ry, w: rw, h: rh } = inset.rect;
    const x0 = Math.max(0, rx);
    const y0 = Math.max(0, ry);
    const x1 = Math.min(width, rx + rw);
    const y1 = Math.min(width, ry + rh);
    if (x1 <= x0 || y1 <= y0) continue;
    let bestCount = 0;
    // Label water components restricted to this inset rectangle and keep the largest.
    const localSeen = new Uint8Array((x1 - x0) * (y1 - y0));
    const localQueue = new Int32Array((x1 - x0) * (y1 - y0));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const li = (y - y0) * (x1 - x0) + (x - x0);
        if (localSeen[li] === 1) continue;
        const p = y * width + x;
        if (raster[p] !== WATER) {
          localSeen[li] = 1;
          continue;
        }
        let head = 0;
        let tail = 0;
        localQueue[tail++] = p;
        localSeen[li] = 1;
        while (head < tail) {
          const q = localQueue[head++]!;
          const qx = q % width;
          const qy = Math.floor(q / width);
          const tryVisit = (nx: number, ny: number): void => {
            if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) return;
            const nli = (ny - y0) * (x1 - x0) + (nx - x0);
            if (localSeen[nli] === 1) return;
            localSeen[nli] = 1;
            const np = ny * width + nx;
            if (raster[np] !== WATER) return;
            localQueue[tail++] = np;
          };
          if (qx > x0) tryVisit(qx - 1, qy);
          if (qx < x1 - 1) tryVisit(qx + 1, qy);
          if (qy > y0) tryVisit(qx, qy - 1);
          if (qy < y1 - 1) tryVisit(qx, qy + 1);
        }
        if (tail > bestCount) {
          bestCount = tail;
          // copy component pixels into insetProbe
          for (let k = 0; k < tail; k++) insetProbe[k] = localQueue[k]!;
        }
      }
    }
    if (bestCount < params.minPieceSize) continue;
    seedFromComponent(insetProbe, bestCount, inset.index + 1, inset, rx, ry);
  }

  return { ok: true, seeds };
}
