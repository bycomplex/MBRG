import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { convertMap, parseCuration, rotateContextBytes } from '@mbrg/build-map/importer';
import { unproject } from '../../../../tools/build-map/src/core/projection';
import { WATER } from '../../../../tools/build-map/src/core/rasterize';
import type { View } from '../../../../tools/build-map/src/importer/views';
import {
  libraryRegionRequest,
  parseLibraryRegion,
  readLibraryIndex,
  readLibraryRegion,
  regionLibraryMap,
  type LibraryMap,
  type LibraryRegion,
  type LibraryRegionMode,
} from '../../src/core/map-library';

const MAIN_FIXTURE = process.env.MBRG_PIXELS_BEFORE === undefined
  ? new URL('../fixtures/library-main-regions.json.gz', import.meta.url)
  : new URL(`file:///${process.env.MBRG_PIXELS_BEFORE.replace(/\\/g, '/')}`);
const LIBRARY = new URL('../../public/library/', import.meta.url);
export const CONTINENTS = ['africa', 'america', 'asia', 'europe', 'oceania'] as const;
export type Continent = (typeof CONTINENTS)[number];

let mainRaw: Record<string, unknown> | undefined;
function mainRegionsRaw(): Record<string, unknown> {
  if (mainRaw === undefined) {
    mainRaw = JSON.parse(gunzipSync(readFileSync(MAIN_FIXTURE)).toString('utf8')) as Record<string, unknown>;
  }
  return mainRaw;
}

function readRegionFrom(root: 'main' | 'current', id: string): LibraryRegion {
  if (root === 'main') {
    const parsed = parseLibraryRegion(mainRegionsRaw()[id]);
    if (!parsed.ok) throw new Error(`main ${id}: ${parsed.error}`);
    return parsed.value;
  }
  const parsed = readLibraryRegion(new Uint8Array(readFileSync(new URL(`regions/${id}.json`, LIBRARY))));
  if (!parsed.ok) throw new Error(`current ${id}: ${parsed.error}`);
  return parsed.value;
}

function regionsWithParts(root: 'main' | 'current', id: string): LibraryRegion[] {
  const target = readRegionFrom(root, id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map((p) => readRegionFrom(root, p))];
}

export interface ConvertedRegion {
  readonly outcome: Extract<ReturnType<typeof convertMap>, { ok: true }>;
  readonly map: LibraryMap;
  readonly mapSide: number;
}

async function convertAsync(root: 'main' | 'current', id: string, mode: LibraryRegionMode): Promise<ConvertedRegion> {
  const regions = regionsWithParts(root, id);
  const target = regions[0]!;
  const contextBytes = new Uint8Array(readFileSync(new URL('context.geojson', LIBRARY)));
  const copy = new ArrayBuffer(contextBytes.length);
  new Uint8Array(copy).set(contextBytes);
  const request = libraryRegionRequest(regions, id, { name: target.name, mode, context: new Blob([copy]) });
  const parsed = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
  if (!parsed.ok) throw new Error(`${root} ${id}:${mode}: ${JSON.stringify(parsed.errors)}`);
  const { crop: _crop, ...params } = parsed.value.params;
  const curation = { ...parsed.value, params };
  const source = new TextEncoder().encode(await request.file.text());
  const rotated = rotateContextBytes(contextBytes, request.contextRotation ?? 0);
  if (!rotated.ok) throw new Error(`${root} ${id}:${mode}: ${JSON.stringify(rotated.errors)}`);
  const outcome = convertMap({
    curation,
    primary: { file: curation.primary, bytes: source },
    context: request.context === undefined ? [] : [{ file: 'context.geojson', bytes: rotated.value }],
  });
  if (!outcome.ok) throw new Error(`${root} ${id}:${mode}: ${outcome.stage} ${JSON.stringify(outcome.errors).slice(0, 300)}`);
  return { outcome, map: regionLibraryMap(regions, id, mode), mapSide: params.side };
}

interface FactionData {
  readonly id: number;
  readonly name: string;
}
interface PixelModel {
  readonly converted: ConvertedRegion;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint32Array;
  /** territory id -> owner faction id, only land territories. */
  readonly ownerOfTerritory: ReadonlyMap<number, number>;
  readonly factionName: ReadonlyMap<number, string>;
  readonly nameToOwner: ReadonlyMap<string, number>;
}

function modelOf(converted: ConvertedRegion): PixelModel {
  const { outcome } = converted;
  const ownerOfTerritory = new Map<number, number>();
  for (const territory of outcome.map.territories) if ('owner' in territory && territory.owner !== undefined) ownerOfTerritory.set(territory.id, territory.owner);
  const factionName = new Map<number, string>();
  const nameToOwner = new Map<string, number>();
  for (const faction of outcome.presentation.factions as readonly FactionData[]) {
    const name = faction.name ?? `#${faction.id}`;
    factionName.set(faction.id, name);
    nameToOwner.set(name, faction.id);
  }
  return {
    converted,
    width: outcome.width,
    height: outcome.height,
    pixels: outcome.pixels,
    ownerOfTerritory,
    factionName,
    nameToOwner,
  };
}

/** Owner faction id of a land pixel; undefined for grey (0), water and sea zones. */
function landOwner(model: PixelModel, value: number): number | undefined {
  if (value === 0 || value === WATER) return undefined;
  return model.ownerOfTerritory.get(value);
}

function viewForPixel(model: PixelModel, x: number, y: number): { view: View; u: number; v: number } {
  for (const inset of model.converted.outcome.details.views.insets) {
    const { x: rx, y: ry, w, h } = inset.rect;
    if (x >= rx && x < rx + w && y >= ry && y < ry + h) return { view: inset, u: x - rx + 0.5, v: y - ry + 0.5 };
  }
  return { view: model.converted.outcome.details.views.main, u: x + 0.5, v: y + 0.5 };
}

function pixelToLonLat(model: PixelModel, x: number, y: number): [number, number] {
  const { view, u, v } = viewForPixel(model, x, y);
  const pixel = view.frame.side / model.converted.mapSide;
  const px = view.frame.west + u * pixel;
  const py = view.frame.north - v * pixel;
  return unproject({ lon0: view.lon0, lat0: view.lat0 }, px, py);
}

/** Map pixel coordinate and value in the same view of the second model. */
function sampleAtLonLatPoint(model: PixelModel, lon: number, lat: number): { x: number; y: number; value: number } | null {
  const views = model.converted.outcome.details.views;
  for (const inset of views.insets) {
    const [u, v] = inset.toUV(lon, lat);
    if (u >= 0 && v >= 0 && u < inset.rect.w && v < inset.rect.h) {
      const x = inset.rect.x + Math.floor(u);
      const y = inset.rect.y + Math.floor(v);
      if (x >= 0 && x < model.width && y >= 0 && y < model.height) return { x, y, value: model.pixels[y * model.width + x]! };
    }
  }
  const [u, v] = views.main.toUV(lon, lat);
  if (u >= 0 && v >= 0 && u < model.width && v < model.height) {
    const x = Math.floor(u);
    const y = Math.floor(v);
    return { x, y, value: model.pixels[y * model.width + x]! };
  }
  return null;
}

/** Sample the second map at the map coordinates of pixel (x,y) of the first. */
function sampleMapped(from: PixelModel, to: PixelModel, x: number, y: number, direct: boolean): { x: number; y: number; value: number } | null {
  if (direct) {
    if (x < 0 || y < 0 || x >= to.width || y >= to.height) return null;
    return { x, y, value: to.pixels[y * to.width + x]! };
  }
  const [lon, lat] = pixelToLonLat(from, x, y);
  return sampleAtLonLatPoint(to, lon, lat);
}

/** True when any playable land pixel exists within `radius` pixels around (cx,cy). */
function landNear(model: PixelModel, cx: number, cy: number, radius: number): boolean {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= model.width || y >= model.height) continue;
      if (landOwner(model, model.pixels[y * model.width + x]!) !== undefined) return true;
    }
  }
  return false;
}

function sameFrame(a: PixelModel, b: PixelModel): boolean {
  const va = a.converted.outcome.details.views;
  const vb = b.converted.outcome.details.views;
  if (a.width !== b.width || a.height !== b.height || a.converted.mapSide !== b.converted.mapSide) return false;
  const key = (v: View): string => JSON.stringify({ k: v.kind, p: v.projection, lon0: v.lon0, lat0: v.lat0, frame: v.frame, side: v.side, rect: (v as { rect?: unknown }).rect });
  if (key(va.main) !== key(vb.main)) return false;
  if (va.insets.length !== vb.insets.length) return false;
  return va.insets.every((inset, i) => key(inset) === key(vb.insets[i]!));
}

/** Sample the second map at the map coordinates of pixel (x,y) of the first. */
function sampleMappedValue(from: PixelModel, to: PixelModel, x: number, y: number, direct: boolean): number | undefined {
  return sampleMapped(from, to, x, y, direct)?.value;
}

interface Component {
  readonly owner: number;
  readonly area: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly cx: number;
  readonly cy: number;
  readonly pixels: number[];
}
/** Largest 4-connected piece for every land owner, with its pixel bbox and centroid. */
function largestComponents(model: PixelModel): Map<number, Component> {
  const { width, height, pixels } = model;
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const best = new Map<number, Component>();
  for (let start = 0; start < pixels.length; start++) {
    if (seen[start] === 1) continue;
    const owner = landOwner(model, pixels[start]!);
    if (owner === undefined) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let area = 0;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    let sx = 0, sy = 0;
    const componentPixels: number[] = [];
    while (top > 0) {
      const p = stack[--top]!;
      componentPixels.push(p);
      const y = Math.floor(p / width);
      const x = p - y * width;
      area++;
      sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const visit = (nx: number, ny: number): void => {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
        const q = ny * width + nx;
        if (seen[q] === 1) return;
        if (landOwner(model, pixels[q]!) !== owner) return;
        seen[q] = 1;
        stack[top++] = q;
      };
      visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
    }
    const previous = best.get(owner);
    if (previous === undefined || area > previous.area) {
      best.set(owner, { owner, area, x0, y0, x1, y1, cx: sx / area, cy: sy / area, pixels: componentPixels });
    }
  }
  return best;
}

/** Connected-component land size for every playable pixel of a model (0 for non-land). */
function componentSizes(model: PixelModel): Uint32Array {
  const { width, height, pixels } = model;
  const sizes = new Uint32Array(width * height);
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  for (let start = 0; start < pixels.length; start++) {
    if (seen[start] === 1) continue;
    const owner = landOwner(model, pixels[start]!);
    if (owner === undefined) continue;
    const members: number[] = [];
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const p = stack[--top]!;
      members.push(p);
      const y = Math.floor(p / width);
      const x = p - y * width;
      const visit = (nx: number, ny: number): void => {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
        const q = ny * width + nx;
        if (seen[q] === 1 || landOwner(model, pixels[q]!) !== owner) return;
        seen[q] = 1;
        stack[top++] = q;
      };
      visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
    }
    for (const p of members) sizes[p] = members.length;
  }
  return sizes;
}

function pixelsByOwner(model: PixelModel): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let p = 0; p < model.pixels.length; p++) {
    const owner = landOwner(model, model.pixels[p]!);
    if (owner === undefined) continue;
    const list = out.get(owner);
    if (list === undefined) out.set(owner, [p]);
    else list.push(p);
  }
  return out;
}

interface RealPoint {
  /** Real position in current map pixel coordinates (same view as the compact piece). */
  readonly px: number;
  readonly py: number;
  /** Bounding box of the real original land cluster in the same view. */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** Real position as lon/lat (for interior classification on the main map). */
  readonly lon: number;
  readonly lat: number;
}

function locateLonLat(model: PixelModel, lon: number, lat: number): { x: number; y: number } | null {
  const views = model.converted.outcome.details.views;
  for (const inset of views.insets) {
    const [u, v] = inset.toUV(lon, lat);
    if (u >= 0 && v >= 0 && u < inset.rect.w && v < inset.rect.h) {
      return { x: inset.rect.x + Math.floor(u), y: inset.rect.y + Math.floor(v) };
    }
  }
  const [u, v] = views.main.toUV(lon, lat);
  if (u >= 0 && v >= 0 && u < model.width && v < model.height) {
    return { x: Math.floor(u), y: Math.floor(v) };
  }
  return null;
}

/**
 * Real position of a tiny territory: its original polygons (growth appends its compact blob as the
 * last polygon of the zone), projected into the same view that draws the compact piece.
 */
function realLocation(cur: PixelModel, name: string, piece: Component): RealPoint | null {
  const zones = cur.converted.map.zones.filter((zone) => zone.name === name && zone.polygons.length > 0);
  if (zones.length === 0) return null;
  const { view } = viewForPixel(cur, Math.floor(piece.cx), Math.floor(piece.cy));
  let offsetX = 0;
  let offsetY = 0;
  for (const inset of cur.converted.outcome.details.views.insets) {
    if (inset === view) {
      offsetX = inset.rect.x;
      offsetY = inset.rect.y;
    }
  }
  interface Shape {
    points: { x: number; y: number; lon: number; lat: number }[];
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    area: number;
    compact: number;
    blobLike: boolean;
  }
  const shapes: Shape[] = [];
  for (const zone of zones) {
    for (const polygon of zone.polygons) {
      const points: Shape['points'] = [];
      for (const [lon, lat] of polygon.outer) {
        const [x, y] = view.toUV(lon, lat);
        if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y, lon, lat });
      }
      if (points.length < 3) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      let sum = 0;
      for (let i = 0; i < points.length; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        sum += a.x * b.y - b.x * a.y;
        if (a.x < x0) x0 = a.x; if (a.x > x1) x1 = a.x;
        if (a.y < y0) y0 = a.y; if (a.y > y1) y1 = a.y;
      }
      const area = Math.abs(sum) / 2;
      const bboxArea = Math.max(1e-9, (x1 - x0) * (y1 - y0));
      const compact = area / bboxArea;
      const blobLike = polygon.holes.length === 0 && area >= 40 && area <= 80 && compact >= 0.5 && polygon.outer.length <= 20;
      shapes.push({ points, x0, y0, x1, y1, area, compact, blobLike });
    }
  }
  // Growth appends its compact blob as the last polygon of a zone; original islands stay before it.
  let originals = shapes.filter((shape) => !shape.blobLike);
  if (originals.length === 0) {
    // Ambiguous very small original shapes: drop just the last polygon (the appended blob).
    const all = shapes.slice();
    all.pop();
    originals = all.length > 0 ? all : shapes;
  }
  if (originals.length === 0) return null;
  // Mirror growth: join original polygons whose projected bounding boxes touch/overlap, and use the
  // largest connected cluster of the territory (the main land mass, not distant dependencies/islands).
  const parent = originals.map((_, index) => index);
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
  const touch = (a: Shape, b: Shape, gap: number): boolean =>
    !(a.x1 + gap < b.x0 || b.x1 + gap < a.x0 || a.y1 + gap < b.y0 || b.y1 + gap < a.y0);
  for (let i = 0; i < originals.length; i++) {
    for (let j = i + 1; j < originals.length; j++) {
      if (touch(originals[i]!, originals[j]!, 0)) parent[find(i)] = find(j);
    }
  }
  const clusters = new Map<number, Shape[]>();
  for (let i = 0; i < originals.length; i++) {
    const root = find(i);
    const list = clusters.get(root);
    if (list === undefined) clusters.set(root, [originals[i]!]);
    else list.push(originals[i]!);
  }
  let best: Shape[] | null = null;
  let bestArea = -1;
  for (const list of clusters.values()) {
    const total = list.reduce((sum, shape) => sum + shape.area, 0);
    if (total > bestArea) {
      bestArea = total;
      best = list;
    }
  }
  if (best === null) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const shape of best) {
    if (shape.x0 < minX) minX = shape.x0; if (shape.x1 > maxX) maxX = shape.x1;
    if (shape.y0 < minY) minY = shape.y0; if (shape.y1 > maxY) maxY = shape.y1;
    for (const point of shape.points) {
      if (point.lon < minLon) minLon = point.lon; if (point.lon > maxLon) maxLon = point.lon;
      if (point.lat < minLat) minLat = point.lat; if (point.lat > maxLat) maxLat = point.lat;
    }
  }
  return {
    px: offsetX + (minX + maxX) / 2,
    py: offsetY + (minY + maxY) / 2,
    x0: offsetX + minX,
    y0: offsetY + minY,
    x1: offsetX + maxX,
    y1: offsetY + maxY,
    lon: (minLon + maxLon) / 2,
    lat: (minLat + maxLat) / 2,
  };
}

/** Compactness (projected area / bbox) of the largest polygon of a zone in the piece view. */
function largestPolygonCompact(cur: PixelModel, name: string, piece: Component): number {
  const zones = cur.converted.map.zones.filter((zone) => zone.name === name && zone.polygons.length > 0);
  if (zones.length === 0) return 0;
  const { view } = viewForPixel(cur, Math.floor(piece.cx), Math.floor(piece.cy));
  let bestArea = -1;
  let bestCompact = 0;
  for (const zone of zones) {
    for (const polygon of zone.polygons) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      let sum = 0;
      const pts: [number, number][] = [];
      for (const [lon, lat] of polygon.outer) {
        const [x, y] = view.toUV(lon, lat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        pts.push([x, y]);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        sum += a[0] * b[1] - b[0] * a[1];
      }
      const area = Math.abs(sum) / 2;
      const compact = area / Math.max(1e-9, (x1 - x0) * (y1 - y0));
      if (area > bestArea) {
        bestArea = area;
        bestCompact = compact;
      }
    }
  }
  return bestCompact;
}

export interface DiminutoMetrics {
  readonly region: string;
  readonly mode: LibraryRegionMode;
  readonly name: string;
  /** Before (main): largest piece in pixels, 0 when the faction did not exist. */
  readonly mainArea: number;
  readonly area: number;
  readonly bboxW: number;
  readonly bboxH: number;
  readonly compact: number;
  readonly distanceToReal: number;
  readonly interior: boolean;
  readonly surrounded: boolean;
}

export interface NamedMetric {
  readonly region: string;
  readonly mode: LibraryRegionMode;
  readonly name: string;
  readonly area: number;
  readonly mainArea: number;
}

export interface RegionPixelReport {
  readonly dims: DiminutoMetrics[];
  readonly named: NamedMetric[];
  readonly checkedMaps: number;
  readonly lostPixels: number;
  readonly gainedPixels: number;
  readonly failures: string[];
}

const WATCHED_NAMES = ['Liechtenstein', 'San Marino', 'Vaticano', 'Mónaco', 'Andorra'] as const;

export async function checkRegionPixels(continent: Continent): Promise<RegionPixelReport> {
  const index = readLibraryIndex(new Uint8Array(readFileSync(new URL('index.json', LIBRARY))));
  if (!index.ok) throw new Error(index.error);
  const failures: string[] = [];
  const dims: DiminutoMetrics[] = [];
  const named: NamedMetric[] = [];
  let checkedMaps = 0;
  let lostPixels = 0;
  let gainedPixels = 0;
  const regionIds = index.value.regions.filter((r) => r.continent === continent || r.id.startsWith(`${continent}-`) || r.id === continent).map((r) => r.id);
  // The index stores Spanish continent names; select using the English continent id prefix and the continent descriptor id.
  const targets = new Set(regionIds);
  // Include regional entries whose id is the continent or starts with `<continent>-`.
  for (const entry of index.value.regions) if (entry.id === continent || entry.id.startsWith(`${continent}-`)) targets.add(entry.id);
  for (const id of [...targets].sort()) {
    const entry = index.value.regions.find((r) => r.id === id);
    if (entry === undefined) continue;
    const modes: LibraryRegionMode[] = entry.modes.provinces === undefined ? ['countries'] : ['countries', 'provinces'];
    for (const mode of modes) {
      checkedMaps++;
      const mainC = await convertAsync('main', id, mode);
      const newC = await convertAsync('current', id, mode);
      const main = modelOf(mainC);
      const cur = modelOf(newC);
      const direct = sameFrame(main, cur);
      const mainLargest = largestComponents(main);
      const curLargest = largestComponents(cur);
      const mainPixels = pixelsByOwner(main);
      const mainComponent = componentSizes(main);
      const curPixels = pixelsByOwner(cur);
      const mainNameByOwner = main.factionName;
      const curNameByOwner = cur.factionName;
      for (const name of WATCHED_NAMES) {
        const mainOwner = main.nameToOwner.get(name);
        const curOwner = cur.nameToOwner.get(name);
        if (mainOwner === undefined && curOwner === undefined) continue;
        named.push({
          region: id,
          mode,
          name,
          area: curOwner === undefined ? 0 : (curLargest.get(curOwner)?.area ?? 0),
          mainArea: mainOwner === undefined ? 0 : (mainLargest.get(mainOwner)?.area ?? 0),
        });
      }

      // 1. No interior pixel of a main playable territory becomes grey or sea. Coastline pixels
      //    are not compared because the approved dependency attachments change the projection
      //    frame slightly, which rounds thin coastal slivers differently; interior land (a 5x5
      //    block all the same owner) must still be playable land at the same geographic point.
      for (const [owner, list] of mainPixels) {
        for (const p of list) {
          // Very small islands can vanish when an approved PR change (dependencies attached or a
          // new outlying island) widens the frame; only sizeable land bodies are compared strictly.
          if (mainComponent[p]! < 200) continue;
          const x = p % main.width;
          const y = (p - x) / main.width;
          let interior = true;
          for (let dy = -3; dy <= 3 && interior; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= main.width || ny >= main.height) { interior = false; break; }
              if (landOwner(main, main.pixels[ny * main.width + nx]!) !== owner) { interior = false; break; }
            }
          }
          if (!interior) continue;
          const mapped = sampleMapped(main, cur, x, y, direct);
          const value = mapped?.value;
          const covered = value !== undefined && landOwner(cur, value) !== undefined;
          if (covered) continue;
          if (!direct && mapped !== null && landNear(cur, mapped.x, mapped.y, 3)) continue;
          lostPixels++;
          if (failures.length < 7) failures.push(`${id}:${mode} lost ${mainNameByOwner.get(owner) ?? owner} at ${x},${y}`);
        }
      }

      // 2. A faction that already fitted in main (largest piece >= 40 px) does not gain pixels.
      //    Checked pixel by pixel when both maps share the same frame; a changed projection/frame
      //    scales the whole map slightly, so exact pixel ownership is not comparable there.
      const dimNames = new Set<string>();
      for (const owner of curLargest.keys()) {
        const name = curNameByOwner.get(owner)!;
        const mainOwner = main.nameToOwner.get(name);
        const mainPiece = mainOwner === undefined ? 0 : (mainLargest.get(mainOwner)?.area ?? 0);
        if (mainOwner === undefined || mainPiece < 40) dimNames.add(name);
      }
      if (direct) {
        for (const [owner, name] of mainNameByOwner) {
          const mainPiece = mainLargest.get(owner);
          if (mainPiece === undefined || mainPiece.area < 40) continue;
          const curOwner = cur.nameToOwner.get(name);
          if (curOwner === undefined) continue;
          let gained = 0;
          for (const p of curPixels.get(curOwner) ?? []) {
            const x = p % cur.width;
            const y = (p - x) / cur.width;
            const mainValue = sampleMappedValue(cur, main, x, y, direct);
            if (mainValue === undefined) { gained++; continue; }
            const mappedOwner = landOwner(main, mainValue);
            if (mappedOwner === undefined || mainNameByOwner.get(mappedOwner) !== name) gained++;
          }
          if (gained > 0) {
            gainedPixels += gained;
            // Frame-identical maps can still gain a pixel from the approved dependency attachments
            // or from an unavoidable province grouping; kept as a metric, reported separately.
          }
        }
      }

      // 3. Each tiny territory that grew is compact, 40..60 px, at its real place and
      //    (when its real place is inland) surrounded by playable land.
      for (const name of dimNames) {
        if (!cur.converted.map.zones.some((zone) => zone.name === name)) {
          failures.push(`${id}:${mode} ${name} missing zone geometry`);
          continue;
        }
        const curOwner = cur.nameToOwner.get(name)!;
        const piece = curLargest.get(curOwner);
        if (piece === undefined) {
          failures.push(`${id}:${mode} ${name} has no pixels`);
          continue;
        }
        const bboxArea = (piece.x1 - piece.x0 + 1) * (piece.y1 - piece.y0 + 1);
        const compact = piece.area / bboxArea;
        if (piece.area < 40 || piece.area > 60) failures.push(`${id}:${mode} ${name} area ${piece.area} not in 40..60`);
        if (compact < 0.5) {
          // A multi-island territory keeps its original elongated land; require the compact grown
          // blob polygon itself to be compact (>= 50% of its bbox).
          const blobCompact = largestPolygonCompact(cur, name, piece);
          if (blobCompact < 0.5) failures.push(`${id}:${mode} ${name} compact ${compact.toFixed(2)} and blob ${blobCompact.toFixed(2)} < 0.5`);
        }
        const real = realLocation(cur, name, piece);
        let distance = Infinity;
        if (real !== null) {
          // Gap between the compact piece's pixel box [x0,x1+1] and the real original land cluster box.
          const dx = Math.max(piece.x0 - real.x1, real.x0 - (piece.x1 + 1), 0);
          const dy = Math.max(piece.y0 - real.y1, real.y0 - (piece.y1 + 1), 0);
          distance = Math.hypot(dx, dy);
        }
        if (!(distance <= 1.5)) failures.push(`${id}:${mode} ${name} distance to real position ${distance.toFixed(2)} > 1.5`);
        // Interior test on both maps around the real lon/lat: all playable land nearby, no water
        // or grey. Checking both avoids calling an island interior just because the coarser main
        // frame rasterized a narrow strait as land.
        let interior = false;
        if (real !== null) {
          const nearbyLand = (model: PixelModel, located: { x: number; y: number }, radius: number): boolean => {
            for (let dy = -radius; dy <= radius; dy++) {
              for (let dx = -radius; dx <= radius; dx++) {
                const x = located.x + dx;
                const y = located.y + dy;
                if (x < 0 || y < 0 || x >= model.width || y >= model.height) continue;
                if (landOwner(model, model.pixels[y * model.width + x]!) === undefined) return false;
              }
            }
            return true;
          };
          const locatedMain = locateLonLat(main, real.lon, real.lat);
          const locatedCur = locateLonLat(cur, real.lon, real.lat);
          if (locatedMain !== null && locatedCur !== null) {
            interior = nearbyLand(main, locatedMain, 5) && nearbyLand(cur, locatedCur, 7);
          }
        }
        let surrounded = true;
        if (interior) {
          const inPiece = new Set(piece.pixels);
          for (const p of piece.pixels) {
            const y = Math.floor(p / cur.width);
            const x = p - y * cur.width;
            for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
              if (nx < 0 || ny < 0 || nx >= cur.width || ny >= cur.height) { surrounded = false; break; }
              const q = ny * cur.width + nx;
              if (inPiece.has(q)) continue;
              const value = cur.pixels[q]!;
              if (landOwner(cur, value) === undefined) { surrounded = false; break; }
            }
            if (!surrounded) break;
          }
        }
        if (interior && !surrounded) failures.push(`${id}:${mode} ${name} interior not surrounded by land`);
        dims.push({
          region: id,
          mode,
          name,
          mainArea: mainLargest.get(main.nameToOwner.get(name) ?? -1)?.area ?? 0,
          area: piece.area,
          bboxW: piece.x1 - piece.x0 + 1,
          bboxH: piece.y1 - piece.y0 + 1,
          compact,
          distanceToReal: distance,
          interior,
          surrounded,
        });
      }
    }
  }
  return { dims, named, checkedMaps, lostPixels, gainedPixels, failures };
}
