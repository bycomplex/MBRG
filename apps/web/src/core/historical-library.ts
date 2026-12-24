// Spec 052 map library: pure readers, search and conversion request for the offline historical maps
// (Cliopatria). Returns the same `LibraryMap` the country/region readers return and reuses `libraryRequest`.
// No DOM, no I/O, no clock and no randomness.
import { isValidColor, isValidName } from '@mbrg/shared';
import type { Filter, InsetEntry } from '@mbrg/build-map/importer';
import type { ImportParams, ImportTiling } from './import-curation';
import {
  LIBRARY_BASE,
  libraryRequest,
  type LibraryMap,
  type LibraryPoint,
  type LibraryPolygon,
  type LibraryRead,
  type LibrarySea,
  type LibraryZone,
} from './map-library';

export const HISTORICAL_BASE = `${LIBRARY_BASE}/historical`;
export const HISTORICAL_INDEX_URL = `${HISTORICAL_BASE}/index.json`;

/** URL of one historical map file (id is `<year>-<zone>`, e.g. `1200-europe`). */
export function libraryHistoricalUrl(id: string): string {
  return `${HISTORICAL_BASE}/${id}.json`;
}

/** URL of the PNG thumbnail of one historical map (`historical/thumbs/<id>.png`). */
export function libraryHistoricalThumbUrl(id: string): string {
  return `${HISTORICAL_BASE}/thumbs/${id}.png`;
}

export interface HistoricalIndexEntry {
  readonly id: string;
  readonly name: string;
  readonly year: number;
  /** Spanish zone name (Europa, Asia del Sur...). */
  readonly zone: string;
  /** Playable factions of the map. */
  readonly zones: number;
  /** Uncompressed bytes of the map file. */
  readonly bytes: number;
}

export interface HistoricalIndex {
  readonly maps: HistoricalIndexEntry[];
}

/** One historical zone: the common library zone plus the manually reviewed short label (`sn`), when present. */
export interface HistoricalLibraryZone extends LibraryZone {
  readonly shortName?: string;
}

/** One historical map as the reader returns it (a `LibraryMap` whose zones may carry `shortName`). */
export interface HistoricalLibraryMap extends LibraryMap {
  readonly zones: HistoricalLibraryZone[];
}

export interface HistoricalRequestOptions {
  readonly name: string;
  /** Shared context bytes (fetch `LIBRARY_CONTEXT_URL` once); optional, needed for grey neighbours. */
  readonly context?: Blob;
  /** Data source code of the package (Spec 052 FR-987); historical maps are always Cliopatria. */
  readonly source?: 'cliopatria';
}

type Rec = Record<string, unknown>;

const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (value: Rec, key: string): unknown => (Object.hasOwn(value, key) ? value[key] : undefined);
const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const fail = <T>(error: string): LibraryRead<T> => ({ ok: false, error });

const HISTORICAL_ID = /^\d{3,4}-[a-z][a-z0-9-]*$/;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const REVERSE: Record<string, number> = Object.fromEntries([...ALPHABET].map((ch, i) => [ch, i]));

interface GridPoint {
  x: number;
  y: number;
}

/** Decodes a delta-encoded base64url varint ring to integer grid points; null when malformed. */
function decodeRing(text: string): GridPoint[] | null {
  if (text === '' || text.length % 4 === 1) return null;
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    const values: number[] = [];
    for (const ch of chunk) {
      const value = REVERSE[ch];
      if (value === undefined) return null;
      values.push(value);
    }
    const a = values[0]!;
    const b = values[1] ?? 0;
    const c = values[2] ?? 0;
    const d = values[3] ?? 0;
    bytes.push((a << 2) | (b >> 4));
    if (values.length >= 3) bytes.push(((b & 15) << 4) | (c >> 2));
    if (values.length === 4) bytes.push(((c & 3) << 6) | d);
  }
  const numbers: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    let value = 0;
    let scale = 1;
    let closed = false;
    while (i < bytes.length) {
      const byte = bytes[i++]!;
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) {
        closed = true;
        break;
      }
      scale *= 0x80;
      if (scale > 2 ** 42) return null;
    }
    if (!closed) return null;
    numbers.push(value % 2 === 0 ? value / 2 : -(value + 1) / 2);
  }
  if (numbers.length < 6 || numbers.length % 2 !== 0) return null;
  const points: GridPoint[] = [{ x: numbers[0]!, y: numbers[1]! }];
  let px = numbers[0]!;
  let py = numbers[1]!;
  for (let k = 2; k < numbers.length; k += 2) {
    px += numbers[k]!;
    py += numbers[k + 1]!;
    if (!Number.isSafeInteger(px) || !Number.isSafeInteger(py)) return null;
    points.push({ x: px, y: py });
  }
  return points.length >= 3 ? points : null;
}

function ringToDegrees(points: readonly GridPoint[], grid: number): LibraryPoint[] | null {
  const out: LibraryPoint[] = [];
  for (const point of points) {
    const lon = point.x * grid;
    const lat = point.y * grid;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
    out.push([lon, lat]);
  }
  const first = out[0]!;
  const last = out[out.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  return out;
}

function decodeJsonBytes(bytes: Uint8Array): LibraryRead<unknown> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('not-utf8');
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return fail('not-json');
  }
}

/** Reads and validates the historical index bytes (UTF-8 JSON). */
export function readHistoricalIndex(bytes: Uint8Array): LibraryRead<HistoricalIndex> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseHistoricalIndex(parsed.value) : parsed;
}

/** Validates the parsed historical index object. */
export function parseHistoricalIndex(raw: unknown): LibraryRead<HistoricalIndex> {
  if (!isRec(raw)) return fail('historical-index');
  if (own(raw, 'v') !== 1) return fail('historical-index.v');
  const list = own(raw, 'maps');
  if (!Array.isArray(list)) return fail('historical-index.maps');
  const maps: HistoricalIndexEntry[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const item: unknown = list[i];
    const path = `historical-index.maps[${i}]`;
    if (!isRec(item)) return fail(path);
    for (const key of Object.keys(item)) {
      if (!['id', 'name', 'year', 'zone', 'zones', 'bytes'].includes(key)) return fail(`${path}.${key}`);
    }
    const id = own(item, 'id');
    const name = own(item, 'name');
    const year = own(item, 'year');
    const zone = own(item, 'zone');
    const zones = own(item, 'zones');
    const bytes = own(item, 'bytes');
    if (typeof id !== 'string' || !HISTORICAL_ID.test(id) || ids.has(id)) return fail(`${path}.id`);
    ids.add(id);
    if (typeof name !== 'string' || !isValidName(name)) return fail(`${path}.name`);
    if (!isInt(year) || year < -5000 || year > 3000) return fail(`${path}.year`);
    if (!id.startsWith(`${year}-`)) return fail(`${path}.year`);
    if (typeof zone !== 'string' || !isValidName(zone)) return fail(`${path}.zone`);
    if (!isInt(zones) || zones < 2) return fail(`${path}.zones`);
    if (!isInt(bytes) || bytes < 0) return fail(`${path}.bytes`);
    maps.push({ id, name, year, zone, zones, bytes });
  }
  return { ok: true, value: { maps } };
}

function parseSelect(value: unknown, path: string): LibraryRead<Filter> {
  if (!isRec(value)) return fail(path);
  if (Object.hasOwn(value, 'bbox')) {
    const bbox = own(value, 'bbox');
    const mode = own(value, 'mode');
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(isNum)) return fail(`${path}.bbox`);
    if (mode !== 'within' && mode !== 'intersects') return fail(`${path}.mode`);
    if (Object.keys(value).some((k) => k !== 'bbox' && k !== 'mode')) return fail(path);
    return { ok: true, value: { bbox: [bbox[0] as number, bbox[1] as number, bbox[2] as number, bbox[3] as number], mode } };
  }
  const property = own(value, 'property');
  if (typeof property !== 'string' || property === '') return fail(`${path}.property`);
  const ops = ['eq', 'in', 'gte', 'lte'].filter((op) => Object.hasOwn(value, op));
  if (ops.length !== 1) return fail(path);
  if (Object.keys(value).some((k) => k !== 'property' && k !== ops[0])) return fail(path);
  const op = ops[0]!;
  const operand = own(value, op);
  const usable = (v: unknown): boolean => typeof v === 'string' || isInt(v);
  if (op === 'in') {
    if (!Array.isArray(operand) || !operand.every(usable)) return fail(`${path}.in`);
    return { ok: true, value: { property, in: [...operand] as (string | number)[] } };
  }
  if (!usable(operand)) return fail(`${path}.${op}`);
  if (op === 'eq') return { ok: true, value: { property, eq: operand as string | number } };
  if (op === 'gte') return { ok: true, value: { property, gte: operand as string | number } };
  return { ok: true, value: { property, lte: operand as string | number } };
}

function parseInset(value: unknown, path: string): LibraryRead<InsetEntry> {
  if (!isRec(value)) return fail(path);
  for (const key of Object.keys(value)) if (key !== 'select' && key !== 'at' && key !== 'sea' && key !== 'scale') return fail(`${path}.${key}`);
  const selectRaw = own(value, 'select');
  if (!Array.isArray(selectRaw)) return fail(`${path}.select`);
  const select: Filter[] = [];
  for (let i = 0; i < selectRaw.length; i++) {
    const parsed = parseSelect(selectRaw[i], `${path}.select[${i}]`);
    if (!parsed.ok) return parsed;
    select.push(parsed.value);
  }
  const at = own(value, 'at');
  if (!Array.isArray(at) || at.length !== 2 || !isInt(at[0]) || !isInt(at[1])) return fail(`${path}.at`);
  const sea = own(value, 'sea');
  if (Object.hasOwn(value, 'sea') && typeof sea !== 'string') return fail(`${path}.sea`);
  const scale = own(value, 'scale');
  if (Object.hasOwn(value, 'scale') && (!isNum(scale) || scale <= 0 || scale > 1)) return fail(`${path}.scale`);
  return {
    ok: true,
    value: {
      select,
      at: [at[0], at[1]],
      ...(typeof sea === 'string' ? { sea } : {}),
      ...(typeof scale === 'number' ? { scale } : {}),
    },
  };
}

function parseTiling(value: unknown): LibraryRead<ImportTiling> {
  if (!isRec(value)) return fail('historical-map.params.tiling');
  const allowed = ['targetTiles', 'tileKm', 'openTileKm', 'farTileKm', 'coastBandKm', 'reachKm', 'maxTiles', 'zones'];
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return fail(`historical-map.params.tiling.${key}`);
  const out: ImportTiling = {};
  for (const key of ['targetTiles', 'maxTiles'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const n = own(value, key);
    if (!isInt(n) || n < 1 || n > 100_000) return fail(`historical-map.params.tiling.${key}`);
    out[key] = n;
  }
  for (const key of ['tileKm', 'openTileKm', 'farTileKm', 'coastBandKm', 'reachKm'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const n = own(value, key);
    if (!isNum(n) || n <= 0) return fail(`historical-map.params.tiling.${key}`);
    out[key] = n;
  }
  if (Object.hasOwn(value, 'zones')) {
    const zones = own(value, 'zones');
    if (!isRec(zones)) return fail('historical-map.params.tiling.zones');
    const parsed: Record<string, number> = {};
    for (const name of Object.keys(zones)) {
      const n = zones[name];
      if (!isNum(n) || n < 0) return fail(`historical-map.params.tiling.zones.${name}`);
      parsed[name] = n;
    }
    out.zones = parsed;
  }
  return { ok: true, value: out };
}

function parseParams(value: unknown): LibraryRead<ImportParams> {
  if (!isRec(value)) return fail('historical-map.params');
  const allowed = ['side', 'margin', 'minPieceSize', 'projection', 'gapFill', 'contextGap', 'exclaveReach', 'enclosedReach', 'tiling', 'crop', 'absorbContextSlivers'];
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return fail(`historical-map.params.${key}`);
  const side = own(value, 'side');
  const margin = own(value, 'margin');
  const minPieceSize = own(value, 'minPieceSize');
  const projection = own(value, 'projection');
  if (!isInt(side) || side < 64 || side > 4096) return fail('historical-map.params.side');
  if (!isNum(margin) || margin < 0 || margin > 0.5) return fail('historical-map.params.margin');
  if (!isInt(minPieceSize) || minPieceSize < 1 || minPieceSize > 10000) return fail('historical-map.params.minPieceSize');
  if (projection !== 'laea' && projection !== 'equal-earth' && projection !== 'robinson') return fail('historical-map.params.projection');
  const out: ImportParams = { side, margin, minPieceSize, projection };
  const gapFill = own(value, 'gapFill');
  if (Object.hasOwn(value, 'gapFill')) {
    if (!isInt(gapFill) || gapFill < 1 || gapFill > 10000) return fail('historical-map.params.gapFill');
    out.gapFill = gapFill;
  }
  const contextGap = own(value, 'contextGap');
  if (Object.hasOwn(value, 'contextGap')) {
    if (!isInt(contextGap) || contextGap < 0 || contextGap > 16) return fail('historical-map.params.contextGap');
    out.contextGap = contextGap;
  }
  const exclaveReach = own(value, 'exclaveReach');
  if (Object.hasOwn(value, 'exclaveReach')) {
    if (!isInt(exclaveReach) || exclaveReach < 0 || exclaveReach > 1024) return fail('historical-map.params.exclaveReach');
    out.exclaveReach = exclaveReach;
  }
  const enclosedReach = own(value, 'enclosedReach');
  if (Object.hasOwn(value, 'enclosedReach')) {
    if (!isInt(enclosedReach) || enclosedReach < 0 || enclosedReach > 16384) return fail('historical-map.params.enclosedReach');
    out.enclosedReach = enclosedReach;
  }
  if (Object.hasOwn(value, 'tiling')) {
    const rawTiling = own(value, 'tiling');
    if (rawTiling === false) out.tiling = false;
    else {
      const parsed = parseTiling(rawTiling);
      if (!parsed.ok) return parsed;
      out.tiling = parsed.value;
    }
  }
  if (Object.hasOwn(value, 'crop')) {
    const rawCrop = own(value, 'crop');
    if (!isRec(rawCrop)) return fail('historical-map.params.crop');
    for (const key of Object.keys(rawCrop)) if (!['x', 'y', 'width', 'height'].includes(key)) return fail(`historical-map.params.crop.${key}`);
    const x = own(rawCrop, 'x');
    const y = own(rawCrop, 'y');
    const width = own(rawCrop, 'width');
    const height = own(rawCrop, 'height');
    if (!isInt(x) || x < 0 || !isInt(width) || width < 1 || x + width > side) return fail('historical-map.params.crop');
    if (!isInt(y) || y < 0 || !isInt(height) || height < 1 || y + height > side) return fail('historical-map.params.crop');
    out.crop = { x, y, width, height };
  }
  const absorb = own(value, 'absorbContextSlivers');
  if (Object.hasOwn(value, 'absorbContextSlivers')) {
    if (typeof absorb !== 'boolean') return fail('historical-map.params.absorbContextSlivers');
    out.absorbContextSlivers = absorb;
  }
  return { ok: true, value: out };
}

function parseSeaList(value: unknown, path: string): LibraryRead<LibrarySea[]> {
  if (!Array.isArray(value)) return fail(path);
  const out: LibrarySea[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    const ipath = `${path}[${i}]`;
    if (!isRec(item)) return fail(ipath);
    for (const key of Object.keys(item)) if (!['name', 'lon', 'lat'].includes(key)) return fail(`${ipath}.${key}`);
    const name = own(item, 'name');
    const lon = own(item, 'lon');
    const lat = own(item, 'lat');
    if (typeof name !== 'string' || !isValidName(name)) return fail(`${ipath}.name`);
    if (!isNum(lon) || lon < -180 || lon > 180) return fail(`${ipath}.lon`);
    if (!isNum(lat) || lat < -90 || lat > 90) return fail(`${ipath}.lat`);
    out.push({ name, lon, lat });
  }
  return { ok: true, value: out };
}

/** Reads and validates one historical map file (UTF-8 JSON). */
export function readHistoricalMap(bytes: Uint8Array): LibraryRead<HistoricalLibraryMap> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseHistoricalMap(parsed.value) : parsed;
}

/** Validates and decodes one parsed historical map file to the common `LibraryMap`, with closed rings in degrees. */
export function parseHistoricalMap(raw: unknown): LibraryRead<HistoricalLibraryMap> {
  if (!isRec(raw)) return fail('historical-map');
  for (const key of Object.keys(raw)) {
    if (!['v', 'id', 'name', 'zones', 'grid', 'geometry', 'params', 'insets', 'seas', 'exclude', 'rotation', 'source'].includes(key)) {
      return fail(`historical-map.${key}`);
    }
  }
  if (own(raw, 'v') !== 1) return fail('historical-map.v');
  const id = own(raw, 'id');
  if (typeof id !== 'string' || !HISTORICAL_ID.test(id)) return fail('historical-map.id');
  const name = own(raw, 'name');
  if (typeof name !== 'string' || !isValidName(name)) return fail('historical-map.name');
  if (Object.hasOwn(raw, 'source') && (typeof own(raw, 'source') !== 'string' || own(raw, 'source') === '')) {
    return fail('historical-map.source');
  }
  const grid = own(raw, 'grid');
  if (!isNum(grid) || grid <= 0) return fail('historical-map.grid');
  const zonesRaw = own(raw, 'zones');
  if (!Array.isArray(zonesRaw) || zonesRaw.length === 0) return fail('historical-map.zones');
  const zones: { key: string; name: string; shortName?: string; color?: string; polygons: LibraryPolygon[] }[] = [];
  const keys = new Set<string>();
  for (let i = 0; i < zonesRaw.length; i++) {
    const item: unknown = zonesRaw[i];
    const path = `historical-map.zones[${i}]`;
    if (!isRec(item)) return fail(path);
    for (const key of Object.keys(item)) if (key !== 'k' && key !== 'n' && key !== 'sn' && key !== 'col') return fail(`${path}.${key}`);
    const key = own(item, 'k');
    const zoneName = own(item, 'n');
    const shortName = own(item, 'sn');
    const color = own(item, 'col');
    if (typeof key !== 'string' || key === '' || key.length > 256 || keys.has(key)) return fail(`${path}.k`);
    keys.add(key);
    if (typeof zoneName !== 'string' || !isValidName(zoneName)) return fail(`${path}.n`);
    if (Object.hasOwn(item, 'sn') && (typeof shortName !== 'string' || !isValidName(shortName))) return fail(`${path}.sn`);
    if (Object.hasOwn(item, 'col') && (typeof color !== 'string' || !isValidColor(color))) return fail(`${path}.col`);
    zones.push({
      key,
      name: zoneName,
      ...(typeof shortName === 'string' ? { shortName } : {}),
      ...(typeof color === 'string' ? { color } : {}),
      polygons: [],
    });
  }
  const excludeRaw = own(raw, 'exclude');
  if (!Array.isArray(excludeRaw)) return fail('historical-map.exclude');
  const exclude: string[] = [];
  const excludeSet = new Set<string>();
  for (let i = 0; i < excludeRaw.length; i++) {
    const key: unknown = excludeRaw[i];
    if (typeof key !== 'string' || !keys.has(key) || excludeSet.has(key)) return fail(`historical-map.exclude[${i}]`);
    excludeSet.add(key);
    exclude.push(key);
  }
  const playable = zones.filter((zone) => !excludeSet.has(zone.key));
  if (playable.length < 2) return fail('historical-map.zones');
  const geometryRaw = own(raw, 'geometry');
  if (!Array.isArray(geometryRaw)) return fail('historical-map.geometry');
  const seenZones = new Set<number>();
  for (let i = 0; i < geometryRaw.length; i++) {
    const path = `historical-map.geometry[${i}]`;
    const entry: unknown = geometryRaw[i];
    if (!Array.isArray(entry) || entry.length !== 2) return fail(path);
    const zoneIndex = entry[0];
    const polygonsRaw = entry[1];
    if (!isInt(zoneIndex) || zoneIndex < 0 || zoneIndex >= zones.length || seenZones.has(zoneIndex) || !Array.isArray(polygonsRaw)) {
      return fail(path);
    }
    seenZones.add(zoneIndex);
    const polygons: LibraryPolygon[] = [];
    for (let p = 0; p < polygonsRaw.length; p++) {
      const polygon = polygonsRaw[p];
      const ppath = `${path}[1][${p}]`;
      if (!Array.isArray(polygon) || polygon.length === 0) return fail(ppath);
      const rings: LibraryPoint[][] = [];
      for (let r = 0; r < polygon.length; r++) {
        const ringText = polygon[r];
        if (typeof ringText !== 'string') return fail(`${ppath}[${r}]`);
        const points = decodeRing(ringText);
        if (points === null) return fail(`${ppath}[${r}]`);
        const ring = ringToDegrees(points, grid);
        if (ring === null) return fail(`${ppath}[${r}]`);
        rings.push(ring);
      }
      polygons.push({ outer: rings[0]!, holes: rings.slice(1) });
    }
    zones[zoneIndex]!.polygons = polygons;
  }
  for (let i = 0; i < zones.length; i++) {
    if (!excludeSet.has(zones[i]!.key) && zones[i]!.polygons.length === 0) return fail(`historical-map.geometry[zone:${zones[i]!.key}]`);
  }
  const params = parseParams(own(raw, 'params'));
  if (!params.ok) return params;
  const insetsRaw = own(raw, 'insets');
  if (!Array.isArray(insetsRaw)) return fail('historical-map.insets');
  const insets: InsetEntry[] = [];
  for (let i = 0; i < insetsRaw.length; i++) {
    const inset = parseInset(insetsRaw[i], `historical-map.insets[${i}]`);
    if (!inset.ok) return inset;
    insets.push(inset.value);
  }
  let seas: LibrarySea[] = [];
  if (Object.hasOwn(raw, 'seas')) {
    const parsedSeas = parseSeaList(own(raw, 'seas'), 'historical-map.seas');
    if (!parsedSeas.ok) return parsedSeas;
    seas = parsedSeas.value;
  }
  let rotation: number | undefined;
  if (Object.hasOwn(raw, 'rotation')) {
    const value = own(raw, 'rotation');
    if (!isNum(value)) return fail('historical-map.rotation');
    rotation = value;
  }
  const mapped: HistoricalLibraryZone[] = zones.map((zone) => ({
    key: zone.key,
    name: zone.name,
    ...(zone.shortName === undefined ? {} : { shortName: zone.shortName }),
    ...(zone.color === undefined ? {} : { color: zone.color }),
    polygons: zone.polygons,
  }));
  return {
    ok: true,
    value: {
      id,
      name,
      zones: mapped,
      exclude,
      regions: [],
      params: params.value,
      insets,
      ...(seas.length === 0 ? {} : { seas }),
      ...(rotation === undefined ? {} : { rotation }),
    },
  };
}

/** Accent- and case-insensitive historical search: name matches first, then zone, then year; empty query returns every entry. */
export function searchHistoricalMaps(maps: readonly HistoricalIndexEntry[], query: string): HistoricalIndexEntry[] {
  const needle = normalize(query.trim());
  if (needle === '') return [...maps];
  const rank = (entry: HistoricalIndexEntry): number => {
    if (normalize(entry.name).includes(needle)) return 0;
    if (normalize(entry.zone).includes(needle)) return 1;
    if (String(entry.year).includes(needle)) return 2;
    return -1;
  };
  return maps
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.entry);
}

const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** The convert job request of one historical map: same library request as a country map (one zone/faction each). */
export function historicalLibraryRequest(
  map: LibraryMap,
  options: HistoricalRequestOptions,
): ReturnType<typeof libraryRequest> {
  // `source` is passed through to `libraryRequest` once the map-source field lands (Spec 052 FR-987).
  const requestOptions = {
    name: options.name,
    grouping: 'zones' as const,
    ...(options.context === undefined ? {} : { context: options.context }),
    source: options.source ?? 'cliopatria',
  };
  return libraryRequest(map, requestOptions as unknown as Parameters<typeof libraryRequest>[1]);
}
