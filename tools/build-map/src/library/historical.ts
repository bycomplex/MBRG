// Spec 052 map library: historical maps from Cliopatria (Seshat Global History Databank, CC BY 4.0).
// Takes the reviewed table of year + zone + frame + Spanish faction names, keeps the active leaf polities
// (no RELATION rows, no parent aggregates in parentheses), clips them to the frame and converts them with
// the same region machinery: shared grey context, automatic sea, compact grid, colours, far pieces and insets.
// Pure and deterministic: no file system, no clock, no randomness.

import { isValidName } from '@mbrg/shared';
import type { ImportFeature } from '../importer/types';
import type { InsetEntry, Params, SeaEntry } from '../importer/curation';
import type { Converted, ImportError, ImportFailure } from '../importer/import';
import { convertMap } from '../importer/import';
import { encodeRing, niceStep } from './encoding';
import { LIBRARY_DEFAULTS, featuresOf, prepareLibraryConversion, type LibraryContext, type WZone } from './country';
import { quantizeWZone, solveMode } from './region';
import { assignLibraryColors, type ColorFaction } from './colors';
import { renderRegionThumb, THUMB_CONVERSION_MARGIN } from './thumb';
import { encodePalettePng } from '../io/palette-png';
import {
  dropFarPieces,
  polygonBbox,
  readGeometryPolygons,
  type DroppedPiece,
  type LonLat,
  type RawPolygon,
  type RawZone,
} from './zones';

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
export const CLIOPATRIA_LICENCE = 'CC BY 4.0';
export const CLIOPATRIA_LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/';
export const CLIOPATRIA_DOI = '10.1038/s41597-025-04516-9';
export const CLIOPATRIA_CREDIT =
  'Cliopatria, Seshat Global History Databank (CC BY 4.0, doi:10.1038/s41597-025-04516-9); filtered and simplified.';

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
  zones: { k: string; n: string; col?: string }[];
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
  /** Image side; 2048 in the real library, smaller only in tests. */
  side?: number;
  margin?: number;
  minPieceSize?: number;
  context?: LibraryContext;
  /** Render the PNG thumbnail from a wider conversion (default true). */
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
    const id = `${year}-${zone}`;
    if (ids.has(id)) throw new Error(`${path}.id:${id}`);
    ids.add(id);
    maps.push({ id, name: `${zoneName} ${year}`, year, zone, zoneName, frame: [west!, south!, east!, north!], names });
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

function zoneFactions(zones: readonly WZone[]): ColorFaction[] {
  return zones.map((zone) => ({ key: zone.key, polygons: zone.polygons.map((p) => ({ outer: p.outer })) }));
}

function errorKinds(errors: readonly ImportError[]): string {
  const kinds: string[] = [];
  for (const error of errors) if (!kinds.includes(error.kind)) kinds.push(error.kind);
  return kinds.join(',');
}

export interface HistoricalPrepare {
  zones: RawZone[];
  outsideFrame: string[];
  sourceFactions: number;
  droppedPieces: number;
  /** Per-zone dropped piece details, for the CLI report. */
  dropped: { key: string; name: string; pieces: DroppedPiece[] }[];
}

/** Selects the active polities of one map, applies the reviewed Spanish names and clips them to its frame. */
export function prepareHistoricalZones(
  data: CliopatriaData,
  spec: HistoricalMapSpec,
): { ok: true; value: HistoricalPrepare } | { ok: false; error: string } {
  const stepName = new Map<string, string>();
  for (const [sourceName, spanish] of Object.entries(spec.names)) stepName.set(sourceName, spanish);
  const seenNames = new Set<string>();
  for (const spanish of Object.values(spec.names)) {
    if (seenNames.has(spanish)) return { ok: false, error: `duplicate-table-name:${spanish}` };
    seenNames.add(spanish);
  }
  const raw: RawZone[] = [];
  const outsideFrame: string[] = [];
  const keys = new Set<string>();
  let sourceFactions = 0;
  for (const polity of data.polities) {
    if (polity.fromYear > spec.year || spec.year > polity.toYear) continue;
    if (!intersectsFrame(polity.polygons, spec.frame)) continue;
    sourceFactions++;
    const spanish = spec.names[polity.name];
    if (spanish === undefined) return { ok: false, error: `name-not-in-table:${polity.name}` };
    if (keys.has(polity.name)) return { ok: false, error: `duplicate-active-polity:${polity.name}` };
    const clipped = clipPolygonsToFrame(polity.polygons, spec.frame);
    if (clipped.length === 0) {
      outsideFrame.push(polity.name);
      continue;
    }
    keys.add(polity.name);
    raw.push({ key: polity.name, name: spanish, sourceName: polity.name, polygons: clipped });
  }
  if (raw.length < 2) return { ok: false, error: 'too-few-polities' };
  let droppedPieces = 0;
  const dropped: { key: string; name: string; pieces: DroppedPiece[] }[] = [];
  const zones = raw.map((zone) => {
    const result = dropFarPieces(zone.polygons);
    if (result.pieces.length > 0) {
      droppedPieces += result.pieces.length;
      dropped.push({ key: zone.key, name: zone.name, pieces: result.pieces });
    }
    return { ...zone, polygons: result.polygons };
  });
  return { ok: true, value: { zones, outsideFrame, sourceFactions, droppedPieces, dropped } };
}

function historicalThumb(
  zones: readonly WZone[],
  colorByKey: ReadonlyMap<string, string>,
  storedParams: Params,
  storedInsets: readonly InsetEntry[],
  storedExcluded: readonly string[],
  context: LibraryContext | undefined,
): { ok: true; bytes: Uint8Array } | { ok: false; error: string } {
  const features = featuresOf(zones);
  const { crop: _storedCrop, ...baseParams } = storedParams;
  const margin = Math.max(baseParams.margin, THUMB_CONVERSION_MARGIN);
  const params: Params = { ...baseParams, margin, minPieceSize: 1 };
  const insets: InsetEntry[] = margin > baseParams.margin ? [] : [...storedInsets];
  const prepared = prepareLibraryConversion(features.features, zones, new Set(storedExcluded), params, insets, context);
  if (!prepared.ok) return { ok: false, error: `thumb:${prepared.error}` };
  const curation = {
    ...prepared.value.curation,
    primary: 'historical.geojson',
    factions: prepared.value.curation.factions.map((faction) => {
      const color = colorByKey.get(faction.key);
      return color === undefined ? faction : { ...faction, color };
    }),
  };
  const outcome: Converted | ImportFailure = convertMap({
    curation,
    primary: { file: 'historical.geojson', bytes: new TextEncoder().encode(JSON.stringify(features.geojson)) },
    context: prepared.value.contextInput,
  });
  if (!outcome.ok) return { ok: false, error: `thumb:${outcome.stage}:${errorKinds(outcome.errors)}` };
  if (outcome.details.bridges.length > 0) return { ok: false, error: `thumb:bridges:${outcome.details.bridges.length}` };
  const thumb = renderRegionThumb({
    width: outcome.width,
    pixels: outcome.pixels,
    territories: outcome.map.territories,
    factions: outcome.presentation.factions,
  });
  return { ok: true, bytes: encodePalettePng(thumb.width, thumb.height, thumb.indices, thumb.palette) };
}

/**
 * Builds one historical library map from the reviewed table and the parsed Cliopatria data. Clips the active
 * leaf polities to the map frame, drops far pieces, converts with the real importer (grey context, automatic sea,
 * insets, crop, colours) and renders the PNG thumbnail.
 */
export function buildHistoricalMap(
  data: CliopatriaData,
  spec: HistoricalMapSpec,
  options: HistoricalBuildOptions = {},
): HistoricalOutcome {
  const prepared = prepareHistoricalZones(data, spec);
  const baseParams: Params = {
    ...LIBRARY_DEFAULTS,
    ...(options.side === undefined ? {} : { side: options.side }),
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.minPieceSize === undefined ? {} : { minPieceSize: options.minPieceSize }),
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
    params: baseParams,
    attempts: 0,
    ...extra,
  });
  if (!prepared.ok) return { ok: false, report: reportBase({ error: prepared.error }), errors: [] };
  const { zones: rawZones, outsideFrame, sourceFactions, droppedPieces } = prepared.value;
  // Span of the clipped land, as a country map does for its grid step.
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
  const step = niceStep(span / 4096);
  const zones: WZone[] = rawZones.map((zone) => quantizeWZone(zone, step));
  const built = featuresOf(zones);
  const sourceBytes = new TextEncoder().encode(JSON.stringify(built.geojson));
  const baseExcluded = new Set(zones.filter((zone) => zone.polygons.length === 0).map((zone) => zone.key));
  const readability = new Set<string>();
  const result = solveMode(zones, built.features, sourceBytes, baseExcluded, baseParams, options.context, readability);
  if (!result.ok) {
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
  const emptyTouch = { landPairs: [], coastal: new Set<string>() };
  const colors = assignLibraryColors(zoneFactions(playableZones), result.touching ?? emptyTouch).colors;
  const colorByKey = new Map(playableZones.map((zone, index) => [zone.key, colors[index]!]));
  const storedZones = zones.map((zone) => ({
    k: zone.key,
    n: zone.name,
    ...(colorByKey.has(zone.key) ? { col: colorByKey.get(zone.key)! } : {}),
  }));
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
  let thumbError: string | undefined;
  if (options.thumbnail !== false) {
    const rendered = historicalThumb(zones, colorByKey, result.params, result.insets, exclude, options.context);
    if (!rendered.ok) thumbError = rendered.error;
    else thumb = rendered.bytes;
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
    ok: thumbError === undefined,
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
    ...(thumbError === undefined ? {} : { error: thumbError }),
  };
  if (thumbError !== undefined) return { ok: false, report, errors: [] };
  return { ok: true, file: stored, bytes, ...(thumb === undefined ? {} : { thumb }), report };
}
