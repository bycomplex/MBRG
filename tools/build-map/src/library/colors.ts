// Spec 052 map library: deterministic colours for region and country factions.
// Land adjacency (shared borders) comes from the real converted map; close cross-strait neighbours come
// from coastal polygon distance. Greedy over that adjacency with the viewer palette and OKLab distance
// keeps touching factions clearly different. Pure and deterministic.

import type { Converted } from '../importer/import';

/** Viewer curated palette in assignment order (must match apps/web/src/core/theme.ts PALETTE). */
export const VIEWER_PALETTE_HEX: readonly string[] = [
  '#c0504d', '#e8b04b', '#6aa84f', '#8e6bbf', '#e07b39', '#4bb3a7', '#d16fa6', '#a3c24a',
  '#8b5a3c', '#f2d65c', '#c98fd6', '#d4a373', '#2e856e', '#e67e88', '#4d60ad', '#9e436d',
  '#82c9a0', '#768532', '#c4962c', '#5f5296',
];

/** Coastal factions whose polygons are within this many degrees are treated as touching across a strait. */
export const TOUCH_DISTANCE_DEGREES = 2.0;
/** Minimum OKLab distance between touching factions; viewer palette first, procedural colours only if needed. */
export const MIN_TOUCH_DISTANCE = 0.12;

/** Deterministic extra palette colours, used only when an unused viewer-palette colour cannot reach MIN_TOUCH_DISTANCE. */
const EXTRA_PALETTE_HEX: readonly string[] = (() => {
  const out: string[] = [];
  const seen = new Set<string>(VIEWER_PALETTE_HEX);
  const bands: readonly (readonly [number, number])[] = [
    [0.58, 0.52], [0.48, 0.64], [0.64, 0.42], [0.42, 0.72],
    [0.54, 0.36], [0.68, 0.58], [0.36, 0.56], [0.60, 0.68],
  ];
  const hsl = (h: number, s: number, l: number): string => {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')}`;
  };
  for (let i = 0; i < 1200; i++) {
    const hue = (i * 137.50776405003785 + 23) % 360;
    const [sat, light] = bands[i % bands.length]!;
    if (hue >= 192 && hue <= 224 && light > 0.58) continue;
    const color = hsl(hue, sat, light);
    if (seen.has(color)) continue;
    seen.add(color);
    out.push(color);
  }
  return out;
})();
const CANDIDATE_HEX: readonly string[] = [...VIEWER_PALETTE_HEX, ...EXTRA_PALETTE_HEX];
const CANDIDATE_LABS: readonly Lab[] = CANDIDATE_HEX.map(okLab);

type Point = readonly [number, number];

export interface ColorPolygon {
  readonly outer: readonly Point[];
}

export interface ColorFaction {
  readonly key: string;
  readonly polygons: readonly ColorPolygon[];
}

export interface FactionColorResult {
  /** One #rrggbb colour per faction, in input order. */
  readonly colors: readonly string[];
  /** Minimum OKLab distance between two touching factions. */
  readonly minTouchDistance: number;
  /** Keys of the closest touching pair, or 'none' when no factions touch. */
  readonly closestPair: readonly [string, string] | 'none';
  readonly touchingPairs: number;
}

type Lab = readonly [number, number, number];

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** OKLab coordinates of one #rrggbb colour. */
export function okLab(hex: string): Lab {
  const r = linear(parseInt(hex.slice(1, 3), 16));
  const g = linear(parseInt(hex.slice(3, 5), 16));
  const b = linear(parseInt(hex.slice(5, 7), 16));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Euclidean OKLab perceptual distance between two #rrggbb colours. */
export function okLabDistance(a: string, b: string): number {
  const x = okLab(a);
  const y = okLab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** Land border touching and coastal flag per faction key, read from the real converted map. */
export interface ConvertedTouching {
  readonly landPairs: readonly [string, string][];
  readonly coastal: ReadonlySet<string>;
}

export function convertedTouching(outcome: Converted): ConvertedTouching {
  const keyOfId = new Map<number, string>();
  for (const land of outcome.details.numbering.land) keyOfId.set(land.id, land.territory.key);
  const landPairs = new Set<string>();
  const coastal = new Set<string>();
  for (const territory of outcome.map.territories) {
    const key = keyOfId.get(territory.id);
    if (key === undefined) continue;
    for (const neighbor of territory.neighbors) {
      const other = keyOfId.get(neighbor);
      if (other === undefined) coastal.add(key);
      else if (other !== key) landPairs.add(key < other ? `${key}\u0000${other}` : `${other}\u0000${key}`);
    }
  }
  const pairs = [...landPairs].map((entry) => entry.split('\u0000') as [string, string]);
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return { landPairs: pairs, coastal };
}

interface GridEntry {
  readonly fx: number;
  readonly x: number;
  readonly y: number;
}

/** Coastal factions within TOUCH_DISTANCE_DEGREES of each other (land borders are already in `landPairs`). */
function straitPairs(factions: readonly ColorFaction[], coastal: ReadonlySet<string>, already: ReadonlySet<string>): [number, number][] {
  const indexOfKey = new Map(factions.map((f, i) => [f.key, i]));
  const coastalIndexes = new Set<number>();
  for (const key of coastal) {
    const index = indexOfKey.get(key);
    if (index !== undefined) coastalIndexes.add(index);
  }
  const cell = TOUCH_DISTANCE_DEGREES;
  const keyOfCell = (cx: number, cy: number): string => `${cx},${cy}`;
  const grid = new Map<string, GridEntry[]>();
  const add = (fx: number, x: number, y: number): void => {
    const key = keyOfCell(Math.floor(x / cell), Math.floor(y / cell));
    const list = grid.get(key);
    const entry = { fx, x, y };
    if (list === undefined) grid.set(key, [entry]);
    else list.push(entry);
  };
  for (const fi of coastalIndexes) {
    for (const polygon of factions[fi]!.polygons) {
      const ring = polygon.outer;
      for (let i = 0; i < ring.length; i++) {
        const [x, y] = ring[i]!;
        add(fi, x, y);
        if (i > 0) {
          const [px, py] = ring[i - 1]!;
          const span = Math.hypot(x - px, y - py);
          if (span > 1) {
            const steps = Math.ceil(span);
            for (let k = 1; k < steps; k++) add(fi, px + ((x - px) * k) / steps, py + ((y - py) * k) / steps);
          }
        }
      }
    }
  }
  const cells = [...grid.keys()].map((key) => {
    const [cx, cy] = key.split(',').map(Number) as [number, number];
    const byFaction = new Map<number, GridEntry[]>();
    for (const entry of grid.get(key)!) {
      const list = byFaction.get(entry.fx);
      if (list === undefined) byFaction.set(entry.fx, [entry]);
      else list.push(entry);
    }
    return { cx, cy, byFaction };
  });
  const byKey = new Map(cells.map((c) => [keyOfCell(c.cx, c.cy), c]));
  const offsets: readonly [number, number][] = [[0, 0], [1, -1], [1, 0], [1, 1], [0, 1]];
  const found = new Set<string>();
  const pairs: [number, number][] = [];
  const limit2 = TOUCH_DISTANCE_DEGREES * TOUCH_DISTANCE_DEGREES;
  const pairKey = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const source of cells) {
    for (const [dx, dy] of offsets) {
      const other = dx === 0 && dy === 0 ? source : byKey.get(keyOfCell(source.cx + dx, source.cy + dy));
      if (other === undefined) continue;
      for (const [fa, pa] of source.byFaction) {
        for (const [fb, pb] of other.byFaction) {
          if (fa === fb) continue;
          if (other === source && fa > fb) continue;
          const pk = pairKey(fa, fb);
          if (found.has(pk)) continue;
          const keyPair = factions[fa]!.key < factions[fb]!.key ? `${factions[fa]!.key}\u0000${factions[fb]!.key}` : `${factions[fb]!.key}\u0000${factions[fa]!.key}`;
          if (already.has(keyPair)) continue;
          let hit = false;
          for (const p of pa) {
            for (const q of pb) {
              const ddx = p.x - q.x;
              const ddy = p.y - q.y;
              if (ddx * ddx + ddy * ddy <= limit2) {
                hit = true;
                break;
              }
            }
            if (hit) break;
          }
          if (hit) {
            found.add(pk);
            pairs.push([Math.min(fa, fb), Math.max(fa, fb)]);
          }
        }
      }
    }
  }
  pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return pairs;
}

/** Touching adjacency by input faction index: land borders from the converted map plus coastal strait proximity. */
export function touchingAdjacency(factions: readonly ColorFaction[], touching: ConvertedTouching): Set<number>[] {
  const indexOfKey = new Map(factions.map((f, i) => [f.key, i]));
  const adjacency: Set<number>[] = factions.map(() => new Set<number>());
  const link = (a: number, b: number): void => {
    if (a === b) return;
    adjacency[a]!.add(b);
    adjacency[b]!.add(a);
  };
  const already = new Set<string>();
  for (const [ka, kb] of touching.landPairs) {
    const a = indexOfKey.get(ka);
    const b = indexOfKey.get(kb);
    if (a === undefined || b === undefined) continue;
    link(a, b);
    already.add(ka < kb ? `${ka}\u0000${kb}` : `${kb}\u0000${ka}`);
  }
  for (const [a, b] of straitPairs(factions, touching.coastal, already)) link(a, b);
  return adjacency;
}

/** Spec 052 map library: optional colour rules (defaults keep countries, regions and older maps byte-identical). */
export interface LibraryColorOptions {
  /**
   * Historical maps: also keep colours apart across the whole map, not only between touching neighbours.
   * Viewer-palette colours are still preferred; extra colours are chosen farthest from all assigned colours
   * while touching neighbours keep at least MIN_TOUCH_DISTANCE.
   */
  readonly distinctEverywhere?: boolean;
}

/**
 * Greedy colours over touching adjacency with the viewer palette and OKLab distance. Factions are coloured
 * in descending degree order (ties by input order). Each takes the viewer palette colour farthest from its
 * already coloured touching neighbours; only when the best palette colour is below MIN_TOUCH_DISTANCE does
 * it fall back to the deterministic extra palette (farthest candidate first). With `distinctEverywhere`, a
 * candidate must also stay far from every already assigned faction (farthest-point choice).
 */
export function assignLibraryColors(
  factions: readonly ColorFaction[],
  touching: ConvertedTouching,
  options: LibraryColorOptions = {},
): FactionColorResult {
  const adjacency = touchingAdjacency(factions, touching);
  const order = factions.map((_, i) => i).sort((a, b) => adjacency[b]!.size - adjacency[a]!.size || a - b);
  const assigned = new Array<string | undefined>(factions.length);
  const used = new Set<number>();
  const bestOf = (
    neighbours: readonly Lab[],
    start: number,
    end: number,
  ): { index: number; distance: number } => {
    let best = -1;
    let bestDistance = -1;
    for (let c = start; c < end; c++) {
      if (used.has(c)) continue;
      let distance = neighbours.length === 0 ? 0 : Infinity;
      for (const n of neighbours) {
        const d = Math.hypot(CANDIDATE_LABS[c]![0] - n[0], CANDIDATE_LABS[c]![1] - n[1], CANDIDATE_LABS[c]![2] - n[2]);
        if (d < distance) distance = d;
      }
      if (distance > bestDistance + 1e-12) {
        bestDistance = distance;
        best = c;
      }
    }
    return { index: best, distance: bestDistance };
  };
  const globalLabs: Lab[] = [];
  interface Scored {
    index: number;
    touch: number;
    global: number;
  }
  const minDistance = (lab: Lab, others: readonly Lab[]): number => {
    let distance = Infinity;
    for (const other of others) {
      const d = Math.hypot(lab[0] - other[0], lab[1] - other[1], lab[2] - other[2]);
      if (d < distance) distance = d;
    }
    return distance;
  };
  const compareNumber = (a: number, b: number): number => (a === b ? 0 : a > b ? 1 : -1);
  const better = (candidate: Scored, current: Scored | undefined, primary: 'global' | 'touch'): boolean => {
    if (current === undefined) return true;
    const first = primary === 'global' ? compareNumber(candidate.global, current.global) : compareNumber(candidate.touch, current.touch);
    if (first !== 0) return first > 0;
    const second = primary === 'global' ? compareNumber(candidate.touch, current.touch) : compareNumber(candidate.global, current.global);
    if (second !== 0) return second > 0;
    return candidate.index < current.index;
  };
  const pickDistinct = (
    neighbours: readonly Lab[],
    start: number,
    end: number,
    requireTouch: boolean,
    primary: 'global' | 'touch',
  ): Scored | undefined => {
    let best: Scored | undefined;
    for (let c = start; c < end; c++) {
      if (used.has(c)) continue;
      const lab = CANDIDATE_LABS[c]!;
      const touch = neighbours.length === 0 ? Infinity : minDistance(lab, neighbours);
      if (requireTouch && neighbours.length > 0 && touch < MIN_TOUCH_DISTANCE) continue;
      const global = globalLabs.length === 0 ? Infinity : minDistance(lab, globalLabs);
      const score: Scored = { index: c, touch, global };
      if (better(score, best, primary)) best = score;
    }
    return best;
  };
  for (const index of order) {
    const neighbours = [...adjacency[index]!].filter((j) => assigned[j] !== undefined).map((j) => okLab(assigned[j]!));
    let chosenIndex: number;
    if (options.distinctEverywhere === true) {
      const palette = pickDistinct(neighbours, 0, VIEWER_PALETTE_HEX.length, true, 'global');
      const extra = palette === undefined ? pickDistinct(neighbours, VIEWER_PALETTE_HEX.length, CANDIDATE_LABS.length, true, 'global') : undefined;
      const fallback =
        palette === undefined && extra === undefined
          ? pickDistinct(neighbours, 0, CANDIDATE_LABS.length, false, 'touch')
          : undefined;
      const chosen = palette ?? extra ?? fallback;
      if (chosen === undefined) {
        const last = bestOf(neighbours, 0, CANDIDATE_LABS.length);
        chosenIndex = last.index;
      } else {
        chosenIndex = chosen.index;
      }
    } else {
      const palette = bestOf(neighbours, 0, VIEWER_PALETTE_HEX.length);
      let chosen = palette;
      if (neighbours.length > 0 && (palette.index < 0 || palette.distance < MIN_TOUCH_DISTANCE)) {
        const extra = bestOf(neighbours, VIEWER_PALETTE_HEX.length, CANDIDATE_LABS.length);
        if (extra.index >= 0 && (palette.index < 0 || extra.distance >= palette.distance)) chosen = extra;
      }
      if (chosen.index < 0) chosen = bestOf(neighbours, 0, CANDIDATE_LABS.length);
      chosenIndex = chosen.index;
    }
    used.add(chosenIndex);
    assigned[index] = CANDIDATE_HEX[chosenIndex]!;
    globalLabs.push(CANDIDATE_LABS[chosenIndex]!);
  }
  let minTouchDistance = Infinity;
  let closest: readonly [string, string] | 'none' = 'none';
  let touchingPairs = 0;
  for (let a = 0; a < factions.length; a++) {
    for (const b of adjacency[a]!) {
      if (b <= a) continue;
      touchingPairs++;
      const distance = okLabDistance(assigned[a]!, assigned[b]!);
      if (distance < minTouchDistance) {
        minTouchDistance = distance;
        closest = [factions[a]!.key, factions[b]!.key];
      }
    }
  }
  return {
    colors: assigned as string[],
    minTouchDistance: touchingPairs === 0 ? Infinity : minTouchDistance,
    closestPair: closest,
    touchingPairs,
  };
}
