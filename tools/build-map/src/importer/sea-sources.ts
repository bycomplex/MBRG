import type { Result } from '@mbrg/shared';
import { SEED_KIND_ORDER } from '../core/errors';
import { WATER } from '../core/rasterize';
import type { EnclosedSet } from '../core/sea';
import type { SeedError } from '../core/types';
import { locateSeed, type ViewSet } from './views';

/** The sea-zone seeds of the curation can fail like 003b's seeds do, but there is no `no-sea-seeds`: zero zones are allowed. */
export type SeaSeedError = Exclude<SeedError, { kind: 'no-sea-seeds' }>;

/** A seed of the curation (FR-598): its name and where it lies. */
export interface Seed {
  name: string;
  lon: number;
  lat: number;
}

/**
 * One sea zone, in the FR-605 order (sea territories in code-unit order of key, then seeds in list order). The pixels
 * of a sea territory's units already carry its `id` in the raster (the pixel step rasterized them as the last layers);
 * a seed zone brings its seed pixel.
 */
export interface SeaZone {
  id: number;
  seed?: Seed;
}

/** A 4-connected group of water pixels that no source reaches through water (003c), as pixel indexes in row-major order of discovery. */
export interface WaterSet {
  pixels: number[];
}

/** What the sea pass takes. */
export interface SeaInput {
  views: ViewSet;
  /** The composed raster: water is `WATER`, a sea territory's pixels already carry its zone id. Consumed (updated in place). */
  pixels: Uint32Array;
  zones: readonly SeaZone[];
  /**
   * Called with the enclosed sets, in row-major order of their first pixel, after they are isolated and before any zone
   * is assigned (FR-603: the gap fill of T2.8). It returns the sets that remain; it may turn the pixels of the sets it
   * removes into land.
   */
  between?: (sets: WaterSet[], pixels: Uint32Array) => WaterSet[];
  /** FR-603: the farthest an enclosed set looks for a zone, in pixels (absent or 0: no limit). */
  enclosedReach?: number;
}

/** FR-603: an enclosed water set with no zone within the reach, made other land: its pixel count and its first pixel in row-major order. */
export interface LakeSet {
  pixels: number;
  x: number;
  y: number;
}

/** The outcome of the sea pass: the raster with no water left, the enclosed sets that joined a zone and the ones that became lakes. */
export interface SeaResult {
  pixels: Uint32Array;
  enclosed: EnclosedSet[];
  lakes: LakeSet[];
}

/** FR-603: the kilometres an enclosed water set may be from a zone and still join it, unless the curation says otherwise. */
export const ENCLOSED_REACH_KM = 250;

/** FR-603: the default reach of an enclosed set at a map's pixel size (kilometres a side), in whole pixels, at least one. */
export function defaultEnclosedReach(pixelKm: number): number {
  return Math.max(1, Math.round(ENCLOSED_REACH_KM / pixelKm));
}

/**
 * FR-598: locates the pixel of every seed by the composed rule of FR-601 (the first inset whose projection holds it,
 * else the main projection) and checks it against the pre-sea raster, which is water: a pixel that holds `WATER` or
 * the pixels of a sea territory's zone. Errors come in `SEED_KIND_ORDER` and then by the first seed named, as 003b
 * does: `seed-outside-frame`, `seed-not-water`, `duplicate-seed-pixel` (`seed` and `seeds` are positions in the seed
 * list). A seed zone gets its pixel only when no earlier zone claimed it.
 */
export function locateSeeds(views: ViewSet, pixels: Uint32Array, zones: readonly SeaZone[]): Result<Map<number, number>, SeaSeedError> {
  const zoneIds = new Set(zones.map((zone) => zone.id));
  const errors: SeaSeedError[] = [];
  const located = new Map<number, number>();
  const shared = new Map<number, number[]>();
  const sharedAt = new Map<number, { x: number; y: number }>();
  let seedIndex = 0;
  zones.forEach((zone, z) => {
    const seed = zone.seed;
    if (seed === undefined) return;
    const index = seedIndex++;
    const at = locateSeed(views, seed.lon, seed.lat);
    if (at === null) {
      errors.push({ kind: 'seed-outside-frame', seed: index, name: seed.name });
      return;
    }
    const pixel = at.y * views.width + at.x;
    const value = pixels[pixel]!;
    if (value !== WATER && !zoneIds.has(value)) errors.push({ kind: 'seed-not-water', seed: index, name: seed.name });
    located.set(z, pixel);
    const group = shared.get(pixel);
    if (group) group.push(index);
    else {
      shared.set(pixel, [index]);
      sharedAt.set(pixel, { x: at.x, y: at.y });
    }
  });
  for (const [pixel, group] of shared) {
    if (group.length > 1) errors.push({ kind: 'duplicate-seed-pixel', seeds: group, x: sharedAt.get(pixel)!.x, y: sharedAt.get(pixel)!.y });
  }
  if (errors.length > 0) {
    const rank = (e: SeaSeedError): number => SEED_KIND_ORDER.indexOf(e.kind);
    // the sort is stable and every kind is found in the order of the seed list: by kind, then by the first seed named
    errors.sort((a, b) => rank(a) - rank(b));
    return { ok: false, errors };
  }
  return { ok: true, value: located };
}

/** The pixels that are sources, and the index in the zone list of the zone each belongs to. */
interface Sources {
  pixel: number[];
  zone: number[];
}

/** Every pixel that carries the id of a zone is a source of it (a sea territory's pixels and the seed pixels claimed). */
function sourcesOf(pixels: Uint32Array, zones: readonly SeaZone[]): Sources {
  const index = new Map<number, number>();
  zones.forEach((zone, z) => index.set(zone.id, z));
  const sources: Sources = { pixel: [], zone: [] };
  if (zones.length === 0) return sources;
  let low = Infinity;
  let high = -Infinity;
  for (const zone of zones) {
    if (zone.id < low) low = zone.id;
    if (zone.id > high) high = zone.id;
  }
  for (let i = 0; i < pixels.length; i++) {
    const value = pixels[i]!;
    if (value < low || value > high) continue;
    const z = index.get(value);
    if (z !== undefined) {
      sources.pixel.push(i);
      sources.zone.push(z);
    }
  }
  return sources;
}

/** A pixel rectangle of the image (an inset's place). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * FR-601: the sealed insets. An inset rectangle that holds at least one source pixel (a seed or a sea unit of its own) is a
 * sea apart: its water is reached only from the sources inside it, and the water outside never flows in, so the main
 * map's zones cannot claim the sea around an island group by being nearer to its edge. Returns the rectangle index of every
 * pixel (-1 outside the sealed ones), or undefined when no rectangle is sealed. A rectangle without a source keeps joining
 * the zone that reaches it through the main water.
 */
function sealedRegions(width: number, rects: readonly Rect[], sourcePixels: readonly number[]): Int8Array | undefined {
  const sealed = rects.filter((r) => sourcePixels.some((p) => p % width >= r.x && p % width < r.x + r.w && Math.floor(p / width) >= r.y && Math.floor(p / width) < r.y + r.h));
  if (sealed.length === 0) return undefined;
  const regionOf = new Int8Array(width * width).fill(-1);
  sealed.forEach((r, i) => {
    for (let y = r.y; y < r.y + r.h; y++) regionOf.fill(i, y * width + r.x, y * width + r.x + r.w);
  });
  return regionOf;
}

/**
 * 003c, before any zone is assigned: the water no source reaches through 4-adjacent water. One pass labels the water
 * reachable from the sources, one visit per pixel; every remaining group of water pixels is one set, in row-major order of
 * its first pixel.
 */
export function isolateEnclosed(width: number, pixels: Uint32Array, sourcePixels: readonly number[], regionOf?: Int8Array): WaterSet[] {
  const total = width * width;
  const reached = new Uint8Array(total);
  const stack: number[] = [];
  for (const p of sourcePixels) {
    reached[p] = 1;
    stack.push(p);
  }
  const toward = (from: number, to: number): void => {
    if (pixels[to] === WATER && reached[to] === 0 && (regionOf === undefined || regionOf[from] === regionOf[to])) {
      reached[to] = 1;
      stack.push(to);
    }
  };
  while (stack.length > 0) {
    const p = stack.pop()!;
    const x = p % width;
    if (p >= width) toward(p, p - width);
    if (p + width < total) toward(p, p + width);
    if (x > 0) toward(p, p - 1);
    if (x < width - 1) toward(p, p + 1);
  }
  const sets: WaterSet[] = [];
  for (let start = 0; start < total; start++) {
    if (pixels[start] !== WATER || reached[start] === 1) continue;
    const set = [start];
    reached[start] = 1;
    for (let head = 0; head < set.length; head++) {
      const p = set[head]!;
      const x = p % width;
      const visit = (q: number): void => {
        if (pixels[q] === WATER && reached[q] === 0 && (regionOf === undefined || regionOf[p] === regionOf[q])) {
          reached[q] = 1;
          set.push(q);
        }
      };
      if (p >= width) visit(p - width);
      if (p + width < total) visit(p + width);
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
    }
    sets.push({ pixels: set });
  }
  return sets;
}

/** The nearest labelled pixel of a water set: its squared distance between pixel centres and the zone it belongs to. */
interface Nearest {
  d2: number;
  zone: number;
}

/** A column with no labelled pixel (a vertical distance never reaches it: an image side is at most 16,384). */
const NONE = 0xffff;

/**
 * For each set, the smallest squared distance from one of its pixels to a labelled pixel (`label` >= 0: a zone index),
 * and among the labelled pixels at that distance the first zone in order. An exact Euclidean distance transform in two
 * passes (columns, then the lower envelope of parabolas along the rows that hold a set pixel), so the cost grows with
 * the pixels of the image and not with how far a set is from its zone. `d2` is Infinity when nothing is labelled.
 */
function nearestZones(width: number, label: Int32Array, sets: readonly WaterSet[]): Nearest[] {
  const total = label.length;
  const height = total / width;
  const setOf = new Int32Array(total).fill(-1);
  const wanted = new Uint8Array(height);
  const best: Nearest[] = sets.map((set, s) => {
    for (const p of set.pixels) {
      setOf[p] = s;
      wanted[(p - (p % width)) / width] = 1;
    }
    return { d2: Infinity, zone: -1 };
  });

  // columns: the vertical distance to the nearest labelled pixel above or below, and its zone (the first one on a tie)
  const down = new Uint16Array(total).fill(NONE);
  const owner = new Uint16Array(total);
  for (let x = 0; x < width; x++) {
    let distance = NONE;
    let zone = 0;
    for (let p = x; p < total; p += width) {
      if (label[p]! >= 0) {
        distance = 0;
        zone = label[p]!;
      } else if (distance !== NONE) distance++;
      down[p] = distance;
      owner[p] = zone;
    }
    distance = NONE;
    for (let p = x + (height - 1) * width; p >= 0; p -= width) {
      if (label[p]! >= 0) {
        distance = 0;
        zone = label[p]!;
      } else if (distance !== NONE) distance++;
      if (distance < down[p]! || (distance === down[p]! && distance !== NONE && zone < owner[p]!)) {
        down[p] = distance;
        owner[p] = zone;
      }
    }
  }

  // rows: the parabola (x - at)^2 + lift[k] of column at = column[k] is the lowest from from[k] to from[k + 1]
  const column = new Int32Array(width);
  const lift = new Int32Array(width);
  const from = new Float64Array(width + 1);
  for (let y = 0; y < height; y++) {
    if (wanted[y] === 0) continue;
    const row = y * width;
    let top = -1;
    for (let u = 0; u < width; u++) {
      const g = down[row + u]!;
      if (g === NONE) continue;
      const f = g * g;
      let start = -Infinity;
      while (top >= 0) {
        const i = column[top]!;
        start = (f + u * u - lift[top]! - i * i) / (2 * (u - i));
        // strictly: a parabola that is lowest at one point only still counts for the tie at that point
        if (start >= from[top]!) break;
        top--;
      }
      top++;
      column[top] = u;
      lift[top] = f;
      from[top] = top === 0 ? -Infinity : start;
    }
    if (top < 0) continue;
    from[top + 1] = Infinity;
    let k = 0;
    for (let x = 0; x < width; x++) {
      while (from[k + 1]! < x) k++;
      const s = setOf[row + x]!;
      if (s === -1) continue;
      const found = best[s]!;
      for (let j = k; j <= top && from[j]! <= x; j++) {
        const i = column[j]!;
        const d2 = (x - i) * (x - i) + lift[j]!;
        const zone = owner[row + i]!;
        if (d2 < found.d2 || (d2 === found.d2 && zone < found.zone)) {
          found.d2 = d2;
          found.zone = zone;
        }
      }
    }
  }
  return best;
}

/**
 * FR-598, 003c FR-162: the water pass. Sources are the pixels that carry a zone id. `between` may take the small
 * enclosed sets away first (the gap fill). Every other water pixel goes, by a multi-source breadth-first search through
 * water, to the zone reached in the fewest 4-adjacent steps, a tie to the zone first in the FR-605 order; each
 * remaining enclosed set joins, whole, the zone with the nearest source or reached pixel by squared distance between
 * pixel centres (ties to the first zone in order), provided that distance is at most `enclosedReach` pixels when that
 * is given (FR-603: a set with no zone in reach is a lake, background like other land, and listed in `lakes`).
 * With no zone at all every water pixel becomes background (0).
 */
export function assignWater(
  width: number,
  pixels: Uint32Array,
  zones: readonly SeaZone[],
  between?: SeaInput['between'],
  insetRects: readonly Rect[] = [],
  enclosedReach = 0,
): SeaResult {
  const sources = sourcesOf(pixels, zones);
  const regionOf = sealedRegions(width, insetRects, sources.pixel);
  let sets = isolateEnclosed(width, pixels, sources.pixel, regionOf);
  if (between !== undefined) sets = between(sets, pixels);
  const total = width * width;
  // zero zones, or zones with no source pixel at all (a sea territory that rasterized to nothing and no seed
  // claimed a pixel): no zone can ever claim water, so the rest is background and the empty zones fail later
  // (the minimum-piece check or the self-check). Without this the enclosed-set join below would ring-search the
  // whole raster per water pixel with no nearest zone to stop it, at a cost that grows past hours at scale.
  if (zones.length === 0 || sources.pixel.length === 0) {
    for (let i = 0; i < total; i++) if (pixels[i] === WATER) pixels[i] = 0;
    return { pixels, enclosed: [], lakes: [] };
  }

  const label = new Int32Array(total).fill(-1);
  const claim = new Int32Array(total).fill(-1);
  let frontier: number[] = sources.pixel.slice();
  sources.pixel.forEach((p, i) => (label[p] = sources.zone[i]!));
  const claimFrom = (from: number, to: number, touched: number[]): void => {
    if (pixels[to] !== WATER || label[to] !== -1) return;
    if (regionOf !== undefined && regionOf[from] !== regionOf[to]) return;
    const zone = label[from]!;
    const current = claim[to]!;
    if (current === -1) {
      claim[to] = zone;
      touched.push(to);
    } else if (zone < current) {
      claim[to] = zone;
    }
  };
  while (frontier.length > 0) {
    const touched: number[] = [];
    for (const pixel of frontier) {
      const x = pixel % width;
      if (pixel >= width) claimFrom(pixel, pixel - width, touched);
      if (pixel + width < total) claimFrom(pixel, pixel + width, touched);
      if (x > 0) claimFrom(pixel, pixel - 1, touched);
      if (x < width - 1) claimFrom(pixel, pixel + 1, touched);
    }
    for (const pixel of touched) {
      label[pixel] = claim[pixel]!;
      claim[pixel] = -1;
    }
    frontier = touched;
  }
  // water the search reached takes its zone; the enclosed sets are still water here and are joined next
  for (let i = 0; i < total; i++) {
    if (pixels[i] === WATER && label[i] !== -1) pixels[i] = zones[label[i]!]!.id;
  }

  const enclosed: EnclosedSet[] = [];
  const lakes: LakeSet[] = [];
  const nearest = sets.length === 0 ? [] : nearestZones(width, label, sets);
  // with a reach, a zone farther than it does not count (a candidate must be strictly nearer than reach squared plus one)
  const limit = enclosedReach > 0 ? enclosedReach * enclosedReach + 1 : Infinity;
  sets.forEach((set, s) => {
    const { d2, zone } = nearest[s]!;
    if (d2 >= limit) {
      // no zone has a single pixel to join (every zone is empty): the water is background, and the empty zones fail later
      for (const p of set.pixels) pixels[p] = 0;
      if (enclosedReach > 0) lakes.push({ pixels: set.pixels.length, x: set.pixels[0]! % width, y: Math.floor(set.pixels[0]! / width) });
      return;
    }
    const id = zones[zone]!.id;
    for (const p of set.pixels) pixels[p] = id;
    enclosed.push({ pixels: set.pixels.length, zone: id });
  });
  return { pixels, enclosed, lakes };
}

/**
 * FR-598: the whole sea pass on a composed raster: the seeds are located and checked, each claims its pixel when no
 * earlier zone has it, then the water is assigned (`assignWater`). `between` is the gap fill's place (FR-603).
 */
export function assignSea(input: SeaInput): Result<SeaResult, SeaSeedError> {
  const located = locateSeeds(input.views, input.pixels, input.zones);
  if (!located.ok) return located;
  for (const [z, pixel] of located.value) {
    if (input.pixels[pixel] === WATER) input.pixels[pixel] = input.zones[z]!.id;
  }
  return { ok: true, value: assignWater(input.views.width, input.pixels, input.zones, input.between, input.views.insets.map((inset) => inset.rect), input.enclosedReach) };
}
