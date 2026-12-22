// Spec 052 map library (delivery 1): pure types, readers and validators for the offline country library,
// accent-insensitive search, and the conversion request for the existing worker (`runJob` convert).
// No DOM, no I/O, no clock and no randomness.
import { isValidName } from '@mbrg/shared';
import type { Filter, InsetEntry } from '@mbrg/build-map/importer';
import { distinctFactionColors } from './colors';
import type { ImportParams } from './import-curation';
import type { JobRequest } from './import-messages';

/** Base path of the static library under the web app public folder. */
export const LIBRARY_BASE = '/library';
export const LIBRARY_INDEX_URL = `${LIBRARY_BASE}/index.json`;

/** URL of one country file (id is two uppercase letters). */
export function libraryCountryUrl(id: string): string {
  return `${LIBRARY_BASE}/countries/${id}.json`;
}

export type LibraryPoint = [number, number];

/** One decoded polygon: outer ring and holes, all closed (first point repeated at the end) in degrees. */
export interface LibraryPolygon {
  readonly outer: LibraryPoint[];
  readonly holes: LibraryPoint[][];
}

/** One zone of a library map: key, Spanish name, optional region and decoded polygons. */
export interface LibraryZone {
  readonly key: string;
  readonly name: string;
  readonly region?: string;
  readonly polygons: LibraryPolygon[];
}

/** The parsed form of the compact country file (plus derived region list). */
export interface LibraryMap {
  readonly id: string;
  readonly name: string;
  readonly zones: LibraryZone[];
  /** Keys of zones the generator had to leave out of the map. */
  readonly exclude: string[];
  /** Region names in zone order when every playable zone has a region; empty otherwise. */
  readonly regions: string[];
  readonly params: ImportParams;
  readonly insets: InsetEntry[];
}

export interface LibraryIndexEntry {
  readonly id: string;
  readonly name: string;
  readonly zones: number;
  readonly regions: number;
  readonly bytes: number;
}

export interface LibraryIndex {
  readonly countries: LibraryIndexEntry[];
}

export type LibraryRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

export interface LibraryRequestOptions {
  /** Request name (source label) passed to the convert job. */
  readonly name: string;
  readonly grouping: 'zones' | 'regions';
}

type ConvertRequest = Extract<JobRequest, { job: 'convert' }>;

type Rec = Record<string, unknown>;

const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (value: Rec, key: string): unknown => (Object.hasOwn(value, key) ? value[key] : undefined);
const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const fail = <T>(error: string): LibraryRead<T> => ({ ok: false, error });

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

/** Reads and validates the index bytes (UTF-8 JSON). */
export function readLibraryIndex(bytes: Uint8Array): LibraryRead<LibraryIndex> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseLibraryIndex(parsed.value) : parsed;
}

/** Validates the parsed index object. */
export function parseLibraryIndex(raw: unknown): LibraryRead<LibraryIndex> {
  if (!isRec(raw)) return fail('index');
  if (own(raw, 'v') !== 1) return fail('index.v');
  const list = own(raw, 'countries');
  if (!Array.isArray(list)) return fail('index.countries');
  const countries: LibraryIndexEntry[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const item: unknown = list[i];
    const path = `index.countries[${i}]`;
    if (!isRec(item)) return fail(path);
    const id = own(item, 'id');
    const name = own(item, 'name');
    const zones = own(item, 'zones');
    const regions = own(item, 'regions');
    const bytes = own(item, 'bytes');
    if (typeof id !== 'string' || !/^[A-Z]{2}$/.test(id) || ids.has(id)) return fail(`${path}.id`);
    ids.add(id);
    if (typeof name !== 'string' || !isValidName(name)) return fail(`${path}.name`);
    if (!isInt(zones) || zones < 2) return fail(`${path}.zones`);
    if (!isInt(regions) || regions < 0 || regions >= zones || regions === 1) return fail(`${path}.regions`);
    if (!isInt(bytes) || bytes < 0) return fail(`${path}.bytes`);
    countries.push({ id, name, zones, regions, bytes });
  }
  return { ok: true, value: { countries } };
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

function parseParams(value: unknown): LibraryRead<ImportParams> {
  if (!isRec(value)) return fail('country.params');
  const allowed = ['side', 'margin', 'minPieceSize', 'projection', 'gapFill', 'contextGap', 'exclaveReach', 'enclosedReach', 'tiling'];
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return fail(`country.params.${key}`);
  const side = own(value, 'side');
  const margin = own(value, 'margin');
  const minPieceSize = own(value, 'minPieceSize');
  const projection = own(value, 'projection');
  if (!isInt(side) || side < 64 || side > 4096) return fail('country.params.side');
  if (!isNum(margin) || margin < 0 || margin > 0.5) return fail('country.params.margin');
  if (!isInt(minPieceSize) || minPieceSize < 1 || minPieceSize > 10000) return fail('country.params.minPieceSize');
  if (projection !== 'laea' && projection !== 'equal-earth' && projection !== 'robinson') return fail('country.params.projection');
  const out: ImportParams = { side, margin, minPieceSize, projection };
  const gapFill = own(value, 'gapFill');
  if (Object.hasOwn(value, 'gapFill')) {
    if (!isInt(gapFill) || gapFill < 1 || gapFill > 10000) return fail('country.params.gapFill');
    out.gapFill = gapFill;
  }
  const contextGap = own(value, 'contextGap');
  if (Object.hasOwn(value, 'contextGap')) {
    if (!isInt(contextGap) || contextGap < 0 || contextGap > 16) return fail('country.params.contextGap');
    out.contextGap = contextGap;
  }
  const exclaveReach = own(value, 'exclaveReach');
  if (Object.hasOwn(value, 'exclaveReach')) {
    if (!isInt(exclaveReach) || exclaveReach < 0 || exclaveReach > 1024) return fail('country.params.exclaveReach');
    out.exclaveReach = exclaveReach;
  }
  const enclosedReach = own(value, 'enclosedReach');
  if (Object.hasOwn(value, 'enclosedReach')) {
    if (!isInt(enclosedReach) || enclosedReach < 0 || enclosedReach > 16384) return fail('country.params.enclosedReach');
    out.enclosedReach = enclosedReach;
  }
  if (Object.hasOwn(value, 'tiling')) {
    if (own(value, 'tiling') !== false) return fail('country.params.tiling');
    out.tiling = false;
  }
  return { ok: true, value: out };
}

/** Reads and validates one country file (UTF-8 JSON). */
export function readLibraryCountry(bytes: Uint8Array): LibraryRead<LibraryMap> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseLibraryCountry(parsed.value) : parsed;
}

/** Validates and decodes one parsed country file to its map, with closed rings in degrees. */
export function parseLibraryCountry(raw: unknown): LibraryRead<LibraryMap> {
  if (!isRec(raw)) return fail('country');
  for (const key of Object.keys(raw)) {
    if (!['v', 'id', 'name', 'zones', 'grid', 'geometry', 'params', 'insets', 'exclude'].includes(key)) return fail(`country.${key}`);
  }
  if (own(raw, 'v') !== 1) return fail('country.v');
  const id = own(raw, 'id');
  if (typeof id !== 'string' || !/^[A-Z]{2}$/.test(id)) return fail('country.id');
  const name = own(raw, 'name');
  if (typeof name !== 'string' || !isValidName(name)) return fail('country.name');
  const grid = own(raw, 'grid');
  if (!isNum(grid) || grid <= 0) return fail('country.grid');
  const zonesRaw = own(raw, 'zones');
  if (!Array.isArray(zonesRaw) || zonesRaw.length === 0) return fail('country.zones');
  const zones: { key: string; name: string; region?: string; polygons: LibraryPolygon[] }[] = [];
  const keys = new Set<string>();
  for (let i = 0; i < zonesRaw.length; i++) {
    const item: unknown = zonesRaw[i];
    const path = `country.zones[${i}]`;
    if (!isRec(item)) return fail(path);
    for (const key of Object.keys(item)) if (key !== 'k' && key !== 'n' && key !== 'r') return fail(`${path}.${key}`);
    const key = own(item, 'k');
    const zoneName = own(item, 'n');
    const region = own(item, 'r');
    if (typeof key !== 'string' || key === '' || key.length > 256 || keys.has(key)) return fail(`${path}.k`);
    keys.add(key);
    if (typeof zoneName !== 'string' || !isValidName(zoneName)) return fail(`${path}.n`);
    if (Object.hasOwn(item, 'r') && (typeof region !== 'string' || !isValidName(region))) return fail(`${path}.r`);
    zones.push({ key, name: zoneName, ...(typeof region === 'string' ? { region } : {}), polygons: [] });
  }
  const excludeRaw = own(raw, 'exclude');
  if (!Array.isArray(excludeRaw)) return fail('country.exclude');
  const exclude: string[] = [];
  const excludeSet = new Set<string>();
  for (let i = 0; i < excludeRaw.length; i++) {
    const key: unknown = excludeRaw[i];
    if (typeof key !== 'string' || !keys.has(key) || excludeSet.has(key)) return fail(`country.exclude[${i}]`);
    excludeSet.add(key);
    exclude.push(key);
  }
  const playableIndices = zones.map((_, i) => i).filter((i) => !excludeSet.has(zones[i]!.key));
  if (playableIndices.length < 2) return fail('country.zones');

  const anyRegion = zones.some((z) => z.region !== undefined);
  const regions: string[] = [];
  if (anyRegion) {
    const seen = new Set<string>();
    for (const index of playableIndices) {
      const zone = zones[index]!;
      if (zone.region === undefined) return fail(`country.zones[${index}].r`);
      if (!seen.has(zone.region)) {
        seen.add(zone.region);
        regions.push(zone.region);
      }
    }
    if (regions.length < 2 || regions.length > playableIndices.length - 1) return fail('country.zones.r');
  }

  const geometryRaw = own(raw, 'geometry');
  if (!Array.isArray(geometryRaw)) return fail('country.geometry');
  const seenZones = new Set<number>();
  for (let i = 0; i < geometryRaw.length; i++) {
    const path = `country.geometry[${i}]`;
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
    if (!excludeSet.has(zones[i]!.key) && zones[i]!.polygons.length === 0) return fail(`country.geometry[zone:${zones[i]!.key}]`);
  }

  const params = parseParams(own(raw, 'params'));
  if (!params.ok) return params;
  const insetsRaw = own(raw, 'insets');
  if (!Array.isArray(insetsRaw)) return fail('country.insets');
  const insets: InsetEntry[] = [];
  for (let i = 0; i < insetsRaw.length; i++) {
    const inset = parseInset(insetsRaw[i], `country.insets[${i}]`);
    if (!inset.ok) return inset;
    insets.push(inset.value);
  }
  return {
    ok: true,
    value: {
      id,
      name,
      zones: zones.map((zone) => ({
        key: zone.key,
        name: zone.name,
        ...(zone.region === undefined ? {} : { region: zone.region }),
        polygons: zone.polygons,
      })),
      exclude,
      regions,
      params: params.value,
      insets,
    },
  };
}

/** Zones the generator left out of the map, in file order. */
export function excludedZones(map: LibraryMap): { key: string; name: string }[] {
  const set = new Set(map.exclude);
  return map.zones.filter((zone) => set.has(zone.key)).map((zone) => ({ key: zone.key, name: zone.name }));
}

/** Names of the zones left out, for the screen warning. */
export function excludedZoneNames(map: LibraryMap): string[] {
  return excludedZones(map).map((zone) => zone.name);
}

const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Accent- and case-insensitive country search; an empty query returns every entry in order. */
export function searchLibraryCountries(countries: readonly LibraryIndexEntry[], query: string): LibraryIndexEntry[] {
  const needle = normalize(query.trim());
  if (needle === '') return [...countries];
  return countries.filter((entry) => normalize(entry.name).includes(needle));
}

/** Same suffix rule as the generator: repeated names get " (2)", " (3)" within the 80-code-point limit. */
function uniqueFactionNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    let n = 2;
    for (;;) {
      const suffix = ` (${n})`;
      const base = [...name].slice(0, Math.max(1, 80 - [...suffix].length)).join('').trimEnd();
      const candidate = base + suffix;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
      n++;
    }
  });
}

function geoJsonOf(map: LibraryMap): Record<string, unknown> {
  const features = map.zones.map((zone) => {
    const properties: Record<string, unknown> = { key: zone.key, name: zone.name };
    if (zone.region !== undefined) properties.region = zone.region;
    let geometry: Record<string, unknown>;
    if (zone.polygons.length === 1) {
      const p = zone.polygons[0]!;
      geometry = { type: 'Polygon', coordinates: [p.outer, ...p.holes] };
    } else {
      geometry = { type: 'MultiPolygon', coordinates: zone.polygons.map((p) => [p.outer, ...p.holes]) };
    }
    return { type: 'Feature', properties, geometry };
  });
  return { type: 'FeatureCollection', features };
}

const IMAGE_NAME = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|svg|heic|avif)$/i;

/**
 * The convert job request of one library map: a synthetic GeoJSON blob (decoded zones) plus the curation
 * JSON (fixed params, insets and exclusions; factions and colours derived from the grouping).
 */
export function libraryRequest(map: LibraryMap, options: LibraryRequestOptions): ConvertRequest {
  if (options.grouping !== 'zones' && options.grouping !== 'regions') throw new RangeError('invalid grouping');
  if (options.grouping === 'regions' && map.regions.length === 0) throw new RangeError('map has no regions');
  const excluded = new Set(map.exclude);
  const playable = map.zones.filter((zone) => !excluded.has(zone.key));
  let factions: { key: string; name: string; color: string }[];
  let factionBy: { property: string };
  if (options.grouping === 'regions') {
    const colors = distinctFactionColors(map.regions.length);
    factions = map.regions.map((region, i) => ({ key: region, name: region, color: colors[i]! }));
    factionBy = { property: 'region' };
  } else {
    const names = uniqueFactionNames(playable.map((zone) => zone.name));
    const colors = distinctFactionColors(playable.length);
    factions = playable.map((zone, i) => ({ key: zone.key, name: names[i]!, color: colors[i]! }));
    factionBy = { property: 'key' };
  }
  const curation = {
    primary: `${map.id}.geojson`,
    context: [],
    columns: { key: 'key', name: ['name'] },
    select: [],
    exclude: [...map.exclude],
    params: { ...map.params },
    units: {},
    territoryNames: {},
    factions,
    factionBy,
    seas: [],
    insets: map.insets,
  };
  let requestName = options.name.trim();
  if (requestName === '') requestName = `${map.id}.geojson`;
  if (IMAGE_NAME.test(requestName)) requestName += '.geojson';
  const file = new Blob([JSON.stringify(geoJsonOf(map))], { type: 'application/geo+json' });
  return { job: 'convert', file, name: requestName, curation: JSON.stringify(curation) };
}
