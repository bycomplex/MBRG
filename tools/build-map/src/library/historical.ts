// Spec 052 map library: historical maps from Cliopatria (Seshat Global History Databank, CC BY 4.0).
// Takes the reviewed table of year + zone + frame + Spanish faction names, keeps the active leaf polities
// (no RELATION rows, no parent aggregates in parentheses), clips them with ample margin around the frame and
// crops the final map to the frame in the projection (params.crop) so territories reach the rectangular border.
// Reuses the region machinery: shared grey context, automatic sea, compact grid, colours, far pieces and insets.
// Pure and deterministic: no file system, no clock, no randomness.

import { isValidName, uniqueEnglishNames } from '@mbrg/shared';
import { differing } from './english';
import type { Curation, CropRect, InsetEntry, Params, SeaEntry } from '../importer/curation';
import type { ImportError, ImportFailure } from '../importer/import';
import { convertMap, type Converted } from '../importer/import';
import { checkCuration } from '../importer/check-curation';
import { belowMinSize, type TerritoryInfo } from '../importer/min-size';
import type { SourceInput } from '../importer/read-source';
import type { ImportFeature } from '../importer/types';
import { encodeRing, gridToClosedLonLat, niceStep, quantizeRing, type LonLat } from './encoding';
import {
  LIBRARY_DEFAULTS,
  MAX_DIRECTION_MISS,
  featuresOf,
  landKeysByNumbering,
  makeCuration,
  planInsets,
  widenedParams,
  type LibraryContext,
  type WZone,
} from './country';
import { LIBRARY_CONTEXT_FILE } from './context';
import { quantizeWZone } from './region';
import { assignLibraryColors, convertedTouching, type ColorFaction, type ConvertedTouching } from './colors';
import { planAutoSea } from './sea';
import { libraryCropAround, LIBRARY_CROP_MARGIN_SHARE, type CropContentBox } from './crop';
import { renderRegionThumb, THUMB_CONVERSION_MARGIN, THUMB_HEIGHT, THUMB_WIDTH } from './thumb';
import { encodePalettePng } from '../io/palette-png';
import { polygonBbox, readGeometryPolygons, type RawPolygon, type RawZone } from './zones';

export type Frame = readonly [number, number, number, number];

/** One leaf Cliopatria polity with its inclusive year range and raw geometry. */
export interface ClioPolity {
  name: string;
  fromYear: number;
  toYear: number;
  polygons: RawPolygon[];
}

export interface CliopatriaData {
  polities: ClioPolity[];
  /** RELATION rows discarded (not polities). */
  relationRows: number;
  /** Parent aggregate POLITY rows in parentheses targeted by MemberOf, discarded. */
  aggregateRows: number;
  /** Leaf POLITY rows kept before year/frame selection. */
  leafRows: number;
}

export const CLIOPATRIA_SOURCE_ID = 'cliopatria';
export const CLIOPATRIA_REPOSITORY = 'Seshat-Global-History-Databank/cliopatria';
export const CLIOPATRIA_URL = 'https://github.com/Seshat-Global-History-Databank/cliopatria';
export const CLIOPATRIA_COMMIT = '04b4e06b';
export const CLIOPATRIA_DOWNLOAD_URL =
  'https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/04b4e06b/cliopatria.geojson.zip';
export const CLIOPATRIA_LICENCE = 'CC BY 4.0';
export const CLIOPATRIA_LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/';
export const CLIOPATRIA_DOI = '10.1038/s41597-025-04516-9';
export const CLIOPATRIA_CREDIT =
  'Cliopatria, Seshat Global History Databank (CC BY 4.0, doi:10.1038/s41597-025-04516-9); filtered and simplified.';

/** Ample geographic margin around the reviewed frame so every polity that crosses the cropped map continues past its border. */
const CLIP_MARGIN_MIN_DEGREES = 35;
const CLIP_MARGIN_SHARE = 0.5;

export interface HistoricalSource {
  id: string;
  repository: string;
  commit: string;
  url: string;
  downloadUrl: string;
  licence: string;
  licenceUrl: string;
  doi: string;
  credit: string;
  zipSha256: string;
  geojsonSha256: string;
}

export interface HistoricalMapSpec {
  id: string;
  name: string;
  year: number;
  zone: string;
  zoneName: string;
  frame: Frame;
  names: Record<string, string>;
  /** Reviewed short labels shown on the map, only where the full Spanish name is not already short. */
  shortNames: Record<string, string>;
  /** Source-row notes (anomalies, renames, merges) kept with the reviewed table. */
  notes: Record<string, string>;
  /** Active source rows left out on purpose (for example a stray polygon of another place). */
  ignore: string[];
  /** Active source rows whose geometry is merged into another reviewed zone (source key -> target key). */
  mergeInto: Record<string, string>;
}

export const MAX_SHORT_NAME_LETTERS = 14;

/** Counts Unicode letters only, so spaces, hyphens and punctuation do not count against the short label limit. */
export function shortNameLetterCount(text: string): number {
  let count = 0;
  for (const ch of text) if (/^\p{L}$/u.test(ch)) count++;
  return count;
}

export interface HistoricalTable {
  v: 1;
  source: HistoricalSource;
  maps: HistoricalMapSpec[];
}

/** One stored historical map file, same shape the web reads for a single map (country-like compact file). */
export interface StoredHistorical {
  v: 1;
  id: string;
  name: string;
  nameEn?: string;
  /** `ne` only where the English name differs from `n`; `sne` wherever there is an English short label worth keeping. */
  zones: { k: string; n: string; ne?: string; sn?: string; sne?: string; col?: string }[];
  grid: number;
  geometry: [number, string[][]][];
  params: Params;
  insets: InsetEntry[];
  seas?: SeaEntry[];
  exclude: string[];
}

export interface HistoricalExcluded {
  key: string;
  name: string;
}

export interface HistoricalReport {
  id: string;
  name: string;
  year: number;
  zone: string;
  zoneName: string;
  ok: boolean;
  /** Active leaf rows whose bounding box touches the frame. */
  sourceFactions: number;
  /** Named zones clipped to the frame before conversion. */
  factions: number;
  playable: number;
  excluded: HistoricalExcluded[];
  /** Names lost for being too small to read (below minPieceSize or vanished on the grid). */
  lostSmall: string[];
  /** Active polities whose geometry does not intersect the frame at all. */
  outsideFrame: string[];
  droppedPieces: number;
  insets: number;
  bytes: number;
  thumbBytes?: number;
  params: Params;
  attempts: number;
  seas?: number;
  error?: string;
}

export type HistoricalOutcome =
  | { ok: true; file: StoredHistorical; bytes: Uint8Array; thumb?: Uint8Array; report: HistoricalReport }
  | { ok: false; report: HistoricalReport; errors: ImportError[] };

export interface HistoricalBuildOptions {
  /** English zone name, faction names and short labels of this map, by zone key. */
  english?: { zoneName: string; names: Readonly<Record<string, string>>; shortNames: Readonly<Record<string, string>> };
  /** Image side; 2048 scaled by the clip margin in the real library, smaller only in tests. */
  side?: number;
  margin?: number;
  minPieceSize?: number;
  context?: LibraryContext;
  /** Render the PNG thumbnail from the final converted raster (default true). */
  thumbnail?: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function own(value: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

const SOURCE_FIELDS = [
  'id',
  'repository',
  'commit',
  'url',
  'downloadUrl',
  'licence',
  'licenceUrl',
  'doi',
  'credit',
  'zipSha256',
  'geojsonSha256',
] as const;

/** Validates the reviewed historical table and rejects any other source or licence. */
export function parseHistoricalTable(raw: unknown): HistoricalTable {
  if (!isObject(raw)) throw new Error('historical-table:not-object');
  if (own(raw, 'v') !== 1) throw new Error('historical-table:v');
  const sourceRaw = own(raw, 'source');
  if (!isObject(sourceRaw)) throw new Error('historical-table:source');
  for (const key of Object.keys(sourceRaw)) {
    if (!(SOURCE_FIELDS as readonly string[]).includes(key)) throw new Error(`historical-table:source.${key}`);
  }
  const text = (key: (typeof SOURCE_FIELDS)[number]): string => {
    const value = own(sourceRaw, key);
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`historical-table:source.${key}`);
    return value;
  };
  const source: HistoricalSource = {
    id: text('id'),
    repository: text('repository'),
    commit: text('commit'),
    url: text('url'),
    downloadUrl: text('downloadUrl'),
    licence: text('licence'),
    licenceUrl: text('licenceUrl'),
    doi: text('doi'),
    credit: text('credit'),
    zipSha256: text('zipSha256').toLowerCase(),
    geojsonSha256: text('geojsonSha256').toLowerCase(),
  };
  if (source.id !== CLIOPATRIA_SOURCE_ID) throw new Error(`historical-table:forbidden-source:${source.id}`);
  if (source.repository !== CLIOPATRIA_REPOSITORY) throw new Error(`historical-table:forbidden-repository:${source.repository}`);
  if (source.url !== CLIOPATRIA_URL) throw new Error(`historical-table:forbidden-url:${source.url}`);
  if (source.downloadUrl !== CLIOPATRIA_DOWNLOAD_URL) throw new Error(`historical-table:forbidden-download-url:${source.downloadUrl}`);
  if (source.commit !== CLIOPATRIA_COMMIT) throw new Error(`historical-table:forbidden-commit:${source.commit}`);
  if (source.licence !== CLIOPATRIA_LICENCE) throw new Error(`historical-table:forbidden-licence:${source.licence}`);
  if (source.licenceUrl !== CLIOPATRIA_LICENCE_URL) throw new Error(`historical-table:forbidden-licence-url:${source.licenceUrl}`);
  if (source.doi !== CLIOPATRIA_DOI) throw new Error(`historical-table:forbidden-doi:${source.doi}`);
  if (source.credit !== CLIOPATRIA_CREDIT) throw new Error('historical-table:credit');
  if (!/^[0-9a-f]{64}$/.test(source.zipSha256) || !/^[0-9a-f]{64}$/.test(source.geojsonSha256)) {
    throw new Error('historical-table:sha256');
  }
  const mapsRaw = own(raw, 'maps');
  if (!Array.isArray(mapsRaw) || mapsRaw.length === 0) throw new Error('historical-table:maps');
  const maps: HistoricalMapSpec[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < mapsRaw.length; i++) {
    const item: unknown = mapsRaw[i];
    const path = `historical-table:maps[${i}]`;
    if (!isObject(item)) throw new Error(path);
    const year = own(item, 'year');
    const zone = own(item, 'zone');
    const zoneName = own(item, 'zoneName');
    const frame = own(item, 'frame');
    const namesRaw = own(item, 'names');
    if (typeof year !== 'number' || !Number.isSafeInteger(year) || year < -5000 || year > 3000) throw new Error(`${path}.year`);
    if (typeof zone !== 'string' || !/^[a-z][a-z0-9-]*$/.test(zone)) throw new Error(`${path}.zone`);
    if (typeof zoneName !== 'string' || !isValidName(zoneName)) throw new Error(`${path}.zoneName`);
    if (
      !Array.isArray(frame) ||
      frame.length !== 4 ||
      !frame.every((value) => typeof value === 'number' && Number.isFinite(value))
    ) {
      throw new Error(`${path}.frame`);
    }
    const [west, south, east, north] = frame as number[];
    if (west! >= east! || south! >= north! || west! < -180 || east! > 180 || south! < -90 || north! > 90) {
      throw new Error(`${path}.frame`);
    }
    if (!isObject(namesRaw)) throw new Error(`${path}.names`);
    const names: Record<string, string> = {};
    for (const [key, value] of Object.entries(namesRaw)) {
      if (key.trim() === '') throw new Error(`${path}.names`);
      if (typeof value !== 'string' || !isValidName(value)) throw new Error(`${path}.names.${key}`);
      names[key] = value;
    }
    const shortNames: Record<string, string> = {};
    const fullNames = new Set(Object.values(names));
    const seenShorts = new Set<string>();
    const shortRaw = own(item, 'shortNames');
    if (shortRaw !== undefined) {
      if (!isObject(shortRaw)) throw new Error(`${path}.shortNames`);
      for (const [key, value] of Object.entries(shortRaw)) {
        if (!Object.hasOwn(names, key)) throw new Error(`${path}.shortNames.${key}:not-named`);
        if (typeof value !== 'string' || !isValidName(value)) throw new Error(`${path}.shortNames.${key}`);
        if (shortNameLetterCount(value) > MAX_SHORT_NAME_LETTERS) throw new Error(`${path}.shortNames.${key}:length`);
        if (value === names[key]) throw new Error(`${path}.shortNames.${key}:same-as-name`);
        if (fullNames.has(value)) throw new Error(`${path}.shortNames.${key}:another-name`);
        if (seenShorts.has(value)) throw new Error(`${path}.shortNames.${key}:duplicate`);
        seenShorts.add(value);
        shortNames[key] = value;
      }
    }
    const ignore: string[] = [];
    const ignoreRaw = own(item, 'ignore');
    if (ignoreRaw !== undefined) {
      if (!Array.isArray(ignoreRaw)) throw new Error(`${path}.ignore`);
      for (let j = 0; j < ignoreRaw.length; j++) {
        const key: unknown = ignoreRaw[j];
        if (typeof key !== 'string' || key.trim() === '' || ignore.includes(key)) throw new Error(`${path}.ignore[${j}]`);
        if (Object.hasOwn(names, key)) throw new Error(`${path}.ignore[${j}]:named`);
        ignore.push(key);
      }
    }
    const mergeInto: Record<string, string> = {};
    const mergeRaw = own(item, 'mergeInto');
    if (mergeRaw !== undefined) {
      if (!isObject(mergeRaw)) throw new Error(`${path}.mergeInto`);
      for (const [source, target] of Object.entries(mergeRaw)) {
        if (source.trim() === '' || typeof target !== 'string' || target.trim() === '') {
          throw new Error(`${path}.mergeInto.${source}`);
        }
        if (Object.hasOwn(names, source)) throw new Error(`${path}.mergeInto.${source}:named`);
        if (ignore.includes(source)) throw new Error(`${path}.mergeInto.${source}:ignored`);
        if (!Object.hasOwn(names, target)) throw new Error(`${path}.mergeInto.${source}:target`);
        mergeInto[source] = target;
      }
      for (const source of Object.keys(mergeInto)) {
        if (Object.hasOwn(mergeInto, mergeInto[source]!)) throw new Error(`${path}.mergeInto.${source}:chained`);
      }
    }
    const notes: Record<string, string> = {};
    const notesRaw = own(item, 'notes');
    if (notesRaw !== undefined) {
      if (!isObject(notesRaw)) throw new Error(`${path}.notes`);
      const known = new Set([...Object.keys(names), ...ignore, ...Object.keys(mergeInto)]);
      for (const [key, value] of Object.entries(notesRaw)) {
        if (!known.has(key) || typeof value !== 'string' || value.trim() === '') throw new Error(`${path}.notes.${key}`);
        notes[key] = value;
      }
    }
    const id = `${year}-${zone}`;
    if (ids.has(id)) throw new Error(`${path}.id:${id}`);
    ids.add(id);
    maps.push({
      id,
      name: `${zoneName} ${year}`,
      year,
      zone,
      zoneName,
      frame: [west!, south!, east!, north!],
      names,
      shortNames,
      notes,
      ignore,
      mergeInto,
    });
  }
  return { v: 1, source, maps };
}

/**
 * Reads the Cliopatria GeoJSON: keeps leaf POLITY rows (drops RELATION rows and the parent aggregate POLITY
 * rows in parentheses targeted by `MemberOf`), with their inclusive year range and raw polygons.
 */
export function readCliopatria(source: unknown): CliopatriaData {
  if (!isObject(source) || !Array.isArray(own(source, 'features'))) throw new Error('cliopatria:not-feature-collection');
  const features = own(source, 'features') as unknown[];
  const rows: { name: string; fromYear: number; toYear: number; polygons: RawPolygon[]; memberOf: string[] }[] = [];
  const memberTargets = new Set<string>();
  let relationRows = 0;
  for (const raw of features) {
    if (!isObject(raw)) continue;
    const props = own(raw, 'properties');
    if (!isObject(props)) continue;
    const type = own(props, 'Type');
    if (type === 'RELATION') {
      relationRows++;
      continue;
    }
    if (type !== 'POLITY') continue;
    const name = own(props, 'Name');
    if (typeof name !== 'string' || name.trim() === '') continue;
    const memberRaw = own(props, 'MemberOf');
    const memberOf: string[] = [];
    if (typeof memberRaw === 'string' && memberRaw.trim() !== '') {
      for (const part of memberRaw.split(';')) {
        const target = part.trim();
        if (target !== '') {
          memberOf.push(target);
          memberTargets.add(target);
        }
      }
    }
    const fromYear = own(props, 'FromYear');
    const toYear = own(props, 'ToYear');
    if (typeof fromYear !== 'number' || typeof toYear !== 'number' || !Number.isFinite(fromYear) || !Number.isFinite(toYear)) {
      throw new Error(`cliopatria:years:${name}`);
    }
    const rawGeometry = own(raw, 'geometry');
    const geometry = isObject(rawGeometry) ? rawGeometry : null;
    if (geometry === null) continue;
    const geometryValue: Record<string, unknown> = {
      type: own(geometry, 'type'),
      coordinates: own(geometry, 'coordinates'),
    };
    const polygons = readGeometryPolygons(geometryValue);
    if (polygons === null) throw new Error(`cliopatria:geometry:${name}`);
    rows.push({ name, fromYear, toYear, polygons, memberOf });
  }
  // Parent aggregates are the POLITY rows in parentheses targeted by MemberOf: members overlap them exactly.
  const aggregateNames = new Set<string>();
  for (const row of rows) {
    if (!row.name.startsWith('(')) continue;
    if (memberTargets.has(row.name)) aggregateNames.add(row.name);
  }
  let aggregateRows = 0;
  const polities: ClioPolity[] = [];
  for (const row of rows) {
    if (aggregateNames.has(row.name)) {
      aggregateRows++;
      continue;
    }
    polities.push({
      name: row.name,
      fromYear: row.fromYear,
      toYear: row.toYear,
      polygons: row.polygons,
    });
  }
  return { polities, relationRows, aggregateRows, leafRows: polities.length };
}

type Boundary = (point: LonLat) => boolean;
type Intersect = (a: LonLat, b: LonLat) => LonLat;

function clipRingEdge(points: readonly LonLat[], inside: Boundary, cut: Intersect): LonLat[] {
  if (points.length === 0) return [];
  const out: LonLat[] = [];
  let previous = points[points.length - 1]!;
  let previousInside = inside(previous);
  for (const current of points) {
    const currentInside = inside(current);
    if (currentInside) {
      if (!previousInside) out.push(cut(previous, current));
      out.push(current);
    } else if (previousInside) {
      out.push(cut(previous, current));
    }
    previous = current;
    previousInside = currentInside;
  }
  return out;
}

function openRing(ring: readonly LonLat[]): LonLat[] {
  if (ring.length <= 1) return [...ring];
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  return first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : [...ring];
}

function closeRing(points: readonly LonLat[]): LonLat[] {
  const out = [...points];
  if (out.length === 0) return out;
  const first = out[0]!;
  const last = out[out.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  return out;
}

function ringArea(ring: readonly LonLat[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

/** Sutherland-Hodgman clip of one ring to an axis-aligned lon/lat frame; returns a closed ring or null. */
export function clipRingToFrame(ring: readonly LonLat[], frame: Frame): LonLat[] | null {
  const [west, south, east, north] = frame;
  let points = openRing(ring);
  if (points.length < 3) return null;
  const edges: [Boundary, Intersect][] = [
    [(p) => p[0] >= west, (a, b) => [west, a[1] + ((west - a[0]) * (b[1] - a[1])) / (b[0] - a[0])]],
    [(p) => p[0] <= east, (a, b) => [east, a[1] + ((east - a[0]) * (b[1] - a[1])) / (b[0] - a[0])]],
    [(p) => p[1] >= south, (a, b) => [a[0] + ((south - a[1]) * (b[0] - a[0])) / (b[1] - a[1]), south]],
    [(p) => p[1] <= north, (a, b) => [a[0] + ((north - a[1]) * (b[0] - a[0])) / (b[1] - a[1]), north]],
  ];
  for (const [inside, cut] of edges) {
    points = clipRingEdge(points, inside, cut);
    if (points.length < 3) return null;
  }
  const deduped: LonLat[] = [];
  for (const point of points) {
    const previous = deduped[deduped.length - 1];
    if (previous !== undefined && previous[0] === point[0] && previous[1] === point[1]) continue;
    deduped.push(point);
  }
  if (deduped.length > 1) {
    const first = deduped[0]!;
    const last = deduped[deduped.length - 1]!;
    if (first[0] === last[0] && first[1] === last[1]) deduped.pop();
  }
  if (deduped.length < 3) return null;
  const closed = closeRing(deduped);
  if (!(ringArea(closed) > 1e-9)) return null;
  return closed;
}

/** Clips a polity's polygons to the frame, dropping polygons and holes that vanish. */
export function clipPolygonsToFrame(polygons: readonly RawPolygon[], frame: Frame): RawPolygon[] {
  const [west, south, east, north] = frame;
  const out: RawPolygon[] = [];
  for (const polygon of polygons) {
    const box = polygonBbox(polygon);
    if (box === null) continue;
    if (box.east < west || box.west > east || box.north < south || box.south > north) continue;
    if (box.west >= west && box.east <= east && box.south >= south && box.north <= north) {
      out.push({ outer: closeRing(openRing(polygon.outer)), holes: polygon.holes.map((hole) => closeRing(openRing(hole))) });
      continue;
    }
    const outer = clipRingToFrame(polygon.outer, frame);
    if (outer === null) continue;
    const holes: LonLat[][] = [];
    for (const hole of polygon.holes) {
      const clipped = clipRingToFrame(hole, frame);
      if (clipped !== null) holes.push(clipped);
    }
    out.push({ outer, holes });
  }
  return out;
}

function intersectsFrame(polygons: readonly RawPolygon[], frame: Frame): boolean {
  const [west, south, east, north] = frame;
  for (const polygon of polygons) {
    const box = polygonBbox(polygon);
    if (box === null) continue;
    if (box.east >= west && box.west <= east && box.north >= south && box.south <= north) return true;
  }
  return false;
}

/** Ample clip frame around a reviewed frame: data continues far outside so the projection crop cuts straight borders. */
export function generousClipFrame(frame: Frame): Frame {
  const span = Math.max(frame[2] - frame[0], frame[3] - frame[1]);
  const pad = Math.max(CLIP_MARGIN_MIN_DEGREES, span * CLIP_MARGIN_SHARE);
  return [
    Math.max(-180, frame[0] - pad),
    Math.max(-89, frame[1] - pad),
    Math.min(180, frame[2] + pad),
    Math.min(89, frame[3] + pad),
  ];
}

/** Drops whole pieces far from the reviewed frame (overseas colonies, another continent) while keeping every piece
 * inside or near the frame (Cyprus, Zealand, Iceland): piece boxes are never compared against one chosen main piece. */
export function dropFarPiecesFromFrame(
  polygons: readonly RawPolygon[],
  frame: Frame,
  maxGap = 15,
): { polygons: RawPolygon[]; dropped: number } {
  const kept: RawPolygon[] = [];
  let dropped = 0;
  for (const polygon of polygons) {
    const box = polygonBbox(polygon);
    if (box === null) {
      kept.push(polygon);
      continue;
    }
    const dx = Math.max(0, frame[0] - box.east, box.west - frame[2]);
    const dy = Math.max(0, frame[1] - box.north, box.south - frame[3]);
    const gap = Math.hypot(dx, dy);
    if (gap > maxGap) dropped++;
    else kept.push(polygon);
  }
  return { polygons: kept, dropped };
}

function quantizeRawPolygons(polygons: readonly RawPolygon[], step: number): RawPolygon[] {
  const out: RawPolygon[] = [];
  for (const polygon of polygons) {
    const gridOuter = quantizeRing(polygon.outer, step);
    if (gridOuter.length === 0) continue;
    const gridHoles = polygon.holes.map((hole) => quantizeRing(hole, step)).filter((hole) => hole.length > 0);
    out.push({
      outer: gridToClosedLonLat(gridOuter, step) as LonLat[],
      holes: gridHoles.map((hole) => gridToClosedLonLat(hole, step) as LonLat[]),
    });
  }
  return out;
}

function zoneFactions(zones: readonly WZone[]): ColorFaction[] {
  return zones.map((zone) => ({ key: zone.key, polygons: zone.polygons.map((p) => ({ outer: p.outer })) }));
}

function errorKinds(errors: readonly ImportError[]): string {
  const kinds: string[] = [];
  for (const error of errors) if (!kinds.includes(error.kind)) kinds.push(error.kind);
  return kinds.join(',');
}

export interface HistoricalPrepare {
  /** Zones clipped to the ample frame (geometry keeps going well past the final map border; no piece is dropped). */
  zones: RawZone[];
  /** Polygons of every zone clipped to the reviewed frame, used only to measure the final rectangular crop. */
  reference: Map<string, RawPolygon[]>;
  outsideFrame: string[];
  sourceFactions: number;
  droppedPieces: number;
}

/** Selects the active polities of one map, applies the reviewed Spanish names and clips them to the ample frame. */
export function prepareHistoricalZones(
  data: CliopatriaData,
  spec: HistoricalMapSpec,
): { ok: true; value: HistoricalPrepare } | { ok: false; error: string } {
  const seenNames = new Set<string>();
  for (const spanish of Object.values(spec.names)) {
    if (seenNames.has(spanish)) return { ok: false, error: `duplicate-table-name:${spanish}` };
    seenNames.add(spanish);
  }
  const ignored = new Set(spec.ignore);
  const clipFrame = generousClipFrame(spec.frame);
  const raw: RawZone[] = [];
  const zoneByKey = new Map<string, RawZone>();
  const reference = new Map<string, RawPolygon[]>();
  const outsideFrame: string[] = [];
  const seenSources = new Set<string>();
  let sourceFactions = 0;
  for (const polity of data.polities) {
    if (polity.fromYear > spec.year || spec.year > polity.toYear) continue;
    if (!intersectsFrame(polity.polygons, spec.frame)) continue;
    sourceFactions++;
    if (ignored.has(polity.name)) continue;
    const refClipped = clipPolygonsToFrame(polity.polygons, spec.frame);
    if (refClipped.length === 0) {
      outsideFrame.push(polity.name);
      continue;
    }
    const targetKey = spec.mergeInto[polity.name] ?? polity.name;
    const spanish = spec.names[targetKey];
    if (spanish === undefined) return { ok: false, error: `name-not-in-table:${targetKey}` };
    if (seenSources.has(polity.name)) return { ok: false, error: `duplicate-active-polity:${polity.name}` };
    const clipped = clipPolygonsToFrame(polity.polygons, clipFrame);
    if (clipped.length === 0) {
      outsideFrame.push(polity.name);
      continue;
    }
    seenSources.add(polity.name);
    const existing = zoneByKey.get(targetKey);
    if (existing !== undefined) {
      existing.polygons.push(...clipped);
      reference.get(targetKey)!.push(...refClipped);
      continue;
    }
    const zone: RawZone = { key: targetKey, name: spanish, sourceName: targetKey, polygons: clipped };
    zoneByKey.set(targetKey, zone);
    raw.push(zone);
    reference.set(targetKey, refClipped);
  }
  if (raw.length < 2) return { ok: false, error: 'too-few-polities' };
  let droppedPieces = 0;
  const zones = raw.map((zone) => {
    const kept = dropFarPiecesFromFrame(zone.polygons, spec.frame);
    droppedPieces += kept.dropped;
    return { ...zone, polygons: kept.polygons };
  });
  return { ok: true, value: { zones, reference, outsideFrame, sourceFactions, droppedPieces } };
}

interface PreparedHistoricalConversion {
  params: Params;
  curation: Curation;
  contextInput: SourceInput[];
  seas: SeaEntry[];
}

type PreparedHistoricalOutcome = { ok: true; value: PreparedHistoricalConversion } | { ok: false; error: string };

/** Historical version of the library conversion setup: seeds every water body touching selected land (Marmara, Azov...). */
function prepareHistoricalConversion(
  features: readonly ImportFeature[],
  zones: readonly WZone[],
  excluded: ReadonlySet<string>,
  params: Params,
  insets: InsetEntry[],
  context: LibraryContext | undefined,
): PreparedHistoricalOutcome {
  const initial = makeCuration(zones, excluded, params, insets);
  if (context === undefined) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  const checked = checkCuration(features, initial);
  if (!checked.ok) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  const auto = planAutoSea({
    selected: checked.value.selection.selected,
    other: checked.value.selection.other,
    context: context.polygons,
    params,
    insets,
    seedSingleLand: true,
  });
  if (!auto.ok) return { ok: false, error: `auto-sea:${auto.error}` };
  if (auto.seeds.length === 0) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  const existingTiling = params.tiling === false || params.tiling === undefined ? { zones: new Map<string, number>() } : params.tiling;
  const seaParams: Params = {
    ...params,
    tiling: { ...existingTiling, targetTiles: Math.max(1, Math.round(checked.value.selection.selected.length * 1.5)) },
    enclosedReach: 1,
  };
  const curation = makeCuration(zones, excluded, seaParams, insets, [LIBRARY_CONTEXT_FILE], auto.seeds);
  return {
    ok: true,
    value: {
      params: seaParams,
      curation,
      contextInput: [{ file: LIBRARY_CONTEXT_FILE, bytes: context.bytes }],
      seas: auto.seeds,
    },
  };
}

/** Pixel box (full frame) of the reviewed-frame-clipped reference polygons of the playable zones in this view. */
function historicalContentBox(
  outcome: Converted,
  reference: ReadonlyMap<string, RawPolygon[]>,
  excluded: ReadonlySet<string>,
): CropContentBox | undefined {
  const view = outcome.details.views.main;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [key, polygons] of reference) {
    if (excluded.has(key)) continue;
    for (const polygon of polygons) {
      for (const ring of [polygon.outer, ...polygon.holes]) {
        for (const [lon, lat] of ring) {
          const [u, v] = view.toUV(lon, lat);
          if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
    }
  }
  if (!(maxU >= minU) || !(maxV >= minV)) return undefined;
  const side = outcome.width;
  const minX = Math.max(0, Math.floor(minU));
  const maxX = Math.min(side - 1, Math.ceil(maxU) - 1);
  const minY = Math.max(0, Math.floor(minV));
  const maxY = Math.min(side - 1, Math.ceil(maxV) - 1);
  if (maxX < minX || maxY < minY) return undefined;
  return { minX, minY, maxX, maxY };
}

/** Land zones of the cropped map whose largest 4-connected piece is below the readability size. */
function belowMinLandZones(
  outcome: Converted,
  features: readonly ImportFeature[],
  curation: Curation,
  zones: readonly WZone[],
  minPieceSize: number,
): string[] {
  const keyOf = landKeysByNumbering(features, curation);
  const zoneKeys = new Set(zones.map((zone) => zone.key));
  const infos: TerritoryInfo[] = [];
  for (const entry of outcome.map.territories) {
    if ('kind' in entry) continue;
    const key = keyOf.get(entry.id) ?? String(entry.id);
    infos.push({ id: entry.id, key, name: key });
  }
  const below = belowMinSize(outcome.width, outcome.pixels, infos, minPieceSize);
  return below.filter((item) => zoneKeys.has(item.territory)).map((item) => item.territory);
}

export interface HistoricalSolveResult {
  ok: boolean;
  params: Params;
  insets: InsetEntry[];
  seas: SeaEntry[];
  excluded: Set<string>;
  attempts: number;
  error?: string;
  errors: ImportError[];
  touching?: ConvertedTouching;
  outcome?: Converted;
}

/** Historical version of the region solve loop: ample clipped data, projection crop at the reviewed frame, readable final map. */
function solveHistoricalMode(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  sourceBytes: Uint8Array,
  baseExcluded: ReadonlySet<string>,
  baseParams: Params,
  reference: ReadonlyMap<string, RawPolygon[]>,
  context?: LibraryContext,
  readabilityLog?: Set<string>,
): HistoricalSolveResult {
  const excluded = new Set(baseExcluded);
  let params: Params = { ...baseParams };
  let insets: InsetEntry[] = [];
  let seas: SeaEntry[] = [];
  const basePlanParams: Params = { ...params };
  const planAt = (margin: number) =>
    planInsets(zones, features, excluded, widenedParams(basePlanParams, margin), {
      ...(context === undefined ? {} : { context }),
      clusterOrder: 'area',
      mergeMinZones: 1,
      minInsetPiecePixels: Math.max(1, params.minPieceSize * 1.02),
      compact: false,
    });
  let planned = planAt(params.margin);
  if (planned.error === undefined && (!planned.complete || planned.worst > MAX_DIRECTION_MISS)) {
    const first = Math.round(basePlanParams.margin * 100);
    const last = 50;
    const acceptable = (value: ReturnType<typeof planAt>): boolean =>
      value.error === undefined && value.complete === true && value.worst <= MAX_DIRECTION_MISS;
    const accept = (margin: number): ReturnType<typeof planAt> | null => {
      const candidate = planAt(margin);
      if (!acceptable(candidate)) return null;
      planned = candidate;
      params = widenedParams(basePlanParams, margin);
      return candidate;
    };
    const margins: { c: number; margin: number }[] = [];
    for (let c = first + 1; c <= last; c++) margins.push({ c, margin: c === last ? Math.max(c / 100, 0.5) : c / 100 });
    for (const { c, margin } of margins.filter((entry) => (entry.c - first) % 2 === 0)) {
      if (accept(margin) !== null) {
        const previous = margin - 0.01;
        if (previous > basePlanParams.margin + 1e-9) accept(previous);
        break;
      }
    }
    if (!acceptable(planned)) {
      for (const { margin } of margins.filter((entry) => (entry.c - first) % 2 === 1)) {
        if (accept(margin) !== null) break;
      }
    }
  }
  if (planned.error === undefined) {
    const compacted = planInsets(zones, features, excluded, params, {
      ...(context === undefined ? {} : { context }),
      clusterOrder: 'area',
      mergeMinZones: 1,
      minInsetPiecePixels: Math.max(1, params.minPieceSize * 1.02),
    });
    if (compacted.error === undefined) planned = compacted;
  }
  if (planned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: 0, error: planned.error, errors: [] };
  for (const key of planned.excluded) excluded.add(key);
  insets = planned.insets;
  const primary = { file: 'country.geojson', bytes: sourceBytes };

  for (let attempt = 1; attempt <= 64; attempt++) {
    const prepared = prepareHistoricalConversion(features, zones, excluded, params, insets, context);
    if (!prepared.ok) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: prepared.error, errors: [] };
    params = prepared.value.params;
    seas = prepared.value.seas;
    const curation = prepared.value.curation;
    const source = { curation, primary, context: prepared.value.contextInput };
    const full = convertMap(source);
    if (full.ok && full.details.bridges.length === 0) {
      const contentBox = historicalContentBox(full, reference, excluded);
      if (contentBox === undefined) {
        return { ok: false, params, insets, seas, excluded, attempts: attempt, error: 'crop:no-content', errors: [] };
      }
      const crop: CropRect = libraryCropAround(contentBox, params.side);
      const croppedOutcome = convertMap({
        curation: { ...curation, params: { ...params, crop } },
        primary,
        context: prepared.value.contextInput,
      });
      if (croppedOutcome.ok) {
        if (croppedOutcome.details.bridges.length > 0) {
          return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `crop:bridges:${croppedOutcome.details.bridges.length}`, errors: [] };
        }
        const belowKeys = belowMinLandZones(croppedOutcome, features, curation, zones, params.minPieceSize);
        if (belowKeys.length > 0) {
          for (const key of belowKeys) {
            excluded.add(key);
            readabilityLog?.add(key);
          }
          const replanned = planInsets(zones, features, excluded, params, {
            ...(context === undefined ? {} : { context }),
            clusterOrder: 'area',
            mergeMinZones: 1,
            minInsetPiecePixels: Math.max(1, params.minPieceSize * 1.02),
          });
          if (replanned.error !== undefined) {
            return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors: [] };
          }
          for (const key of replanned.excluded) excluded.add(key);
          insets = replanned.insets;
          continue;
        }
        return {
          ok: true,
          params: { ...params, crop },
          insets,
          seas,
          excluded,
          attempts: attempt,
          errors: [],
          touching: convertedTouching(croppedOutcome),
          outcome: croppedOutcome,
        };
      }
      const cropErrors = croppedOutcome.errors;
      if (cropErrors.some((e) => e.kind === 'invalid-curation' && e.path === 'params.crop.land')) {
        const present = new Set<number>();
        for (let row = 0; row < crop.height; row++) {
          for (let col = 0; col < crop.width; col++) {
            present.add(full.pixels[(crop.y + row) * full.width + crop.x + col]!);
          }
        }
        const keyOf = landKeysByNumbering(features, curation);
        const missing = full.map.territories.filter((entry) => !('kind' in entry) && !present.has(entry.id));
        let removed = false;
        for (const entry of missing) {
          const key = keyOf.get(entry.id);
          if (key !== undefined && !excluded.has(key)) {
            excluded.add(key);
            readabilityLog?.add(key);
            removed = true;
          }
        }
        if (removed) {
          const replanned = planInsets(zones, features, excluded, params, {
            ...(context === undefined ? {} : { context }),
            clusterOrder: 'area',
            mergeMinZones: 1,
            minInsetPiecePixels: Math.max(1, params.minPieceSize * 1.02),
          });
          if (replanned.error !== undefined) {
            return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors: [] };
          }
          for (const key of replanned.excluded) excluded.add(key);
          insets = replanned.insets;
          continue;
        }
        const missingNames = missing.map((entry) => keyOf.get(entry.id) ?? String(entry.id));
        return {
          ok: false,
          params: { ...params, crop },
          insets,
          seas,
          excluded,
          attempts: attempt,
          error: `crop:land:${missingNames.join(',')}`,
          errors: cropErrors,
        };
      }
      return {
        ok: false,
        params,
        insets,
        seas,
        excluded,
        attempts: attempt,
        error: `crop:${croppedOutcome.stage}:${errorKinds(cropErrors)}`,
        errors: cropErrors,
      };
    }
    if (full.ok && full.details.bridges.length > 0) {
      const keyOf = landKeysByNumbering(features, curation);
      let removed = false;
      for (const bridge of full.details.bridges) {
        const key = keyOf.get(bridge.from);
        if (key !== undefined && !excluded.has(key)) {
          excluded.add(key);
          removed = true;
        }
      }
      if (!removed) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: 'bridges', errors: [] };
      const replanned = planInsets(zones, features, excluded, params, {
        ...(context === undefined ? {} : { context }),
        clusterOrder: 'area',
        mergeMinZones: 1,
        minInsetPiecePixels: Math.max(1, params.minPieceSize * 1.02),
      });
      if (replanned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors: [] };
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
      continue;
    }
    const outcome: ImportFailure = full as ImportFailure;
    let changed = false;
    const errors = outcome.errors;
    const excludedBefore = excluded.size;
    if (outcome.stage === 'pixels') {
      const below = errors.filter((e): e is Extract<ImportError, { kind: 'territory-below-min-size' }> => e.kind === 'territory-below-min-size');
      if (below.length > 0) {
        const zoneKeys = new Set(zones.map((z) => z.key));
        const unknown = below.filter((e) => !zoneKeys.has(e.territory));
        for (const e of below) {
          if (!zoneKeys.has(e.territory)) continue;
          excluded.add(e.territory);
          readabilityLog?.add(e.territory);
          changed = true;
        }
        if (unknown.length > 0) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `pixels:${errorKinds(unknown)}`, errors: unknown };
      }
      const unreachable = errors.filter((e): e is Extract<ImportError, { kind: 'unreachable-exclave' }> => e.kind === 'unreachable-exclave');
      if (unreachable.length > 0) {
        if (params.exclaveReach === undefined || params.exclaveReach < 1024) {
          params = { ...params, exclaveReach: 1024 };
          changed = true;
        } else {
          const keyOf = landKeysByNumbering(features, curation);
          for (const e of unreachable) {
            for (const idValue of e.territories) {
              const key = keyOf.get(idValue);
              if (key !== undefined) {
                excluded.add(key);
                changed = true;
              }
            }
          }
        }
      }
      if (!changed) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `pixels:${errorKinds(errors)}`, errors };
    } else if (outcome.stage === 'projection') {
      const tooWide = errors.filter((e): e is Extract<ImportError, { kind: 'selection-too-wide' }> => e.kind === 'selection-too-wide');
      if (tooWide.length > 0) {
        for (const e of tooWide) excluded.add(e.unit);
        changed = true;
      }
      if (!changed) {
        const insetKeys = (index: number): string[] => {
          const entry = insets[index];
          if (entry === undefined) return [];
          const keys: string[] = [];
          for (const filter of entry.select) if ('in' in filter) for (const v of filter.in) keys.push(String(v));
          return keys;
        };
        for (const error of errors as unknown as { kind: string; inset?: number; insets?: [number, number] }[]) {
          if (error.kind === 'inset-hides-land' || error.kind === 'inset-outside-image') {
            if (typeof error.inset === 'number') for (const key of insetKeys(error.inset)) excluded.add(key);
            changed = true;
          } else if (error.kind === 'insets-overlap') {
            if (error.insets !== undefined) for (const index of error.insets) for (const key of insetKeys(index)) excluded.add(key);
            changed = true;
          } else if (error.kind === 'empty-inset') {
            if (typeof error.inset === 'number') for (const key of insetKeys(error.inset)) excluded.add(key);
            changed = true;
          }
        }
        if (!changed) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `projection:${errorKinds(errors)}`, errors };
      }
    } else if (outcome.stage === 'self-check' && errors.some((e) => e.kind === 'disconnected-map')) {
      const keyOf = landKeysByNumbering(features, curation);
      const landCount = keyOf.size;
      let progress = false;
      for (const e of errors) {
        if (e.kind !== 'disconnected-map') continue;
        let main = 0;
        e.groups.forEach((g, i) => {
          const land = g.filter((id) => id <= landCount).length;
          const best = e.groups[main]!.filter((id) => id <= landCount).length;
          if (land > best) main = i;
        });
        e.groups.forEach((g, i) => {
          if (i === main) return;
          for (const idValue of g) {
            if (idValue > landCount) continue;
            const key = keyOf.get(idValue);
            if (key !== undefined && !excluded.has(key)) {
              excluded.add(key);
              readabilityLog?.add(key);
              progress = true;
            }
          }
        });
      }
      if (!progress) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `self-check:${errorKinds(errors)}`, errors };
      changed = true;
    } else {
      return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `${outcome.stage}:${errorKinds(errors)}`, errors };
    }
    if (excluded.size !== excludedBefore) {
      const replanned = planInsets(zones, features, excluded, params, {
        ...(context === undefined ? {} : { context }),
        clusterOrder: 'area',
        mergeMinZones: 1,
        minInsetPiecePixels: Math.max(1, params.minPieceSize * 1.02),
      });
      if (replanned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors };
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
    }
  }
  return { ok: false, params, insets, seas, excluded, attempts: 64, error: 'too-many-attempts', errors: [] };
}

interface HistoricalThumbCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

function historicalThumb(
  outcome: Converted,
  storedZones: readonly { n: string; col?: string }[],
  crop?: HistoricalThumbCrop,
): Uint8Array {
  const colorByName = new Map(storedZones.filter((zone) => zone.col !== undefined).map((zone) => [zone.n, zone.col!] as const));
  const factions = outcome.presentation.factions.map((faction) => {
    const color = faction.name === undefined ? undefined : colorByName.get(faction.name);
    return color === undefined ? faction : { ...faction, color };
  });
  const thumb = renderRegionThumb({
    width: outcome.width,
    pixels: outcome.pixels,
    territories: outcome.map.territories,
    factions,
    ...(crop === undefined ? {} : { crop }),
  });
  return encodePalettePng(thumb.width, thumb.height, thumb.indices, thumb.palette);
}

/**
 * Converts the already ample-clipped zones once more for the thumbnail only: wider projection margin (as the
 * region thumbnails), same data and context, no stored crop. The 16:10 thumbnail frame is the reviewed content
 * box plus the library crop margin, widened symmetrically to fill 480x300 with the surrounding data and context.
 */
function historicalThumbnailFrame(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  sourceBytes: Uint8Array,
  excluded: ReadonlySet<string>,
  storedParams: Params,
  insets: InsetEntry[],
  reference: ReadonlyMap<string, RawPolygon[]>,
  context: LibraryContext | undefined,
): { outcome: Converted; crop: HistoricalThumbCrop } | undefined {
  const { crop: _storedCrop, ...withoutCrop } = storedParams;
  const margin = Math.max(withoutCrop.margin, THUMB_CONVERSION_MARGIN);
  const params: Params = {
    ...withoutCrop,
    side: Math.min(withoutCrop.side, 2048),
    margin,
    minPieceSize: 1,
  };
  const thumbInsets = margin > withoutCrop.margin ? [] : insets;
  const prepared = prepareHistoricalConversion(features, zones, excluded, params, thumbInsets, context);
  if (!prepared.ok) return undefined;
  const outcome = convertMap({
    curation: prepared.value.curation,
    primary: { file: 'country.geojson', bytes: sourceBytes },
    context: prepared.value.contextInput,
  });
  if (!outcome.ok || outcome.details.bridges.length > 0) return undefined;
  const content = historicalContentBox(outcome, reference, excluded);
  if (content === undefined) return undefined;
  const side = outcome.width;
  const aspect = THUMB_WIDTH / THUMB_HEIGHT;
  const boxW = content.maxX - content.minX + 1;
  const boxH = content.maxY - content.minY + 1;
  const pad = Math.max(1, Math.round(Math.max(boxW, boxH) * LIBRARY_CROP_MARGIN_SHARE));
  const left = Math.max(0, content.minX - pad);
  const top = Math.max(0, content.minY - pad);
  const right = Math.min(side, content.maxX + 1 + pad);
  const bottom = Math.min(side, content.maxY + 1 + pad);
  let width = right - left;
  let height = bottom - top;
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  if (width / height < aspect) width = height * aspect;
  else height = width / aspect;
  let x = centerX - width / 2;
  let y = centerY - height / 2;
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + width > side) x = side - width;
  if (y + height > side) y = side - height;
  if (x < 0 || y < 0 || width > side || height > side) return undefined;
  return { outcome, crop: { x, y, width, height } };
}

/**
 * Builds one historical library map from the reviewed table and the parsed Cliopatria data. Clips the active
 * leaf polities with ample margin, drops small far pieces, converts with the real importer (grey context, automatic
 * sea, insets, colours), crops the result to the reviewed frame in the projection and renders the PNG thumbnail.
 */
export function buildHistoricalMap(
  data: CliopatriaData,
  spec: HistoricalMapSpec,
  options: HistoricalBuildOptions = {},
): HistoricalOutcome {
  const prepared = prepareHistoricalZones(data, spec);
  const frameSpan = Math.max(spec.frame[2] - spec.frame[0], spec.frame[3] - spec.frame[1]);
  const defaultParams: Params = {
    ...LIBRARY_DEFAULTS,
    ...(options.side === undefined ? {} : { side: options.side }),
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.minPieceSize === undefined ? {} : { minPieceSize: options.minPieceSize }),
    absorbContextSlivers: true,
  };
  const reportBase = (extra: Partial<HistoricalReport>): HistoricalReport => ({
    id: spec.id,
    name: spec.name,
    year: spec.year,
    zone: spec.zone,
    zoneName: spec.zoneName,
    ok: false,
    sourceFactions: 0,
    factions: 0,
    playable: 0,
    excluded: [],
    lostSmall: [],
    outsideFrame: [],
    droppedPieces: 0,
    insets: 0,
    bytes: 0,
    params: defaultParams,
    attempts: 0,
    ...extra,
  });
  if (!prepared.ok) return { ok: false, report: reportBase({ error: prepared.error }), errors: [] };
  const { zones: rawZones, reference: rawReference, outsideFrame, sourceFactions, droppedPieces } = prepared.value;
  // Span of the ample clipped land, as a country map does for its grid step.
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const zone of rawZones) {
    for (const polygon of zone.polygons) {
      const box = polygonBbox(polygon);
      if (box === null) continue;
      if (box.west < west) west = box.west;
      if (box.east > east) east = box.east;
      if (box.south < south) south = box.south;
      if (box.north > north) north = box.north;
    }
  }
  const span = Math.max(1e-6, east - west, north - south);
  const baseSide =
    options.side ??
    Math.min(4096, Math.max(LIBRARY_DEFAULTS.side, Math.round((LIBRARY_DEFAULTS.side * span) / frameSpan)));
  const baseParams: Params = {
    ...LIBRARY_DEFAULTS,
    side: baseSide,
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.minPieceSize === undefined ? {} : { minPieceSize: options.minPieceSize }),
    absorbContextSlivers: true,
  };
  // Same grid resolution as the old frame-clipped maps (step from the reviewed frame, never coarser with the margin).
  const step = niceStep(Math.max(1e-6, frameSpan) / 4096);
  const zones: WZone[] = rawZones.map((zone) => quantizeWZone(zone, step));
  const reference = new Map<string, RawPolygon[]>();
  const referenceEmpty = new Set<string>();
  for (const [key, polygons] of rawReference) {
    const quantized = quantizeRawPolygons(polygons, step);
    if (quantized.length === 0) referenceEmpty.add(key);
    else reference.set(key, quantized);
  }
  const built = featuresOf(zones);
  const sourceBytes = new TextEncoder().encode(JSON.stringify(built.geojson));
  const baseExcluded = new Set<string>([
    ...zones.filter((zone) => zone.polygons.length === 0).map((zone) => zone.key),
    ...referenceEmpty,
  ]);
  const readability = new Set<string>([...referenceEmpty]);
  const result = solveHistoricalMode(zones, built.features, sourceBytes, baseExcluded, baseParams, reference, options.context, readability);
  if (!result.ok || result.outcome === undefined) {
    const nameOf = new Map(zones.map((zone) => [zone.key, zone.name]));
    const excluded = [...result.excluded].map((key) => ({ key, name: nameOf.get(key) ?? key }));
    return {
      ok: false,
      report: reportBase({
        sourceFactions,
        factions: zones.length,
        outsideFrame,
        droppedPieces,
        insets: result.insets.length,
        attempts: result.attempts,
        params: result.params,
        excluded,
        lostSmall: [...readability].map((key) => nameOf.get(key) ?? key),
        error: result.error ?? 'conversion-failed',
      }),
      errors: result.errors,
    };
  }
  const excluded = result.excluded;
  const playableZones = zones.filter((zone) => !excluded.has(zone.key));
  const emptyTouch: ConvertedTouching = { landPairs: [], coastal: new Set<string>() };
  const colors = assignLibraryColors(zoneFactions(playableZones), result.touching ?? emptyTouch, { distinctEverywhere: true }).colors;
  const colorByKey = new Map(playableZones.map((zone, index) => [zone.key, colors[index]!]));
  const englishNames = uniqueEnglishNames(zones.map((zone) => zone.name), zones.map((zone) => options.english?.names[zone.key]));
  const storedZones = zones.map((zone, index) => {
    const shortName = spec.shortNames[zone.key];
    const englishNameOfZone = englishNames[index];
    const shortEn = shortName === undefined ? undefined : options.english?.shortNames[zone.key];
    // A label that is the whole English name adds nothing; one equal to the Spanish label is only needed beside an English name.
    const keepShortEn = shortEn !== undefined && shortEn !== (englishNameOfZone ?? zone.name) && (englishNameOfZone !== undefined || shortEn !== shortName);
    return {
      k: zone.key,
      n: zone.name,
      ...(englishNameOfZone === undefined ? {} : { ne: englishNameOfZone }),
      ...(shortName === undefined ? {} : { sn: shortName }),
      ...(keepShortEn ? { sne: shortEn } : {}),
      ...(colorByKey.has(zone.key) ? { col: colorByKey.get(zone.key)! } : {}),
    };
  });
  const geometry: [number, string[][]][] = zones.map((zone, index) => [
    index,
    zone.polygons.length === 0
      ? []
      : zone.polygons.map((p) => [encodeRing(p.gridOuter), ...p.gridHoles.map((h) => encodeRing(h))]),
  ]);
  const exclude = zones.filter((zone) => excluded.has(zone.key)).map((zone) => zone.key);
  const stored: StoredHistorical = {
    v: 1,
    id: spec.id,
    name: spec.name,
    ...differing('nameEn', options.english === undefined ? undefined : `${options.english.zoneName} ${spec.year}`, spec.name),
    zones: storedZones,
    grid: step,
    geometry,
    params: result.params,
    insets: result.insets,
    ...(result.seas.length === 0 ? {} : { seas: result.seas }),
    exclude,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(stored));
  let thumb: Uint8Array | undefined;
  if (options.thumbnail !== false) {
    const frame = historicalThumbnailFrame(
      zones,
      built.features,
      sourceBytes,
      excluded,
      result.params,
      result.insets,
      reference,
      options.context,
    );
    thumb = frame === undefined ? historicalThumb(result.outcome, storedZones) : historicalThumb(frame.outcome, storedZones, frame.crop);
  }
  const nameOf = new Map(zones.map((zone) => [zone.key, zone.name]));
  const lostSmall = new Set<string>();
  for (const key of readability) lostSmall.add(nameOf.get(key) ?? key);
  for (const key of baseExcluded) lostSmall.add(nameOf.get(key) ?? key);
  const report: HistoricalReport = {
    id: spec.id,
    name: spec.name,
    year: spec.year,
    zone: spec.zone,
    zoneName: spec.zoneName,
    ok: true,
    sourceFactions,
    factions: zones.length,
    playable: playableZones.length,
    excluded: zones.filter((zone) => excluded.has(zone.key)).map((zone) => ({ key: zone.key, name: zone.name })),
    lostSmall: [...lostSmall].sort(),
    outsideFrame,
    droppedPieces,
    insets: result.insets.length,
    bytes: bytes.length,
    ...(thumb === undefined ? {} : { thumbBytes: thumb.length }),
    params: result.params,
    attempts: result.attempts,
    ...(result.seas.length === 0 ? {} : { seas: result.seas.length }),
  };
  return { ok: true, file: stored, bytes, ...(thumb === undefined ? {} : { thumb }), report };
}
