// Spec 052 invented maps (delivery 1): deterministic seeded map with N contiguous territories on one
// noisy landmass near the equator, returned in the same decoded LibraryMap shape as a library country.
// Pure: no DOM, no clock and no Math.random.
import type { LibraryMap, LibraryPoint, LibraryPolygon, LibraryZone } from './map-library';

/** The territory counts the screen offers. */
export const INVENTED_COUNTS = [16, 24, 36, 48, 64] as const;
export type InventedCount = (typeof INVENTED_COUNTS)[number];

const GW = 200;
const GH = 150;
const WEST = -8;
const SOUTH = -6;
const CELL = 0.08;

const SYL_A = ['Val', 'Mor', 'Cal', 'Ser', 'Tor', 'Al', 'Bel', 'Cor', 'Mon', 'Sol', 'Ver', 'Mar', 'Roc', 'Nav', 'Gal', 'Cas', 'Ast', 'Rib', 'Fon', 'Pue'];
const SYL_B = ['de', 'ra', 'no', 'ta', 'ca', 'lo', 'ri', 'sa', 'na', 'va', 're', 'ma', 'da', 'la', 'go', 'do', 'ba', 'li', 'si', 'pa'];
const SYL_C = ['rra', 'nia', 'lia', 'dor', 'via', 'mar', 'sol', 'nos', 'tes', 'ria', 'cia', 'lan', 'ton', 'ver', 'zas', 'nal'];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Wave {
  fx: number;
  fy: number;
  phase: number;
  amp: number;
}

interface Blob {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

function buildLand(rng: () => number): { land: Uint8Array; cells: number[] } {
  const blobs: Blob[] = [
    { cx: 0.5 + (rng() - 0.5) * 0.08, cy: 0.5 + (rng() - 0.5) * 0.08, rx: 0.25 + rng() * 0.06, ry: 0.27 + rng() * 0.06 },
  ];
  const lobes = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < lobes; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 0.17 + rng() * 0.15;
    blobs.push({
      cx: 0.5 + Math.cos(angle) * dist,
      cy: 0.5 + Math.sin(angle) * dist * 0.9,
      rx: 0.13 + rng() * 0.1,
      ry: 0.13 + rng() * 0.1,
    });
  }
  const waves: Wave[] = [];
  for (let i = 0; i < 8; i++) {
    const octave = i < 4 ? 1 : 2.3;
    waves.push({
      fx: (4 + rng() * 10) * octave,
      fy: (4 + rng() * 10) * octave,
      phase: rng() * Math.PI * 2,
      amp: (0.09 + rng() * 0.07) / octave,
    });
  }
  const mask = new Uint8Array(GW * GH);
  for (let y = 4; y < GH - 4; y++) {
    const ny = y / (GH - 1);
    for (let x = 4; x < GW - 4; x++) {
      const nx = x / (GW - 1);
      let dMin = 99;
      for (const b of blobs) {
        const dx = (nx - b.cx) / b.rx;
        const dy = (ny - b.cy) / b.ry;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < dMin) dMin = d;
      }
      let n = 0;
      for (const w of waves) n += Math.sin(nx * w.fx + w.phase) * Math.cos(ny * w.fy - w.phase) * w.amp;
      if (dMin + n < 1) mask[y * GW + x] = 1;
    }
  }
  // Keep only the largest 4-connected land component (the main landmass).
  const seen = new Uint8Array(GW * GH);
  let best: number[] = [];
  const queue = new Int32Array(GW * GH);
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1 || seen[start] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    const component: number[] = [];
    while (head < tail) {
      const cell = queue[head++]!;
      component.push(cell);
      const x = cell % GW;
      const y = (cell - x) / GW;
      const neighbours = [x > 0 ? cell - 1 : -1, x < GW - 1 ? cell + 1 : -1, y > 0 ? cell - GW : -1, y < GH - 1 ? cell + GW : -1];
      for (const q of neighbours) {
        if (q >= 0 && mask[q] === 1 && seen[q] === 0) {
          seen[q] = 1;
          queue[tail++] = q;
        }
      }
    }
    if (component.length > best.length) best = component;
  }
  const land = new Uint8Array(GW * GH);
  for (const cell of best) land[cell] = 1;
  // Fill enclosed water holes so the landmass stays one solid shape.
  const outside = new Uint8Array(GW * GH);
  let head = 0;
  let tail = 0;
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      if (x !== 0 && y !== 0 && x !== GW - 1 && y !== GH - 1) continue;
      const cell = y * GW + x;
      if (land[cell] === 0 && outside[cell] === 0) {
        outside[cell] = 1;
        queue[tail++] = cell;
      }
    }
  }
  while (head < tail) {
    const cell = queue[head++]!;
    const x = cell % GW;
    const y = (cell - x) / GW;
    const neighbours = [x > 0 ? cell - 1 : -1, x < GW - 1 ? cell + 1 : -1, y > 0 ? cell - GW : -1, y < GH - 1 ? cell + GW : -1];
    for (const q of neighbours) {
      if (q < 0 || land[q] === 1 || outside[q] === 1) continue;
      outside[q] = 1;
      queue[tail++] = q;
    }
  }
  const cells: number[] = [];
  for (let i = 0; i < land.length; i++) {
    if (outside[i] === 0) {
      land[i] = 1;
      cells.push(i);
    } else {
      land[i] = 0;
    }
  }
  return { land, cells };
}

function generateNames(rng: () => number, count: number): string[] {
  const used = new Set<string>();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    let name = '';
    for (let attempt = 0; attempt < 200; attempt++) {
      const a = SYL_A[Math.floor(rng() * SYL_A.length)]!;
      const b = SYL_B[Math.floor(rng() * SYL_B.length)]!;
      const c = rng() < 0.55 ? SYL_C[Math.floor(rng() * SYL_C.length)]! : '';
      const candidate = a + b + c;
      if (!used.has(candidate)) {
        name = candidate;
        break;
      }
    }
    if (name === '') {
      let n = 2;
      let base = `${SYL_A[i % SYL_A.length]}${SYL_B[i % SYL_B.length]}`;
      while (used.has(`${base} ${n}`)) n++;
      name = `${base} ${n}`;
    }
    used.add(name);
    names.push(name);
  }
  return names;
}

interface HeapEntry {
  cost: number;
  cell: number;
  owner: number;
}

class MinHeap {
  private readonly entries: HeapEntry[] = [];
  get size(): number {
    return this.entries.length;
  }
  private less(a: HeapEntry, b: HeapEntry): boolean {
    if (a.cost !== b.cost) return a.cost < b.cost;
    if (a.cell !== b.cell) return a.cell < b.cell;
    return a.owner < b.owner;
  }
  push(entry: HeapEntry): void {
    const items = this.entries;
    let i = items.length;
    items.push(entry);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(items[i]!, items[parent]!)) break;
      const tmp = items[i]!;
      items[i] = items[parent]!;
      items[parent] = tmp;
      i = parent;
    }
  }
  pop(): HeapEntry | undefined {
    const items = this.entries;
    if (items.length === 0) return undefined;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this.less(items[left]!, items[smallest]!)) smallest = left;
        if (right < items.length && this.less(items[right]!, items[smallest]!)) smallest = right;
        if (smallest === i) break;
        const tmp = items[i]!;
        items[i] = items[smallest]!;
        items[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

function chooseSeeds(cells: readonly number[], count: number, rng: () => number): number[] {
  const seeds: number[] = [];
  for (let i = 0; i < count; i++) {
    let bestCell = cells[Math.floor(rng() * cells.length)]!;
    if (i > 0) {
      let bestDist = -1;
      const tries = 24;
      for (let k = 0; k < tries; k++) {
        const candidate = cells[Math.floor(rng() * cells.length)]!;
        const cx = candidate % GW;
        const cy = (candidate - cx) / GW;
        let minDist = Infinity;
        for (const seed of seeds) {
          const sx = seed % GW;
          const sy = (seed - sx) / GW;
          const d = (cx - sx) * (cx - sx) + (cy - sy) * (cy - sy);
          if (d < minDist) minDist = d;
        }
        if (minDist > bestDist) {
          bestDist = minDist;
          bestCell = candidate;
        }
      }
    }
    seeds.push(bestCell);
  }
  return seeds;
}

function growTerritories(land: Uint8Array, cells: readonly number[], seeds: readonly number[], rng: () => number): { owner: Int16Array; cellsOf: number[][] } {
  const owner = new Int16Array(GW * GH).fill(-1);
  const best = new Float64Array(GW * GH).fill(Infinity);
  const cellCost = new Float64Array(GW * GH);
  for (const cell of cells) cellCost[cell] = 0.4 + rng() * 2.6;
  const heap = new MinHeap();
  seeds.forEach((cell, index) => {
    best[cell] = 0;
    heap.push({ cost: 0, cell, owner: index });
  });
  const cellsOf: number[][] = seeds.map(() => []);
  while (heap.size > 0) {
    const entry = heap.pop()!;
    const cell = entry.cell;
    if (owner[cell] !== -1) continue;
    owner[cell] = entry.owner;
    cellsOf[entry.owner]!.push(cell);
    const x = cell % GW;
    const y = (cell - x) / GW;
    const neighbours = [x > 0 ? cell - 1 : -1, x < GW - 1 ? cell + 1 : -1, y > 0 ? cell - GW : -1, y < GH - 1 ? cell + GW : -1];
    for (const q of neighbours) {
      if (q < 0 || land[q] !== 1 || owner[q] !== -1) continue;
      const cost = entry.cost + cellCost[q]!;
      if (cost < best[q]!) {
        best[q] = cost;
        heap.push({ cost, cell: q, owner: entry.owner });
      }
    }
  }
  return { owner, cellsOf };
}

/** Converts one closed grid ring to degrees; the ring is open in `vertices` and closed here. */
function ringToPoints(vertices: readonly number[]): LibraryPoint[] {
  const out: LibraryPoint[] = [];
  for (const vertex of vertices) {
    const vx = vertex % (GW + 1);
    const vy = (vertex - vx) / (GW + 1);
    out.push([WEST + vx * CELL, SOUTH + vy * CELL]);
  }
  const first = out[0]!;
  const last = out[out.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  return out;
}

function ringArea2(points: readonly LibraryPoint[]): number {
  let area = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area;
}

function pointInRing(point: LibraryPoint, ring: readonly LibraryPoint[]): boolean {
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function territoryPolygons(territory: number, owner: Int16Array, cellsOf: readonly number[][]): LibraryPolygon[] {
  const V = (GW + 1) * (GH + 1);
  const head = new Int32Array(V).fill(-1);
  const fromV: number[] = [];
  const toV: number[] = [];
  const dirs: number[] = [];
  const nextEdge: number[] = [];
  const addEdge = (fx: number, fy: number, tx: number, ty: number, dir: number): void => {
    const from = fy * (GW + 1) + fx;
    const to = ty * (GW + 1) + tx;
    const index = fromV.length;
    fromV.push(from);
    toV.push(to);
    dirs.push(dir);
    nextEdge.push(head[from]!);
    head[from] = index;
  };
  const at = (x: number, y: number): number => (x < 0 || x >= GW || y < 0 || y >= GH ? -1 : owner[y * GW + x]!);
  for (const cell of cellsOf[territory]!) {
    const x = cell % GW;
    const y = (cell - x) / GW;
    if (at(x, y - 1) !== territory) addEdge(x, y, x + 1, y, 0);
    if (at(x + 1, y) !== territory) addEdge(x + 1, y, x + 1, y + 1, 1);
    if (at(x, y + 1) !== territory) addEdge(x + 1, y + 1, x, y + 1, 2);
    if (at(x - 1, y) !== territory) addEdge(x, y + 1, x, y, 3);
  }
  const used = new Uint8Array(fromV.length);
  const outers: { ring: LibraryPoint[]; area: number }[] = [];
  const holes: LibraryPoint[][] = [];
  for (let first = 0; first < fromV.length; first++) {
    if (used[first] === 1) continue;
    const start = fromV[first]!;
    const vertices: number[] = [];
    let edge = first;
    let closed = false;
    for (let guard = 0; guard < fromV.length + 2; guard++) {
      if (used[edge] === 1) break;
      used[edge] = 1;
      vertices.push(fromV[edge]!);
      const v = toV[edge]!;
      if (v === start) {
        closed = true;
        break;
      }
      const reverse = (dirs[edge]! + 2) % 4;
      let next = -1;
      let bestRank = 9;
      for (let candidate = head[v]!; candidate !== -1; candidate = nextEdge[candidate]!) {
        if (used[candidate] === 1) continue;
        const delta = (reverse - dirs[candidate]! + 4) % 4;
        const rank = delta === 0 ? 3 : delta - 1;
        if (rank < bestRank) {
          bestRank = rank;
          next = candidate;
        }
      }
      if (next === -1) break;
      edge = next;
    }
    if (!closed || vertices.length < 3) continue;
    const ring = ringToPoints(vertices);
    const area = ringArea2(ring);
    if (area > 0) outers.push({ ring, area });
    else if (area < 0) holes.push(ring);
  }
  const polygons: LibraryPolygon[] = outers
    .sort((a, b) => b.area - a.area || a.ring[0]![0] - b.ring[0]![0] || a.ring[0]![1] - b.ring[0]![1])
    .map((entry) => ({ outer: entry.ring, holes: [] as LibraryPoint[][] }));
  for (const hole of holes) {
    const anchor = hole[0]!;
    let chosen: LibraryPolygon | undefined;
    let chosenArea = Infinity;
    for (let i = 0; i < polygons.length; i++) {
      const polygon = polygons[i]!;
      if (!pointInRing(anchor, polygon.outer)) continue;
      const area = Math.abs(ringArea2(polygon.outer));
      if (area < chosenArea) {
        chosenArea = area;
        chosen = polygon;
      }
    }
    if (chosen !== undefined) chosen.holes.push(hole);
  }
  return polygons;
}

/**
 * Deterministic invented map for `count` territories (16, 24, 36, 48 or 64) and `seed`.
 * Same seed and count give the same shape, names, keys and colours; coordinates lie near the equator.
 */
export function inventedMap(seed: number, count: InventedCount): LibraryMap {
  if (!Number.isFinite(seed)) throw new RangeError('seed must be a finite number');
  if (!(INVENTED_COUNTS as readonly number[]).includes(count)) throw new RangeError('unsupported territory count');
  const normalizedSeed = Math.trunc(seed) >>> 0;
  const rng = mulberry32(normalizedSeed ^ 0x9e3779b9);
  const { land, cells } = buildLand(rng);
  if (cells.length < count * 12) throw new RangeError('landmass too small for the territory count');
  const seeds = chooseSeeds(cells, count, rng);
  const { owner, cellsOf } = growTerritories(land, cells, seeds, rng);
  const names = generateNames(rng, count);
  const zones: LibraryZone[] = [];
  for (let t = 0; t < count; t++) {
    const polygons = territoryPolygons(t, owner, cellsOf);
    if (polygons.length === 0) throw new RangeError('territory without polygons');
    zones.push({
      key: `t${String(t + 1).padStart(2, '0')}`,
      name: names[t]!,
      polygons,
    });
  }
  return {
    id: `invented-${normalizedSeed}-${count}`,
    name: `Invented ${normalizedSeed}`,
    zones,
    exclude: [],
    regions: [],
    params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
    insets: [],
  };
}
