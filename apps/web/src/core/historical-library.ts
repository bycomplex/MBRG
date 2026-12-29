// Spec 052 map library: pure readers, search and conversion request for the offline historical maps
// (Cliopatria). Returns the same `LibraryMap` the country/region readers return and reuses `libraryRequest`.
// No DOM, no I/O, no clock and no randomness.
import { isValidColor, isValidName } from '@mbrg/shared';
import { decodeJsonBytes, fail, isInt, isNum, isRec, own, parseExclude, parseGeometry, parseInsets, parseOptionalName, parseParams, parseSeaList } from './library-parse';
import {
  LIBRARY_BASE,
  libraryRequest,
  type LibraryMap,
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
  readonly nameEn?: string;
  readonly year: number;
  /** Spanish zone name (Europa, Asia del Sur...). */
  readonly zone: string;
  readonly zoneEn?: string;
  /** Playable factions of the map. */
  readonly zones: number;
  /** Uncompressed bytes of the map file. */
  readonly bytes: number;
}

export interface HistoricalIndex {
  readonly maps: HistoricalIndexEntry[];
}

export interface HistoricalRequestOptions {
  readonly name: string;
  /** Shared context bytes (fetch `LIBRARY_CONTEXT_URL` once); optional, needed for grey neighbours. */
  readonly context?: Blob;
  /** Data source code of the package (Spec 052 FR-987); historical maps are always Cliopatria. */
  readonly source?: 'cliopatria';
}

const HISTORICAL_ID = /^\d{3,4}-[a-z][a-z0-9-]*$/;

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
      if (!['id', 'name', 'year', 'zone', 'zones', 'bytes', 'nameEn', 'zoneEn'].includes(key)) return fail(`${path}.${key}`);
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
    const nameEn = parseOptionalName(item, 'nameEn', path);
    if (!nameEn.ok) return nameEn;
    const zoneEn = parseOptionalName(item, 'zoneEn', path);
    if (!zoneEn.ok) return zoneEn;
    maps.push({ id, name, ...(nameEn.value === undefined ? {} : { nameEn: nameEn.value }), year, zone, ...(zoneEn.value === undefined ? {} : { zoneEn: zoneEn.value }), zones, bytes });
  }
  return { ok: true, value: { maps } };
}

/** Reads and validates one historical map file (UTF-8 JSON). */
export function readHistoricalMap(bytes: Uint8Array): LibraryRead<LibraryMap> {
  const parsed = decodeJsonBytes(bytes);
  return parsed.ok ? parseHistoricalMap(parsed.value) : parsed;
}

/** Validates and decodes one parsed historical map file to the common `LibraryMap`, with closed rings in degrees. */
export function parseHistoricalMap(raw: unknown): LibraryRead<LibraryMap> {
  if (!isRec(raw)) return fail('historical-map');
  for (const key of Object.keys(raw)) {
    if (!['v', 'id', 'name', 'zones', 'grid', 'geometry', 'params', 'insets', 'seas', 'exclude', 'rotation', 'source', 'nameEn'].includes(key)) {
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
  const zones: { key: string; name: string; shortName?: string; nameEn?: string; shortNameEn?: string; color?: string; polygons: LibraryPolygon[] }[] = [];
  const keys = new Set<string>();
  for (let i = 0; i < zonesRaw.length; i++) {
    const item: unknown = zonesRaw[i];
    const path = `historical-map.zones[${i}]`;
    if (!isRec(item)) return fail(path);
    for (const key of Object.keys(item)) if (!['k', 'n', 'sn', 'ne', 'sne', 'col'].includes(key)) return fail(`${path}.${key}`);
    const nameEn = parseOptionalName(item, 'ne', path);
    if (!nameEn.ok) return nameEn;
    const shortNameEn = parseOptionalName(item, 'sne', path);
    if (!shortNameEn.ok) return shortNameEn;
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
      ...(nameEn.value === undefined ? {} : { nameEn: nameEn.value }),
      ...(shortNameEn.value === undefined ? {} : { shortNameEn: shortNameEn.value }),
      ...(typeof color === 'string' ? { color } : {}),
      polygons: [],
    });
  }
  const excluded = parseExclude(own(raw, 'exclude'), keys, 'historical-map');
  if (!excluded.ok) return excluded;
  const exclude = excluded.value;
  const excludeSet = new Set(exclude);
  const playable = zones.filter((zone) => !excludeSet.has(zone.key));
  if (playable.length < 2) return fail('historical-map.zones');
  const geometry = parseGeometry(own(raw, 'geometry'), zones, excludeSet, grid, 'historical-map');
  if (!geometry.ok) return geometry;
  const params = parseParams(own(raw, 'params'), 'historical-map', { absorbContextSlivers: true });
  if (!params.ok) return params;
  const insetList = parseInsets(own(raw, 'insets'), 'historical-map');
  if (!insetList.ok) return insetList;
  const insets = insetList.value;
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
  const mapped: LibraryZone[] = zones.map((zone) => ({
    key: zone.key,
    name: zone.name,
    ...(zone.shortName === undefined ? {} : { shortName: zone.shortName }),
    ...(zone.nameEn === undefined ? {} : { nameEn: zone.nameEn }),
    ...(zone.shortNameEn === undefined ? {} : { shortNameEn: zone.shortNameEn }),
    ...(zone.color === undefined ? {} : { color: zone.color }),
    polygons: zone.polygons,
  }));
  const mapNameEn = parseOptionalName(raw, 'nameEn', 'historical-map');
  if (!mapNameEn.ok) return mapNameEn;
  return {
    ok: true,
    value: {
      id,
      name,
      ...(mapNameEn.value === undefined ? {} : { nameEn: mapNameEn.value }),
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
  return libraryRequest(map, {
    name: options.name,
    grouping: 'zones',
    ...(options.context === undefined ? {} : { context: options.context }),
    source: options.source ?? 'cliopatria',
  });
}
