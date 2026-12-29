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
  /**
   * Country maps with a conversion minimum piece size above the planning threshold: a seed whose water
   * body is smaller than this is moved into a large water body instead, keeping the sea count (and
   * therefore the map's sea plan) intact while every seed's territory meets the minimum.
   */
  minSeedPieceSize?: number;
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
    seeds.push({ name: `Mar ${seedCount}`, nameEn: `Sea ${seedCount}`, lon, lat });
  };
  const verifySeed = (sea: SeaEntry, expectedInset: number): boolean => {
    const located = locateSeed(views, sea.lon, sea.lat);
    if (located === null) return false;
    if (expectedInset > 0) return located.view.kind === 'inset' && (located.view as InsetView).index === expectedInset - 1;
    return located.view.kind === 'main';
  };
  const minSeedPieceSize = input.minSeedPieceSize ?? 0;
  interface ComponentPool {
    pixels: Int32Array;
    view: View;
    offsetX: number;
    offsetY: number;
  }
  const deferred = new Map<number, number>();
  const pools = new Map<number, ComponentPool[]>();
  const anchors = new Map<number, number[]>();
  const addPool = (scope: number, pool: ComponentPool): void => {
    if (minSeedPieceSize <= 0 || pool.pixels.length < minSeedPieceSize) return;
    const list = pools.get(scope);
    if (list === undefined) pools.set(scope, [pool]);
    else list.push(pool);
  };
  const addAnchor = (scope: number, pixel: number): void => {
    const list = anchors.get(scope);
    if (list === undefined) anchors.set(scope, [pixel]);
    else list.push(pixel);
  };
  /** Try a few candidate pixels of a component until locateSeed maps the coordinate back to the intended view. */
  const seedFromComponent = (pixels: Int32Array, count: number, expectedInset: number, view: View, offsetX: number, offsetY: number): { lon: number; lat: number; pixel: number } | null => {
    if (count <= 0) return null;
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
    const clearance = (p: number, radius: number): boolean => {
      const x = p % width;
      const y = Math.floor(p / width);
      if (x < radius || y < radius || x + radius >= width || y + radius >= width) return false;
      for (let dy = -radius; dy <= radius; dy++) {
        const row = (y + dy) * width;
        for (let dx = -radius; dx <= radius; dx++) {
          if (raster[row + x + dx] !== WATER) return false;
        }
      }
      return true;
    };
    const accept = (p: number): { lon: number; lat: number; pixel: number } | null => {
      const x = p % width;
      const y = Math.floor(p / width);
      const [lon, lat] = pixelToLonLat(view, width, x - offsetX + 0.5, y - offsetY + 0.5);
      const sea = { name: `Mar ${seedCount + 1}`, lon, lat };
      return verifySeed(sea, expectedInset) ? { lon, lat, pixel: p } : null;
    };
    if (minSeedPieceSize > 0) {
      // Countries grow tiny islands after the sea plan: keep the seed in open water far enough
      // from every coast that its basin meets the minimum and a grown island cannot cover it.
      const widest = Math.max(5, Math.ceil(Math.sqrt(minSeedPieceSize)));
      const radii = [widest, 3, 1, 0];
      const stride = Math.max(1, Math.floor(count / 200000));
      for (const radius of radii) {
        for (const k of probeIndexes) {
          const p = pixels[k]!;
          if (radius > 0 && !clearance(p, radius)) continue;
          const seed = accept(p);
          if (seed !== null) return seed;
        }
        for (let k = 0; k < count; k += stride) {
          const p = pixels[k]!;
          if (radius > 0 && !clearance(p, radius)) continue;
          const seed = accept(p);
          if (seed !== null) return seed;
        }
      }
      return null;
    }
    for (const k of probeIndexes) {
      const seed = accept(pixels[k]!);
      if (seed !== null) return seed;
    }
    return null;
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
    const seed = seedFromComponent(probe, tail, 0, views.main, 0, 0);
    if (seed === null) continue;
    if (minSeedPieceSize > 0 && tail < minSeedPieceSize) {
      deferred.set(0, (deferred.get(0) ?? 0) + 1);
      continue;
    }
    addSeed(seed.lon, seed.lat);
    if (minSeedPieceSize > 0) {
      addAnchor(0, seed.pixel);
      addPool(0, { pixels: probe.slice(0, tail), view: views.main, offsetX: 0, offsetY: 0 });
    }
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
    const seed = seedFromComponent(insetProbe, bestCount, inset.index + 1, inset, rx, ry);
    if (seed === null) continue;
    if (minSeedPieceSize > 0 && bestCount < minSeedPieceSize) {
      const scope = inset.index + 1;
      deferred.set(scope, (deferred.get(scope) ?? 0) + 1);
      continue;
    }
    addSeed(seed.lon, seed.lat);
    if (minSeedPieceSize > 0) {
      const scope = inset.index + 1;
      addAnchor(scope, seed.pixel);
      addPool(scope, { pixels: Int32Array.from(insetProbe.subarray(0, bestCount)), view: inset, offsetX: rx, offsetY: ry });
    }
  }

  if (minSeedPieceSize > 0 && deferred.size > 0) {
    // A water body smaller than the conversion minimum cannot hold a sea zone on its own: move its seed
    // into a large water body of the same view, far enough from other sources that its basin still
    // holds a readable square of water around the seed.
    const radius = Math.max(6, Math.ceil((Math.sqrt(minSeedPieceSize) - 1) / 2));
    const separation = 4 * radius + 2;
    for (const scope of [...deferred.keys()].sort((a, b) => a - b)) {
      let remaining = deferred.get(scope)!;
      const inset = scope === 0 ? null : views.insets[scope - 1] ?? null;
      const view = inset === null ? views.main : inset;
      const rect = inset === null ? { x: 0, y: 0, w: width, h: width } : inset.rect;
      const x0 = Math.max(0, rect.x);
      const y0 = Math.max(0, rect.y);
      const x1 = Math.min(width, rect.x + rect.w);
      const y1 = Math.min(width, rect.y + rect.h);
      const taken = anchors.get(scope) ?? [];
      const takenXY: [number, number][] = taken.map((p) => [p % width, Math.floor(p / width)]);
      const scopePools = [...(pools.get(scope) ?? [])].sort((a, b) => b.pixels.length - a.pixels.length);
      for (const pool of scopePools) {
        if (remaining <= 0) break;
        const strides = [Math.max(1, Math.floor(pool.pixels.length / 200000)), 1];
        for (const stride of strides) {
          if (remaining <= 0) break;
          for (let k = 0; k < pool.pixels.length && remaining > 0; k += stride) {
            const p = pool.pixels[k]!;
            const x = p % width;
            const y = Math.floor(p / width);
            if (takenXY.some(([ax, ay]) => (x - ax) * (x - ax) + (y - ay) * (y - ay) < separation * separation)) continue;
            let interior = true;
            for (let dy = -radius; dy <= radius && interior; dy++) {
              const yy = y + dy;
              if (yy < y0 || yy >= y1) {
                interior = false;
                break;
              }
              const row = yy * width;
              for (let dx = -radius; dx <= radius; dx++) {
                const xx = x + dx;
                if (xx < x0 || xx >= x1 || raster[row + xx] !== WATER) {
                  interior = false;
                  break;
                }
              }
            }
            if (!interior) continue;
            const [lon, lat] = pixelToLonLat(view, width, x - pool.offsetX + 0.5, y - pool.offsetY + 0.5);
            if (!verifySeed({ name: '', lon, lat }, scope)) continue;
            addSeed(lon, lat);
            taken.push(p);
            takenXY.push([x, y]);
            remaining--;
          }
        }
      }
    }
  }

  return { ok: true, seeds };
}
