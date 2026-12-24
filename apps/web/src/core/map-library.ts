// Spec 052 map library (delivery 1): pure types, readers and validators for the offline country library,
// accent-insensitive search, and the conversion request for the existing worker (`runJob` convert).
// No DOM, no I/O, no clock and no randomness.
import { isValidColor, isValidName, shortNameProblems, type MapSourceId } from '@mbrg/shared';
import type { Filter, InsetEntry } from '@mbrg/build-map/importer';
import { distinctFactionColors } from './colors';
import type { ImportParams, ImportTiling } from './import-curation';
import type { JobRequest } from './import-messages';

/** Base path of the static library under the web app public folder. */
export const LIBRARY_BASE = '/library';
export const LIBRARY_INDEX_URL = `${LIBRARY_BASE}/index.json`;
/** Shared simplified world-land context file, loaded only by maps that draw grey neighbours. */
export const LIBRARY_CONTEXT_URL = `${LIBRARY_BASE}/context.geojson`;
export const LIBRARY_CONTEXT_NAME = 'context.geojson';

/** URL of one country file (id is two uppercase letters). */
export function libraryCountryUrl(id: string): string {
  return `${LIBRARY_BASE}/countries/${id}.json`;
}

/** URL of one region file (subregion map or whole-continent descriptor). */
export function libraryRegionUrl(id: string): string {
  return `${LIBRARY_BASE}/regions/${id}.json`;
}

/** URL of one small PNG thumbnail of a region mode (whole continents have none for provinces). */
export function libraryRegionThumbUrl(id: string, mode: LibraryRegionMode): string {
  return `${LIBRARY_BASE}/thumbs/${id}-${mode}.png`;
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
  /** Spec 052 FR-989: the name drawn on the map for the faction of this zone; lists and texts keep `name`. */
  readonly shortName?: string;
  readonly region?: string;
  /** Preferred #rrggbb colour stored by the generator (absent in older files). */
  readonly color?: string;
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
  /** Automatic sea seeds of this map; absent means no sea (old maps or landlocked). */
  readonly seas?: LibrarySea[];
  /** Longitude rotation of the stored geometry; the shared context is rotated by the same amount before conversion. */
  readonly rotation?: number;
  /** Preferred #rrggbb colour per region in `regions` order (absent in older files). */
  readonly regionColors?: readonly string[];
}

/** One sea seed as stored in a library map or region mode plan. */
export interface LibrarySea {
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
}

export interface LibraryIndexEntry {
  readonly id: string;
  readonly name: string;
  readonly zones: number;
  readonly regions: number;
  readonly bytes: number;
}

export type LibraryRegionMode = 'countries' | 'provinces';

export interface LibraryRegionIndexEntry {
  readonly id: string;
  readonly name: string;
  readonly continent: string;
  /** Number of zones/factions offered in each mode (provinces is absent on whole continents). */
  readonly modes: { readonly countries: number; readonly provinces?: number };
  /** Uncompressed bytes a browser fetches for this region (region descriptor + reused part files). */
  readonly bytes: number;
  /** Extra search terms from the reviewed region table (Spanish aliases, without accents or case when searched). */
  readonly aliases?: readonly string[];
  /** Spanish names of the countries in this region, for country-name search. */
  readonly countries?: readonly string[];
}

export interface LibraryIndex {
  readonly countries: LibraryIndexEntry[];
  readonly regions: LibraryRegionIndexEntry[];
}

/** One mode plan of a region file. */
export interface LibraryRegionModePlan {
  readonly params: ImportParams;
  readonly insets: InsetEntry[];
  readonly seas?: LibrarySea[];
  readonly exclude: string[];
  readonly omit: string[];
  readonly leftOut: string[];
  /** Preferred #rrggbb colour per playable faction, in mode order (absent in older files). */
  readonly colors?: readonly string[];
}

export interface LibraryRegionZone extends LibraryZone {
  readonly country: string;
}

/** The parsed form of a region file (a subregion map or a whole-continent descriptor). */
export interface LibraryRegion {
  readonly id: string;
  readonly name: string;
  readonly continent: string;
  readonly countries: { readonly id: string; readonly name: string }[];
  /** Subregion ids this continent descriptor reuses; empty for a subregion file. */
  readonly parts: string[];
  readonly zones: LibraryRegionZone[];
  /** Longitude rotation of the stored geometry; the shared context is rotated by the same amount before conversion. */
  readonly rotation?: number;
  readonly modes: { readonly countries: LibraryRegionModePlan; readonly provinces?: LibraryRegionModePlan };
}

export type LibraryRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

export interface LibraryRequestOptions {
  /** Request name (source label) passed to the convert job. */
  readonly name: string;
  readonly grouping: 'zones' | 'regions';
  /** Shared context bytes (fetch `LIBRARY_CONTEXT_URL` once); when present and the map has sea, grey neighbours are drawn. */
  readonly context?: Blob;
  /** Where the map data comes from (spec 052 FR-987); invented maps name none. */
  readonly source?: MapSourceId;
}

export interface LibraryRegionRequestOptions {
  readonly name: string;
  /** `countries`: one zone and one faction per country (whole continents and subregions); `provinces`: one faction per province (subregions only). */
  readonly mode: LibraryRegionMode;
  /** Shared context bytes (fetch `LIBRARY_CONTEXT_URL` once); optional, needed for grey neighbours. */
  readonly context?: Blob;
  /** Where the map data comes from (spec 052 FR-987). */
  readonly source?: MapSourceId;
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

/** Validates the parsed index object. A missing `regions` list is an older index and reads as empty. */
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
  const regions: LibraryRegionIndexEntry[] = [];
  if (Object.hasOwn(raw, 'regions')) {
    const regionList = own(raw, 'regions');
    if (!Array.isArray(regionList)) return fail('index.regions');
    const regionIds = new Set<string>();
    for (let i = 0; i < regionList.length; i++) {
      const item: unknown = regionList[i];
      const path = `index.regions[${i}]`;
      if (!isRec(item)) return fail(path);
      for (const key of Object.keys(item)) {
        if (!['id', 'name', 'continent', 'modes', 'bytes', 'aliases', 'countries'].includes(key)) return fail(`${path}.${key}`);
      }
      const id = own(item, 'id');
      const name = own(item, 'name');
      const continent = own(item, 'continent');
      const modes = own(item, 'modes');
      const bytes = own(item, 'bytes');
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id) || regionIds.has(id)) return fail(`${path}.id`);
      regionIds.add(id);
      if (typeof name !== 'string' || !isValidName(name)) return fail(`${path}.name`);
      if (typeof continent !== 'string' || !isValidName(continent)) return fail(`${path}.continent`);
      if (!isRec(modes)) return fail(`${path}.modes`);
      for (const key of Object.keys(modes)) if (key !== 'countries' && key !== 'provinces') return fail(`${path}.modes.${key}`);
      const modeCountries = own(modes, 'countries');
      if (!isInt(modeCountries) || modeCountries < 1) return fail(`${path}.modes.countries`);
      const modeProvinces = own(modes, 'provinces');
      if (Object.hasOwn(modes, 'provinces') && (!isInt(modeProvinces) || modeProvinces < 1)) return fail(`${path}.modes.provinces`);
      if (!isInt(bytes) || bytes < 0) return fail(`${path}.bytes`);
      let aliases: string[] | undefined;
      if (Object.hasOwn(item, 'aliases')) {
        const rawAliases = own(item, 'aliases');
        if (!Array.isArray(rawAliases) || !rawAliases.every((entry) => typeof entry === 'string' && isValidName(entry))) return fail(`${path}.aliases`);
        aliases = [...(rawAliases as string[])];
      }
      let countryNames: string[] | undefined;
      if (Object.hasOwn(item, 'countries')) {
        const rawCountries = own(item, 'countries');
        if (!Array.isArray(rawCountries) || !rawCountries.every((entry) => typeof entry === 'string' && isValidName(entry))) return fail(`${path}.countries`);
        countryNames = [...(rawCountries as string[])];
      }
      regions.push({
        id,
        name,
        continent,
        modes: { countries: modeCountries, ...(typeof modeProvinces === 'number' ? { provinces: modeProvinces } : {}) },
        bytes,
        ...(aliases === undefined ? {} : { aliases }),
        ...(countryNames === undefined ? {} : { countries: countryNames }),
      });
    }
  }
  return { ok: true, value: { countries, regions } };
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
  if (!isRec(value)) return fail('country.params.tiling');
  const allowed = ['targetTiles', 'tileKm', 'openTileKm', 'farTileKm', 'coastBandKm', 'reachKm', 'maxTiles', 'zones'];
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return fail(`country.params.tiling.${key}`);
  const out: ImportTiling = {};
  for (const key of ['targetTiles', 'maxTiles'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const n = own(value, key);
    if (!isInt(n) || n < 1 || n > 100_000) return fail(`country.params.tiling.${key}`);
    out[key] = n;
  }
  for (const key of ['tileKm', 'openTileKm', 'farTileKm', 'coastBandKm', 'reachKm'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const n = own(value, key);
    if (!isNum(n) || n <= 0) return fail(`country.params.tiling.${key}`);
    out[key] = n;
  }
  if (Object.hasOwn(value, 'zones')) {
    const zones = own(value, 'zones');
    if (!isRec(zones)) return fail('country.params.tiling.zones');
    const parsed: Record<string, number> = {};
    for (const name of Object.keys(zones)) {
      const n = zones[name];
      if (!isNum(n) || n < 0) return fail(`country.params.tiling.zones.${name}`);
      parsed[name] = n;
    }
    out.zones = parsed;
  }
  return { ok: true, value: out };
}

function parseParams(value: unknown): LibraryRead<ImportParams> {
  if (!isRec(value)) return fail('country.params');
  const allowed = ['side', 'margin', 'minPieceSize', 'projection', 'gapFill', 'contextGap', 'exclaveReach', 'enclosedReach', 'tiling', 'crop'];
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
    if (!isRec(rawCrop)) return fail('country.params.crop');
    for (const key of Object.keys(rawCrop)) if (!['x', 'y', 'width', 'height'].includes(key)) return fail(`country.params.crop.${key}`);
    const x = own(rawCrop, 'x');
    const y = own(rawCrop, 'y');
    const width = own(rawCrop, 'width');
    const height = own(rawCrop, 'height');
    if (!isInt(x) || x < 0 || !isInt(width) || width < 1 || x + width > side) return fail('country.params.crop');
    if (!isInt(y) || y < 0 || !isInt(height) || height < 1 || y + height > side) return fail('country.params.crop');
    out.crop = { x, y, width, height };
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

/** Reads and validates one country file (UTF-8 JSON). */
export function readLibraryCountry(bytes: Uint8Array): LibraryRead<LibraryMap> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseLibraryCountry(parsed.value) : parsed;
}

/** Validates and decodes one parsed country file to its map, with closed rings in degrees. */
export function parseLibraryCountry(raw: unknown): LibraryRead<LibraryMap> {
  if (!isRec(raw)) return fail('country');
  for (const key of Object.keys(raw)) {
    if (!['v', 'id', 'name', 'zones', 'grid', 'geometry', 'params', 'insets', 'seas', 'exclude', 'rotation', 'regionColors'].includes(key)) return fail(`country.${key}`);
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
  const zones: { key: string; name: string; region?: string; color?: string; polygons: LibraryPolygon[] }[] = [];
  const keys = new Set<string>();
  for (let i = 0; i < zonesRaw.length; i++) {
    const item: unknown = zonesRaw[i];
    const path = `country.zones[${i}]`;
    if (!isRec(item)) return fail(path);
    for (const key of Object.keys(item)) if (key !== 'k' && key !== 'n' && key !== 'r' && key !== 'col') return fail(`${path}.${key}`);
    const key = own(item, 'k');
    const zoneName = own(item, 'n');
    const region = own(item, 'r');
    const color = own(item, 'col');
    if (typeof key !== 'string' || key === '' || key.length > 256 || keys.has(key)) return fail(`${path}.k`);
    keys.add(key);
    if (typeof zoneName !== 'string' || !isValidName(zoneName)) return fail(`${path}.n`);
    if (Object.hasOwn(item, 'r') && (typeof region !== 'string' || !isValidName(region))) return fail(`${path}.r`);
    if (Object.hasOwn(item, 'col') && (typeof color !== 'string' || !isValidColor(color))) return fail(`${path}.col`);
    zones.push({
      key,
      name: zoneName,
      ...(typeof region === 'string' ? { region } : {}),
      ...(typeof color === 'string' ? { color } : {}),
      polygons: [],
    });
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
  let rotation: number | undefined;
  if (Object.hasOwn(raw, 'rotation')) {
    const value = own(raw, 'rotation');
    if (!isNum(value)) return fail('country.rotation');
    rotation = value;
  }
  let seas: LibrarySea[] = [];
  if (Object.hasOwn(raw, 'seas')) {
    const parsedSeas = parseSeaList(own(raw, 'seas'), 'country.seas');
    if (!parsedSeas.ok) return parsedSeas;
    seas = parsedSeas.value;
  }
  let regionColors: string[] | undefined;
  if (Object.hasOwn(raw, 'regionColors')) {
    const rawColors = own(raw, 'regionColors');
    if (!Array.isArray(rawColors) || rawColors.length !== regions.length || regions.length === 0) return fail('country.regionColors');
    const list: string[] = [];
    for (let i = 0; i < rawColors.length; i++) {
      const color = rawColors[i];
      if (typeof color !== 'string' || !isValidColor(color)) return fail(`country.regionColors[${i}]`);
      list.push(color);
    }
    regionColors = list;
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
        ...(zone.color === undefined ? {} : { color: zone.color }),
        polygons: zone.polygons,
      })),
      exclude,
      regions,
      params: params.value,
      insets,
      ...(seas.length === 0 ? {} : { seas }),
      ...(rotation === undefined ? {} : { rotation }),
      ...(regionColors === undefined ? {} : { regionColors }),
    },
  };
}

function parseStringList(value: unknown, path: string): LibraryRead<string[]> {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) return fail(path);
  return { ok: true, value: [...(value as string[])] };
}

function parseRegionMode(value: unknown, path: string): LibraryRead<LibraryRegionModePlan> {
  if (!isRec(value)) return fail(path);
  for (const key of Object.keys(value)) {
    if (!['params', 'insets', 'seas', 'exclude', 'omit', 'leftOut', 'colors'].includes(key)) return fail(`${path}.${key}`);
  }
  const params = parseParams(own(value, 'params'));
  if (!params.ok) return params;
  const insetsRaw = own(value, 'insets');
  if (!Array.isArray(insetsRaw)) return fail(`${path}.insets`);
  const insets: InsetEntry[] = [];
  for (let i = 0; i < insetsRaw.length; i++) {
    const inset = parseInset(insetsRaw[i], `${path}.insets[${i}]`);
    if (!inset.ok) return inset;
    insets.push(inset.value);
  }
  let seas: LibrarySea[] = [];
  if (Object.hasOwn(value, 'seas')) {
    const parsedSeas = parseSeaList(own(value, 'seas'), `${path}.seas`);
    if (!parsedSeas.ok) return parsedSeas;
    seas = parsedSeas.value;
  }
  const exclude = parseStringList(own(value, 'exclude'), `${path}.exclude`);
  if (!exclude.ok) return exclude;
  let omit: LibraryRead<string[]> = { ok: true, value: [] };
  if (Object.hasOwn(value, 'omit')) omit = parseStringList(own(value, 'omit'), `${path}.omit`);
  if (!omit.ok) return omit;
  let leftOut: LibraryRead<string[]> = { ok: true, value: [] };
  if (Object.hasOwn(value, 'leftOut')) leftOut = parseStringList(own(value, 'leftOut'), `${path}.leftOut`);
  if (!leftOut.ok) return leftOut;
  let colors: string[] | undefined;
  if (Object.hasOwn(value, 'colors')) {
    const rawColors = own(value, 'colors');
    if (!Array.isArray(rawColors)) return fail(`${path}.colors`);
    const list: string[] = [];
    for (let i = 0; i < rawColors.length; i++) {
      const color = rawColors[i];
      if (typeof color !== 'string' || !isValidColor(color)) return fail(`${path}.colors[${i}]`);
      list.push(color);
    }
    colors = list;
  }
  return {
    ok: true,
    value: {
      params: params.value,
      insets,
      ...(seas.length === 0 ? {} : { seas }),
      exclude: exclude.value,
      omit: omit.value,
      leftOut: leftOut.value,
      ...(colors === undefined ? {} : { colors }),
    },
  };
}

/** Reads and validates one region file (UTF-8 JSON). */
export function readLibraryRegion(bytes: Uint8Array): LibraryRead<LibraryRegion> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseLibraryRegion(parsed.value) : parsed;
}

/** Validates and decodes one parsed region file (a subregion map or a whole-continent descriptor). */
export function parseLibraryRegion(raw: unknown): LibraryRead<LibraryRegion> {
  if (!isRec(raw)) return fail('region');
  for (const key of Object.keys(raw)) {
    if (!['v', 'id', 'name', 'continent', 'countries', 'parts', 'zones', 'grid', 'geometry', 'rotation', 'modes'].includes(key)) return fail(`region.${key}`);
  }
  if (own(raw, 'v') !== 1) return fail('region.v');
  const id = own(raw, 'id');
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) return fail('region.id');
  const name = own(raw, 'name');
  if (typeof name !== 'string' || !isValidName(name)) return fail('region.name');
  const continent = own(raw, 'continent');
  if (typeof continent !== 'string' || !isValidName(continent)) return fail('region.continent');
  const countriesRaw = own(raw, 'countries');
  if (!Array.isArray(countriesRaw) || countriesRaw.length === 0) return fail('region.countries');
  const countries: { id: string; name: string }[] = [];
  const countryIds = new Set<string>();
  for (let i = 0; i < countriesRaw.length; i++) {
    const item: unknown = countriesRaw[i];
    const path = `region.countries[${i}]`;
    if (!isRec(item)) return fail(path);
    for (const key of Object.keys(item)) if (key !== 'id' && key !== 'name') return fail(`${path}.${key}`);
    const cid = own(item, 'id');
    const cname = own(item, 'name');
    if (typeof cid !== 'string' || !/^[A-Z]{2}$/.test(cid) || countryIds.has(cid)) return fail(`${path}.id`);
    countryIds.add(cid);
    if (typeof cname !== 'string' || !isValidName(cname)) return fail(`${path}.name`);
    countries.push({ id: cid, name: cname });
  }
  let rotation: number | undefined;
  if (Object.hasOwn(raw, 'rotation')) {
    const value = own(raw, 'rotation');
    if (!isNum(value)) return fail('region.rotation');
    rotation = value;
  }
  let parts: string[] = [];
  if (Object.hasOwn(raw, 'parts')) {
    const parsedParts = parseStringList(own(raw, 'parts'), 'region.parts');
    if (!parsedParts.ok) return parsedParts;
    parts = parsedParts.value;
  }
  const modesRaw = own(raw, 'modes');
  if (!isRec(modesRaw)) return fail('region.modes');
  for (const key of Object.keys(modesRaw)) if (key !== 'countries' && key !== 'provinces') return fail(`region.modes.${key}`);
  const countriesMode = parseRegionMode(own(modesRaw, 'countries'), 'region.modes.countries');
  if (!countriesMode.ok) return countriesMode;
  const provincesMode = Object.hasOwn(modesRaw, 'provinces') ? parseRegionMode(own(modesRaw, 'provinces'), 'region.modes.provinces') : undefined;
  if (provincesMode !== undefined && !provincesMode.ok) return provincesMode;

  const zones: { key: string; name: string; country: string; polygons: LibraryPolygon[] }[] = [];
  const hasZoneFields = Object.hasOwn(raw, 'zones') || Object.hasOwn(raw, 'grid') || Object.hasOwn(raw, 'geometry');
  if (parts.length === 0 || hasZoneFields) {
    const zonesRaw = own(raw, 'zones');
    if (!Array.isArray(zonesRaw) || zonesRaw.length === 0) return fail('region.zones');
    const keys = new Set<string>();
    for (let i = 0; i < zonesRaw.length; i++) {
      const item: unknown = zonesRaw[i];
      const path = `region.zones[${i}]`;
      if (!isRec(item)) return fail(path);
      for (const key of Object.keys(item)) if (!['k', 'n', 'c'].includes(key)) return fail(`${path}.${key}`);
      const key = own(item, 'k');
      const zoneName = own(item, 'n');
      const cid = own(item, 'c');
      if (typeof key !== 'string' || key === '' || key.length > 256 || keys.has(key)) return fail(`${path}.k`);
      keys.add(key);
      if (typeof zoneName !== 'string' || !isValidName(zoneName)) return fail(`${path}.n`);
      if (typeof cid !== 'string' || !countryIds.has(cid)) return fail(`${path}.c`);
      zones.push({ key, name: zoneName, country: cid, polygons: [] });
    }
    const grid = own(raw, 'grid');
    if (!isNum(grid) || grid <= 0) return fail('region.grid');
    const geometryRaw = own(raw, 'geometry');
    if (!Array.isArray(geometryRaw)) return fail('region.geometry');
    const seenZones = new Set<number>();
    for (let i = 0; i < geometryRaw.length; i++) {
      const path = `region.geometry[${i}]`;
      const entry: unknown = geometryRaw[i];
      if (!Array.isArray(entry) || entry.length !== 2) return fail(path);
      const zoneIndex = entry[0];
      const polygonsRaw = entry[1];
      if (!isInt(zoneIndex) || zoneIndex < 0 || zoneIndex >= zones.length || seenZones.has(zoneIndex) || !Array.isArray(polygonsRaw)) return fail(path);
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
    for (let i = 0; i < zones.length; i++) if (!seenZones.has(i)) return fail(`region.geometry[zone:${i}]`);
    if (parts.length === 0) {
      if (provincesMode === undefined) return fail('region.modes.provinces');
      // Referential checks inside a subregion file.
      const zoneKeys = new Set(zones.map((z) => z.key));
      for (const key of countriesMode.value.exclude) if (!countryIds.has(key)) return fail('region.modes.countries.exclude');
      for (const key of countriesMode.value.omit) if (!zoneKeys.has(key)) return fail('region.modes.countries.omit');
      for (const key of provincesMode.value.exclude) if (!zoneKeys.has(key)) return fail('region.modes.provinces.exclude');
    } else {
      if (provincesMode !== undefined) return fail('region.modes.provinces');
      for (const key of countriesMode.value.exclude) if (!countryIds.has(key)) return fail('region.modes.countries.exclude');
      for (const key of countriesMode.value.omit) if (!key.includes(':')) return fail('region.modes.countries.omit');
    }
  } else {
    if (provincesMode !== undefined) return fail('region.modes.provinces');
    for (const key of countriesMode.value.exclude) if (!countryIds.has(key)) return fail('region.modes.countries.exclude');
    for (const key of countriesMode.value.omit) if (!key.includes(':')) return fail('region.modes.countries.omit');
  }
  const region: LibraryRegion = {
    id,
    name,
    continent,
    countries,
    parts,
    zones: zones.map((zone) => ({ key: zone.key, name: zone.name, country: zone.country, polygons: zone.polygons })),
    ...(rotation === undefined ? {} : { rotation }),
    modes: {
      countries: countriesMode.value,
      ...(provincesMode !== undefined || parts.length === 0 ? { provinces: provincesMode?.value } : {}),
    },
  };
  return { ok: true, value: region };
}

/**
 * Composes the LibraryMap of one region mode from its parsed files. Countries mode merges every country's
 * provinces into one zone (internal borders disappear in the id image: one territory per country); provinces mode
 * keeps every province as its own zone. Pure; throws RangeError for an unknown region, a missing part or a mode
 * the region does not offer (whole continents have no provinces mode).
 */
export function regionLibraryMap(regions: readonly LibraryRegion[], regionId: string, mode: LibraryRegionMode): LibraryMap {
  const target = regions.find((region) => region.id === regionId);
  if (target === undefined) throw new RangeError('unknown region');
  const sources = [target, ...target.parts.map((partId) => {
    const part = regions.find((region) => region.id === partId);
    if (part === undefined) throw new RangeError(`missing region part: ${partId}`);
    return part;
  })];
  const plan = mode === 'provinces' ? target.modes.provinces : target.modes.countries;
  if (plan === undefined || (mode === 'provinces' && target.parts.length > 0)) throw new RangeError('mode not offered');
  const attachZoneColors = (zones: LibraryZone[], excluded: ReadonlySet<string>): LibraryZone[] => {
    if (plan.colors === undefined) return zones;
    const playableCount = zones.reduce((n, zone) => n + (excluded.has(zone.key) ? 0 : 1), 0);
    if (plan.colors.length !== playableCount) return zones;
    let index = 0;
    return zones.map((zone) => {
      if (excluded.has(zone.key)) return zone;
      const color = plan.colors![index++]!;
      return { ...zone, color };
    });
  };
  if (mode === 'provinces') {
    const all = sources.flatMap((source) =>
      source.zones.map((zone) => ({ key: zone.key, name: zone.name, ...(zone.shortName === undefined ? {} : { shortName: zone.shortName }), polygons: zone.polygons })),
    );
    const zones = attachZoneColors(all, new Set(plan.exclude));
    return {
      id: target.id,
      name: target.name,
      zones,
      exclude: [...plan.exclude],
      regions: [],
      params: plan.params,
      insets: plan.insets,
      ...(plan.seas === undefined ? {} : { seas: plan.seas }),
      ...(target.rotation === undefined ? {} : { rotation: target.rotation }),
    };
  }
  const omit = new Set(plan.omit);
  const allZones = sources.flatMap((source) => source.zones);
  const rawZones: LibraryZone[] = [];
  for (const country of target.countries) {
    const own = allZones.filter((zone) => zone.country === country.id && !omit.has(zone.key));
    if (own.length === 0) continue;
    rawZones.push({ key: country.id, name: country.name, polygons: own.flatMap((zone) => zone.polygons) });
  }
  const zones = attachZoneColors(rawZones, new Set(plan.exclude));
  return {
    id: target.id,
    name: target.name,
    zones,
    exclude: [...plan.exclude],
    regions: [],
    params: plan.params,
    insets: plan.insets,
    ...(plan.seas === undefined ? {} : { seas: plan.seas }),
    ...(target.rotation === undefined ? {} : { rotation: target.rotation }),
  };
}

/** The factions without the short names that cannot be drawn: library data never stops a conversion or an upload (FR-989). */
function withDrawableShortNames<T extends { name: string; shortName?: string }>(factions: readonly T[]): T[] {
  const unusable = new Set(shortNameProblems(factions).map((p) => p.position));
  return factions.map((faction, i) => {
    if (!unusable.has(i)) return faction;
    const { shortName: _, ...rest } = faction;
    return rest as T;
  });
}

/** The convert job request of a region map in either mode (one zone/faction per country, or one per province). */
export function libraryRegionRequest(
  regions: readonly LibraryRegion[],
  regionId: string,
  options: LibraryRegionRequestOptions,
): ConvertRequest {
  const map = regionLibraryMap(regions, regionId, options.mode);
  return libraryRequest(map, {
    name: options.name,
    grouping: 'zones',
    ...(options.context === undefined ? {} : { context: options.context }),
    ...(options.source === undefined ? {} : { source: options.source }),
  });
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

/** Accent- and case-insensitive region search: name matches first, then aliases, then countries contained; an empty query returns every entry in order. */
export function searchLibraryRegions(regions: readonly LibraryRegionIndexEntry[], query: string): LibraryRegionIndexEntry[] {
  const needle = normalize(query.trim());
  if (needle === '') return [...regions];
  const rank = (entry: LibraryRegionIndexEntry): number => {
    if (normalize(entry.name).includes(needle)) return 0;
    if ((entry.aliases ?? []).some((alias) => normalize(alias).includes(needle))) return 1;
    if ((entry.countries ?? []).some((country) => normalize(country).includes(needle))) return 2;
    return -1;
  };
  return regions
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.entry);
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
  let factions: { key: string; name: string; shortName?: string; color: string }[];
  let factionBy: { property: string };
  if (options.grouping === 'regions') {
    const colors = distinctFactionColors(map.regions.length);
    const stored = map.regionColors !== undefined && map.regionColors.length === map.regions.length ? map.regionColors : undefined;
    factions = map.regions.map((region, i) => ({ key: region, name: region, color: stored?.[i] ?? colors[i]! }));
    factionBy = { property: 'region' };
  } else {
    const names = uniqueFactionNames(playable.map((zone) => zone.name));
    const colors = distinctFactionColors(playable.length);
    factions = withDrawableShortNames(
      playable.map((zone, i) => ({
        key: zone.key,
        name: names[i]!,
        ...(zone.shortName === undefined ? {} : { shortName: zone.shortName }),
        color: zone.color ?? colors[i]!,
      })),
    );
    factionBy = { property: 'key' };
  }
  const seas = (map.seas ?? []).map((sea) => ({ name: sea.name, lon: sea.lon, lat: sea.lat }));
  const useContext = options.context !== undefined && seas.length > 0;
  const curation = {
    primary: `${map.id}.geojson`,
    context: useContext ? [LIBRARY_CONTEXT_NAME] : [],
    columns: { key: 'key', name: ['name'] },
    select: [],
    exclude: [...map.exclude],
    params: { ...map.params },
    units: {},
    territoryNames: {},
    factions,
    factionBy,
    seas,
    insets: map.insets,
  };
  let requestName = options.name.trim();
  if (requestName === '') requestName = `${map.id}.geojson`;
  if (IMAGE_NAME.test(requestName)) requestName += '.geojson';
  const file = new Blob([JSON.stringify(geoJsonOf(map))], { type: 'application/geo+json' });
  return {
    job: 'convert',
    file,
    name: requestName,
    curation: JSON.stringify(curation),
    ...(useContext ? { context: options.context } : {}),
    ...(useContext && map.rotation !== undefined ? { contextRotation: map.rotation } : {}),
    ...(options.source === undefined ? {} : { source: options.source }),
  };
}
