// Spec 052 map library: turns one country's Natural Earth admin-1 zones into the compact library file,
// planning insets and really converting the result with the importer until it succeeds or a zone is excluded.
// Pure and deterministic: no file system, no clock, no randomness.

import { isValidName, uniqueEnglishNames } from '@mbrg/shared';
import { differing } from './english';
import type { Curation, Filter, InsetEntry, Params, SeaEntry, UnitEntry } from '../importer/curation';
import { checkCuration } from '../importer/check-curation';
import { convertMap, type Converted, type ImportError, type ImportFailure } from '../importer/import';
import { numberMap } from '../importer/numbering';
import { polygonsOf } from '../importer/pixels';
import type { ImportFeature } from '../importer/types';
import type { Unit } from '../importer/units';
import { INSET_MARGIN_SHARE, beyondHorizon, buildViews, visiblePolygons, type View } from '../importer/views';
import { rasterize, WATER } from '../core/rasterize';
import type { SourcePolygon } from '../core/types';
import type { SourceInput } from '../importer/read-source';
import { encodeRing, gridToClosedLonLat, gridToLonLat, niceStep, quantizeRing, type GridPoint, type LonLat } from './encoding';
import { LIBRARY_CONTEXT_FILE, rotateLibraryContext } from './context';
import { assignLibraryColors, convertedTouching, type ColorFaction, type ConvertedTouching } from './colors';
import { LIBRARY_CROP_MARGIN_SHARE, contentBoxOfOutcome, convertLibraryWithCrop } from './crop';
import { planAutoSea, type ContextPolygons } from './sea';
import { bboxOf, cleanName, clusterZones, dropFarPieces, type DroppedPiece, type RawPolygon, type RawZone } from './zones';
import { GROW_SAFETY, gridRingValid, growZonesPacked, growthView, provisionalGridRing, viewsOfCuration, type GrowEntry } from './grow';

/** The fixed import parameters of a library map before per-country adjustments. */
export const LIBRARY_DEFAULTS: Params = { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', exclaveReach: 1024, tiling: false };

/** Zones whose boxes are at most this many degrees apart form one cluster at the base threshold. */
const CLUSTER_DEGREES = 2;
/** Two clusters of at least two zones each merge when at most this many degrees apart (Malaysia). */
const MERGE_DEGREES = 5.5;
const MERGE_MIN_ZONES = 2;
/** Margin escalation ceiling when an inset does not fit (the importer allows up to 0.5); steps are 0.01. */
const MARGIN_MAX = 0.5;
/** Spec 052 map library: an inset is shrunk only as much as needed to fit (largest scale first), never below this. */
const INSET_SCALE_MIN = 0.1;
/** Insets keep at least this draw scale before the frame canvas is enlarged instead. */
const INSET_PREFERRED_MIN_SCALE = 0.4;
const INSET_SCALE_STEP = 0.01;
/** Largest inset direction miss (30-degree sectors) allowed before the canvas is widened to find a better spot. */
export const MAX_DIRECTION_MISS = 1;
/** A substantial cluster just outside the main frame by at most this share of the side widens the main frame instead of an inset. */
const FRAME_WIDEN_SHARE = 0.12;
/** Minimum share of the main land's projected area for a just-outside cluster to widen the frame (small islands stay insets). */
const FRAME_WIDEN_MIN_SHARE = 0.02;
const MAX_NAME_CODE_POINTS = 80;

/** One zone entry of the stored country file. */
export interface StoredZone {
  k: string;
  n: string;
  r?: string;
  /** Compact #rrggbb colour for zones mode (absent in older files). */
  col?: string;
  /** English zone and region names, only where they differ from `n` and `r`. */
  ne?: string;
  re?: string;
}

/** The stored country file: zones, compact geometry and the fixed part of the curation. */
export interface StoredCountry {
  v: 1;
  id: string;
  name: string;
  nameEn?: string;
  zones: StoredZone[];
  grid: number;
  geometry: [number, string[][]][];
  params: Params;
  insets: InsetEntry[];
  seas?: SeaEntry[];
  exclude: string[];
  /** Longitude rotation applied to the stored geometry and to the shared context before conversion, degrees. */
  rotation?: number;
  /** One #rrggbb colour per region in `regions` order (absent in older files). */
  regionColors?: string[];
}

export interface ExcludedZone {
  key: string;
  name: string;
}

export interface ZoneDroppedPieces {
  key: string;
  name: string;
  pieces: DroppedPiece[];
}

export interface CountryReport {
  id: string;
  name: string;
  ok: boolean;
  /** Zones in the map (all stored named zones). */
  zones: number;
  /** Zones that convert (stored zones minus excluded). */
  playable: number;
  regions: number;
  insets: number;
  excluded: ExcludedZone[];
  droppedPieces: ZoneDroppedPieces[];
  bytes: number;
  params: Params;
  attempts: number;
  /** Automatic sea seeds stored in the file (absent/0 when the map has no sea). */
  seas?: number;
  /** Why this coastal country fell back to the old map without sea and grey neighbours. */
  fallback?: string;
  error?: string;
}

export type CountryOutcome =
  | { ok: true; file: StoredCountry; bytes: Uint8Array; report: CountryReport }
  | { ok: false; report: CountryReport; errors: ImportError[] };

export interface BuildCountryInput {
  id: string;
  name: string;
  nameEn?: string;
  zones: readonly RawZone[];
}

export interface BuildCountryOptions {
  /** Image side; 2048 in the real library, smaller only in tests. */
  side?: number;
  margin?: number;
  minPieceSize?: number;
  /** Reviewable raw region name -> Spanish name table of this country; a used region missing here fails the country. */
  regions?: Readonly<Record<string, string>>;
  /** Raw region name -> English name table of this country; with it, a used region missing here fails the country. */
  regionsEn?: Readonly<Record<string, string>>;
  /** Shared world-land context; when present, coastal countries get automatic sea seeds, ocean tiling and grey neighbours. */
  context?: LibraryContext;
}

export interface QPolygon {
  gridOuter: GridPoint[];
  gridHoles: GridPoint[][];
  outer: LonLat[];
  holes: LonLat[][];
}

export interface WZone {
  key: string;
  name: string;
  /** The English name candidate of the zone; made unique and dropped when equal to `name` on storing. */
  nameEn?: string;
  region?: string;
  /** Natural Earth raw `region` value (used to group unreadable provinces into player-facing regions). */
  sourceRegion?: string;
  polygons: QPolygon[];
  /** Original (pre-far-piece-drop) polygons, used only to keep zone clusters connected across dropped loose islets. */
  clusterPolygons: RawPolygon[];
}

/** Readable Spanish label for a Natural Earth `type_en` value. */
const TYPE_EN_ES: Readonly<Record<string, string>> = {
  'Autonomous Province': 'provincia aut\u00f3noma',
  'Captial District': 'distrito capital',
  City: 'ciudad',
  County: 'condado',
  Department: 'departamento',
  District: 'distrito',
  Emirate: 'emirato',
  'Federal City': 'ciudad federal',
  'Federal District': 'distrito federal',
  Governorate: 'gobernaci\u00f3n',
  'Highly Urbanized City': 'ciudad',
  'Independent Component City': 'ciudad',
  'Metropolitan Borough': 'municipio metropolitano',
  Municipality: 'municipio',
  'Municipality|Prefecture': 'municipio o prefectura',
  Province: 'provincia',
  'Provincial City': 'ciudad provincial',
  Region: 'regi\u00f3n',
  Republic: 'rep\u00fablica',
  'Republican City': 'ciudad republicana',
  Territory: 'territorio',
  'Unitary Authority': 'autoridad unitaria',
  'Urban county': 'condado urbano',
};

function spanishType(typeEn: string | undefined): string {
  if (typeEn === undefined) return '';
  const trimmed = typeEn.trim();
  if (trimmed === '') return '';
  if (Object.hasOwn(TYPE_EN_ES, trimmed)) return TYPE_EN_ES[trimmed]!;
  if (trimmed.includes('|')) {
    const parts = trimmed
      .split('|')
      .map((part) => TYPE_EN_ES[part.trim()] ?? cleanName(part, ''))
      .filter((part) => part !== '');
    if (parts.length > 0) return parts.join(' o ');
  }
  return cleanName(trimmed, '');
}

/** Readable label of a Natural Earth `type_en` value in English ("Municipality|Prefecture" -> "municipality or prefecture"). */
function englishType(typeEn: string | undefined): string {
  return (typeEn ?? '')
    .split('|')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '')
    .join(' or ');
}

/** The English counterpart of `readableSourceName`: "City of Buenos Aires" repeats a base name -> "Buenos Aires (city)". */
function readableSourceNameEn(base: string, source: string): string {
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`^(?:ciudad de|city of) ${escaped}$`, 'iu').test(source) || new RegExp(`^${escaped} city$`, 'iu').test(source)) {
    return nameWithSuffix(base, ' (city)');
  }
  if (new RegExp(`^${escaped} province$`, 'iu').test(source)) return nameWithSuffix(base, ' (province)');
  return source;
}

function nameWithSuffix(base: string, suffix: string): string {
  const room = Math.max(1, MAX_NAME_CODE_POINTS - [...suffix].length);
  return [...base].slice(0, room).join('').trimEnd() + suffix;
}

/** Turns source names such as "Ciudad de Buenos Aires" into "Buenos Aires (ciudad)" when they repeat a base name. */
function readableSourceName(base: string, source: string): string {
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`^(?:ciudad de|city of) ${escaped}$`, 'iu').test(source) || new RegExp(`^${escaped} city$`, 'iu').test(source)) {
    return nameWithSuffix(base, ' (ciudad)');
  }
  if (new RegExp(`^${escaped} province$`, 'iu').test(source)) return nameWithSuffix(base, ' (provincia)');
  return source;
}

/**
 * Makes the stored zone names of a country unique. Repeated Spanish names first take the source `name` when it
 * distinguishes them; otherwise they take the translated source `type_en` (city/province pairs, repeated types).
 * Returns the duplicate that remains, if any, so the tool can fail instead of storing repeated names.
 */
export function resolveZoneNames(zones: readonly RawZone[]): { ok: true; names: string[] } | { ok: false; duplicate: string } {
  const names = tellApart(zones, zones.map((zone) => zone.name), spanishType, readableSourceName);
  const seenNames = new Set<string>();
  for (const name of names) {
    if (!isValidName(name) || seenNames.has(name)) return { ok: false, duplicate: name };
    seenNames.add(name);
  }
  return { ok: true, names };
}

/**
 * The English name of every zone (the Spanish one where the source has none), repeated ones told apart by the same rule
 * as the Spanish ones. A repetition the rule cannot solve is left for the caller's final numbering.
 */
export function resolveZoneNamesEn(zones: readonly RawZone[]): string[] {
  return tellApart(zones, zones.map((zone) => zone.nameEn ?? zone.name), englishType, readableSourceNameEn);
}

/** Repeated names take their type label, else the source name, else numbered type labels. */
function tellApart(
  zones: readonly RawZone[],
  bases: readonly string[],
  typeLabel: (typeEn: string | undefined) => string,
  readable: (base: string, source: string) => string,
): string[] {
  const names = [...bases];
  const groups = new Map<string, number[]>();
  bases.forEach((name, index) => {
    const list = groups.get(name);
    if (list === undefined) groups.set(name, [index]);
    else list.push(index);
  });
  for (const [base, indices] of groups) {
    if (indices.length < 2) continue;
    const labels = indices.map((index) => typeLabel(zones[index]!.typeEn));
    const sources = indices.map((index) => cleanName(zones[index]!.sourceName ?? '', ''));
    const labelsUnique = labels.every((label) => label !== '') && new Set(labels).size === labels.length;
    const sourcesUnique = sources.every((source) => source !== '') && new Set(sources).size === sources.length;
    if (labelsUnique) {
      indices.forEach((index, k) => {
        names[index] = nameWithSuffix(base, ` (${labels[k]!})`);
      });
      continue;
    }
    if (sourcesUnique) {
      indices.forEach((index, k) => {
        names[index] = readable(base, sources[k]!);
      });
      continue;
    }
    const totals = new Map<string, number>();
    for (const label of labels) totals.set(label, (totals.get(label) ?? 0) + 1);
    const seen = new Map<string, number>();
    indices.forEach((index, k) => {
      const label = labels[k]!;
      if (label === '') {
        names[index] = base;
        return;
      }
      const n = (seen.get(label) ?? 0) + 1;
      seen.set(label, n);
      const total = totals.get(label) ?? 1;
      names[index] = nameWithSuffix(base, total > 1 && n > 1 ? ` (${label} ${n})` : ` (${label})`);
    });
  }
  return names;
}

/** Makes faction names unique while keeping within the 80-code-point name limit. */
export function uniqueFactionNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    let n = 2;
    for (;;) {
      const suffix = ` (${n})`;
      const candidate = nameWithSuffix(name, suffix);
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
      n++;
    }
  });
}

function closed(points: readonly GridPoint[], step: number): LonLat[] {
  return gridToClosedLonLat(points, step) as LonLat[];
}

function toSourcePolygons(polygons: readonly QPolygon[]): SourcePolygon[] {
  return polygons.map((p) => ({
    outer: { coords: p.outer.map(([lon, lat]) => [lon, lat] as [number, number]) },
    holes: p.holes.map((hole) => ({ coords: hole.map(([lon, lat]) => [lon, lat] as [number, number]) })),
  }));
}

function geometryOf(polygons: readonly QPolygon[]): Record<string, unknown> {
  if (polygons.length === 1) {
    const p = polygons[0]!;
    return { type: 'Polygon', coordinates: [p.outer, ...p.holes] };
  }
  return { type: 'MultiPolygon', coordinates: polygons.map((p) => [p.outer, ...p.holes]) };
}

export function featuresOf(zones: readonly WZone[]): { features: ImportFeature[]; geojson: Record<string, unknown> } {
  const features: ImportFeature[] = [];
  const gjFeatures: Record<string, unknown>[] = [];
  zones.forEach((zone, index) => {
    const props: Record<string, unknown> = { key: zone.key, name: zone.name };
    if (zone.region !== undefined) props.region = zone.region;
    const polygons = toSourcePolygons(zone.polygons);
    features.push({ index, props, polygons });
    gjFeatures.push({
      type: 'Feature',
      properties: { key: zone.key, name: zone.name, ...(zone.region === undefined ? {} : { region: zone.region }) },
      geometry: geometryOf(zone.polygons),
    });
  });
  return { features, geojson: { type: 'FeatureCollection', features: gjFeatures } };
}

export function excludedList(zones: readonly WZone[], excluded: ReadonlySet<string>): string[] {
  return zones.filter((z) => excluded.has(z.key)).map((z) => z.key);
}

export function makeCuration(
  zones: readonly WZone[],
  excluded: ReadonlySet<string>,
  params: Params,
  insets: InsetEntry[],
  context: readonly string[] = [],
  seas: readonly SeaEntry[] = [],
): Curation {
  const playable = zones.filter((z) => !excluded.has(z.key));
  const names = uniqueFactionNames(playable.map((z) => z.name));
  const factions = playable.map((zone, i) => ({ key: zone.key, name: names[i]! }));
  const units = new Map<string, UnitEntry>();
  const curation: Curation = {
    primary: 'country.geojson',
    context: [...context],
    columns: { key: 'key', name: ['name'] },
    select: [],
    exclude: excludedList(zones, excluded),
    params,
    units,
    territoryNames: new Map(),
    factions,
    factionBy: { property: 'key' },
    seas: [...seas],
    insets,
  };
  return curation;
}

export interface LibraryContext {
  bytes: Uint8Array;
  polygons: ContextPolygons;
}

export interface PreparedConversion {
  params: Params;
  curation: Curation;
  contextInput: SourceInput[];
  seas: SeaEntry[];
}

export type PreparedConversionOutcome = { ok: true; value: PreparedConversion } | { ok: false; error: string };

/**
 * Builds the curation of one conversion attempt and, when a shared context is available and the map has water,
 * adds automatic sea seeds, ocean tiling and the context source. A map with no water (a landlocked country with
 * context filling the frame) keeps the old no-sea curation bytes.
 */
export function prepareLibraryConversion(
  features: readonly ImportFeature[],
  zones: readonly WZone[],
  excluded: ReadonlySet<string>,
  params: Params,
  insets: InsetEntry[],
  context: LibraryContext | undefined,
  seaFeatures: readonly ImportFeature[] = features,
  countrySea?: { planMinPieceSize: number },
): PreparedConversionOutcome {
  const initial = makeCuration(zones, excluded, params, insets);
  if (context === undefined) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  // The sea plan always comes from the base (ungrown) geometry: growing a tiny zone must not change
  // the country's sea count, tiling or frame. Sea seeds are converted back with the real geometry.
  const checked = checkCuration(seaFeatures, initial);
  if (!checked.ok) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  const conversionMinPieceSize = params.minPieceSize;
  const auto = planAutoSea({
    selected: checked.value.selection.selected,
    other: checked.value.selection.other,
    context: context.polygons,
    // Country sea plans keep the legacy map's planning threshold (its smallest readable land
    // piece, or the standard minimum when nothing was smaller) so the sea plan is unchanged;
    // seeds in water bodies below the conversion minimum move to open water instead.
    params: countrySea === undefined ? params : { ...params, minPieceSize: countrySea.planMinPieceSize },
    ...(countrySea !== undefined && countrySea.planMinPieceSize < conversionMinPieceSize
      ? { minSeedPieceSize: conversionMinPieceSize }
      : {}),
    insets,
  });
  if (!auto.ok) return { ok: false, error: `auto-sea:${auto.error}` };
  if (auto.seeds.length === 0) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  const existingTiling = params.tiling === false || params.tiling === undefined ? { zones: new Map<string, number>() } : params.tiling;
  const seaParams: Params = {
    ...params,
    // One and a half ocean seeds per land territory keeps sea tiles large enough that facing coasts share a
    // zone (Madagascar-Mozambique, Cuba-Haiti, Malta-Italy, Japan-Korea) while Iceland never reaches Germany.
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

function validRegions(playable: readonly WZone[]): { ok: boolean; names: string[] } {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const zone of playable) {
    if (zone.region === undefined || zone.region === '') return { ok: false, names: [] };
    if (!seen.has(zone.region)) {
      seen.add(zone.region);
      names.push(zone.region);
    }
  }
  const ok = names.length >= 2 && names.length <= playable.length - 1;
  return { ok, names: ok ? names : [] };
}

type Edge = 'right' | 'bottom' | 'left' | 'top';

/** Selects insets for zones far from the country's main cluster and places them without hiding main land. */
interface InsetPlacement {
  keys: string[];
  w: number;
  h: number;
  at: [number, number];
  delta: number;
  scale: number;
  /** Side of the main land the inset sits on, matching its real geographic direction. */
  edge: Edge;
}

interface PlanOutcome {
  insets: InsetEntry[];
  excluded: Set<string>;
  /** Sum of compass misses of the placed insets (0 when every inset sits in its real direction). */
  miss: number;
  /** Largest compass miss from an inset's real direction, in 30-degree sectors. */
  worst: number;
  /** True when every non-main cluster was placed as one inset and nothing was excluded or dropped. */
  complete?: boolean;
  error?: string;
}

function selectFilter(keys: readonly string[]): Filter[] {
  return [{ property: 'key', in: [...keys] }];
}

/** Sorted grouping of placed insets (which zones share each rectangle), used to keep margin escalation from splitting a group. */
export function insetGrouping(insets: readonly InsetEntry[]): string {
  return insets
    .map((inset) =>
      inset.select
        .flatMap((filter) => ('in' in filter ? filter.in.map(String) : []))
        .sort()
        .join(','),
    )
    .sort()
    .join(';');
}

/**
 * Widens the frame to `margin` (towards MARGIN_MAX) while keeping the main map's pixel scale: the raster side grows
 * with the frame, so the main body and its smallest territories stay readable and the extra room is open canvas on
 * every edge. The returned margin is the exact one for the integer side that keeps that pixel scale.
 */
export function widenedParams(base: Params, margin: number): Params {
  if (margin <= base.margin + 1e-12) return base;
  const ratio = (1 + 2 * margin) / (1 + 2 * base.margin);
  // margin <= 0.5 and side <= 4096: both limits are kept while keeping the main pixel scale.
  const maxSideForHalf = Math.min(4096, Math.floor((base.side * 2) / (1 + 2 * base.margin)));
  let side = Math.min(maxSideForHalf, Math.max(base.side + 2, Math.round(base.side * ratio)));
  // Same side parity as the base frame: the widened geometry sits on the same pixel grid phase, so rasterized
  // pieces and readability counts stay identical to the base-margin map.
  if ((side - base.side) % 2 !== 0) {
    if (side + 1 <= maxSideForHalf) side += 1;
    else if (side - 1 >= base.side + 2) side -= 1;
  }
  if (side <= base.side) return base;
  const exact = ((1 + 2 * base.margin) * (side / base.side) - 1) / 2;
  if (!(exact > base.margin) || exact > 0.5 + 1e-12) return base;
  return { ...base, margin: Math.min(0.5, exact), side };
}

export interface PlanInsetsOptions {
  context?: LibraryContext;
  /** Regions pick the largest land mass as main body even when another cluster has more small provinces. */
  clusterOrder?: 'count' | 'area';
  mergeMinZones?: number;
  /** Largest-piece pixels an inset zone needs at its scale before it is shrunk further (defaults to minPieceSize). */
  minInsetPiecePixels?: number;
  /** When false, skip the final interior compaction while choosing the margin/side. */
  compact?: boolean;
}

export function planInsets(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  baseExcluded: ReadonlySet<string>,
  params: Params,
  planOptions: PlanInsetsOptions = {},
): PlanOutcome {
  const context = planOptions.context;
  const minInsetPiecePixels = Math.max(1, planOptions.minInsetPiecePixels ?? params.minPieceSize * 1.02);
  const excluded = new Set(baseExcluded);
  const candidates = zones.filter((z) => !excluded.has(z.key) && z.polygons.length > 0);
  if (candidates.length === 0) return { insets: [], excluded, miss: 0, worst: 0, error: 'no-zones' };

  const geo = candidates.map((z) => ({ key: z.key, polygons: z.clusterPolygons }));
  const clusters = clusterZones(geo, CLUSTER_DEGREES, {
    threshold: MERGE_DEGREES,
    minSize: planOptions.mergeMinZones ?? MERGE_MIN_ZONES,
    order: planOptions.clusterOrder ?? 'count',
    // Region plans pick the largest land mass; single-country plans keep the historical bounding-box area so
    // scattered archipelago countries (TF) keep their old main frame.
    areaMode: planOptions.clusterOrder === 'area' ? 'land' : 'bbox',
  });
  if (clusters.length <= 1) return { insets: [], excluded, miss: 0, worst: 0, complete: true };

  const curation = makeCuration(zones, excluded, params, []);
  const checked = checkCuration(features, curation);
  if (!checked.ok) return { insets: [], excluded, miss: 0, worst: 0, error: 'curation-failed' };
  const unitsByKey = new Map<string, Unit>();
  for (const unit of checked.value.selection.selected) unitsByKey.set(unit.key, unit);

  // An outlier cluster whose real position already falls inside the main frame is part of the main body:
  // an inset for it would duplicate the country with its grey context at the real place. Merge such clusters
  // into main (widening the frame if needed) and keep insets only for land really outside the frame.
  const side = params.side;
  const mainIndices = new Set(clusters[0]!.indices);
  let mainUnits: Unit[] = [];
  let baseMainView: View | undefined;
  for (;;) {
    // Build the ordered main units from all cluster indices currently included.
    mainUnits = [];
    for (let i = 0; i < candidates.length; i++) {
      if (!mainIndices.has(i)) continue;
      const unit = unitsByKey.get(candidates[i]!.key);
      if (unit !== undefined) mainUnits.push(unit);
    }
    if (mainUnits.length === 0) return { insets: [], excluded, miss: 0, worst: 0, error: 'no-main-cluster' };
    const baseViews = buildViews({ selected: mainUnits, params, insets: [] });
    if (!baseViews.ok) return { insets: [], excluded, miss: 0, worst: 0, error: 'main-view-failed' };
    baseMainView = baseViews.value.main;
    const beyond = beyondHorizon(baseMainView.lon0, baseMainView.lat0);
    const view = baseMainView;
    const segmentInRect = (x1: number, y1: number, x2: number, y2: number): boolean => {
      // Liang-Barsky: does any positive-length part of the segment lie strictly inside [0, side]^2?
      let t0 = 0;
      let t1 = 1;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const clip = (p: number, q: number): boolean => {
        if (p === 0) return q > 0;
        const r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
        return true;
      };
      return clip(-dx, x1) && clip(dx, side - x1) && clip(-dy, y1) && clip(dy, side - y1) && t0 < t1;
    };
    const pointInRing = (x: number, y: number, pts: readonly (readonly [number, number])[]): boolean => {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i]![0];
        const yi = pts[i]![1];
        const xj = pts[j]![0];
        const yj = pts[j]![1];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    const ringTouchesFrame = (pts: readonly (readonly [number, number])[]): boolean => {
      for (let k = 0; k < pts.length; k++) {
        const [x1, y1] = pts[k]!;
        if (x1 > 0 && x1 < side && y1 > 0 && y1 < side) return true;
        const [x2, y2] = pts[(k + 1) % pts.length]!;
        if (segmentInRect(x1, y1, x2, y2)) return true;
      }
      // A ring that surrounds the whole frame: any frame corner inside the ring.
      for (const [cx, cy] of [[0, 0], [side, 0], [side, side], [0, side]] as const) {
        if (pointInRing(cx, cy, pts)) return true;
      }
      return false;
    };
    const bounds = (
      units: readonly Unit[],
      checkHorizon: boolean,
    ): { minU: number; maxU: number; minV: number; maxV: number; any: boolean; outside: boolean; area: number; touchesFrame: boolean } => {
      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      let any = false;
      let outside = false;
      let area = 0;
      let touchesFrame = false;
      const ringArea = (coords: readonly (readonly [number, number])[], testFrame: boolean): number => {
        const pts: [number, number][] = [];
        for (const [lon, lat] of coords) {
          if (checkHorizon && beyond(lon, lat)) {
            outside = true;
            return 0;
          }
          const [u, v] = view.toUV(lon, lat);
          if (!Number.isFinite(u) || !Number.isFinite(v)) return 0;
          pts.push([u, v]);
          any = true;
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
        if (testFrame && !touchesFrame && ringTouchesFrame(pts)) touchesFrame = true;
        let sum = 0;
        for (let k = 0; k < pts.length; k++) {
          const [x1, y1] = pts[k]!;
          const [x2, y2] = pts[(k + 1) % pts.length]!;
          sum += x1 * y2 - x2 * y1;
        }
        return Math.abs(sum) / 2;
      };
      for (const unit of units) {
        for (const polygon of unit.polygons) {
          const outer = ringArea(polygon.outer.coords, true);
          let holes = 0;
          for (const hole of polygon.holes) holes += ringArea(hole.coords, false);
          area += Math.max(0, outer - holes);
        }
      }
      return { minU, maxU, minV, maxV, any, outside, area, touchesFrame };
    };
    const mainArea = bounds(mainUnits, false).area;
    let added = false;
    for (const cluster of clusters) {
      if (cluster.indices.every((i) => mainIndices.has(i))) continue;
      const clusterUnits: Unit[] = [];
      for (const index of cluster.indices) {
        const unit = unitsByKey.get(geo[index]!.key);
        if (unit !== undefined) clusterUnits.push(unit);
      }
      const box = bounds(clusterUnits, true);
      // Land beyond the Lambert horizon or well outside the square frame is genuinely inset land. A cluster whose
      // real position intersects the frame merges into main; a substantial cluster just beyond one edge (New
      // Zealand next to Australia) widens the frame too, while small remote islands stay as insets. This keeps a
      // selected country from being drawn both as an inset and as grey context at its real place. Tiny clusters
      // (below readability) do not merge into main, so unreadable micro-islands cannot stretch the main frame.
      const frameSlack = side * FRAME_WIDEN_SHARE;
      const overlaps = box.touchesFrame;
      const closeOutside =
        box.maxU > -frameSlack && box.minU < side + frameSlack && box.maxV > -frameSlack && box.minV < side + frameSlack;
      const substantial = box.area >= mainArea * FRAME_WIDEN_MIN_SHARE;
      if (!box.outside && box.any && box.area >= params.minPieceSize && (overlaps || (closeOutside && substantial))) {
        for (const index of cluster.indices) mainIndices.add(index);
        added = true;
      }
    }
    if (!added) break;
  }
  const mainView = baseMainView!;
  const mainLayer = { value: 1, polygons: mainUnits.flatMap((u) => polygonsOf(mainView, u.polygons)) };
  const contextLayer = {
    value: 2,
    polygons:
      context === undefined
        ? []
        : context.polygons.flatMap((polygons) => polygonsOf(mainView, visiblePolygons(mainView, polygons))),
  };
  const mainPixels = rasterize(side, [mainLayer, contextLayer]);
  const stride = side + 1;
  const prefix = new Uint32Array(stride * stride);
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  let mainMinX = side;
  let mainMinY = side;
  let mainMaxX = -1;
  let mainMaxY = -1;
  for (let y = 0; y < side; y++) {
    const row = y * side;
    const outRow = (y + 1) * stride;
    const prevRow = y * stride;
    let rowSum = 0;
    for (let x = 0; x < side; x++) {
      const value = mainPixels[row + x];
      if (value === 1) {
        sumX += x + 0.5;
        sumY += y + 0.5;
        count++;
        if (x < mainMinX) mainMinX = x;
        if (x > mainMaxX) mainMaxX = x;
        if (y < mainMinY) mainMinY = y;
        if (y > mainMaxY) mainMaxY = y;
      }
      // Insets are placed only over open water (no main land and no grey context land), so they never cover
      // neighbouring countries and their own sea touches the main sea at the rectangle edge (no bridges).
      if (value === 1 || value === 2) rowSum++;
      prefix[outRow + x + 1] = prefix[prevRow + x + 1]! + rowSum;
    }
  }
  const cx = count === 0 ? side / 2 : sumX / count;
  const cy = count === 0 ? side / 2 : sumY / count;
  const landIn = (x: number, y: number, w: number, h: number): number =>
    prefix[(y + h) * stride + x + w]! - prefix[y * stride + x + w]! - prefix[(y + h) * stride + x]! + prefix[y * stride + x]!;
  // Main water bodies that will get a sea seed (planAutoSea seeds those that touch selected land and the frame
  // border). An inset placed in a water pocket cut off by grey context alone would have no main sea around it and
  // would end up disconnected.
  const goodWater = new Uint8Array(side * side);
  {
    const seen = new Uint8Array(side * side);
    const queue = new Int32Array(side * side);
    for (let start = 0; start < side * side; start++) {
      if (mainPixels[start] !== WATER || seen[start] === 1) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      seen[start] = 1;
      let touchesSelected = false;
      while (head < tail) {
        const p = queue[head++]!;
        const x = p % side;
        const y = (p - x) / side;
        const visit = (q: number): void => {
          const value = mainPixels[q]!;
          if (value === 1) touchesSelected = true;
          else if (value === WATER && seen[q] === 0) {
            seen[q] = 1;
            queue[tail++] = q;
          }
        };
        if (y > 0) visit(p - side);
        if (y < side - 1) visit(p + side);
        if (x > 0) visit(p - 1);
        if (x < side - 1) visit(p + 1);
      }
      if (touchesSelected) for (let k = 0; k < tail; k++) goodWater[queue[k]!] = 1;
    }
  }

  const sizeCache = new Map<string, { w: number; h: number } | null>();
  const planeCache = new Map<string, { width: number; height: number; minReadableScale: number } | null>();
  const mainPixel = mainView.frame.side / side;
  /** Largest 4-connected land piece of one unit at scale 1, in pixels of the inset raster. */
  const largestPieceAtScale1 = (view: View, unit: Unit): number => {
    const w = view.side;
    if (w <= 0) return 0;
    const raster = rasterize(w, [{ value: 1, polygons: polygonsOf(view, unit.polygons) }]);
    const seen = new Uint8Array(w * w);
    let best = 0;
    for (let start = 0; start < w * w; start++) {
      if (raster[start] !== 1 || seen[start] === 1) continue;
      const stack = [start];
      seen[start] = 1;
      let size = 0;
      while (stack.length > 0) {
        const p = stack.pop()!;
        size++;
        const x = p % w;
        if (p >= w && raster[p - w] === 1 && seen[p - w] === 0) { seen[p - w] = 1; stack.push(p - w); }
        if (p + w < w * w && raster[p + w] === 1 && seen[p + w] === 0) { seen[p + w] = 1; stack.push(p + w); }
        if (x > 0 && raster[p - 1] === 1 && seen[p - 1] === 0) { seen[p - 1] = 1; stack.push(p - 1); }
        if (x < w - 1 && raster[p + 1] === 1 && seen[p + 1] === 0) { seen[p + 1] = 1; stack.push(p + 1); }
      }
      if (size > best) best = size;
    }
    return best;
  };
  /** Cached inset plane size (with its capped margin) at scale 1: the projection is built once per group. */
  const planeSizeOf = (keys: readonly string[]): { width: number; height: number; minReadableScale: number } | null => {
    const cacheKey = keys.join('|');
    const cached = planeCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const groupUnits = keys.map((k) => unitsByKey.get(k)).filter((u): u is Unit => u !== undefined);
    if (groupUnits.length !== keys.length) {
      planeCache.set(cacheKey, null);
      return null;
    }
    const built = buildViews({
      selected: [...mainUnits, ...groupUnits],
      params,
      insets: [{ select: selectFilter(keys), at: [0, 0] }],
    });
    let result: { width: number; height: number; minReadableScale: number } | null = null;
    if (built.ok && built.value.insets.length === 1) {
      const inset = built.value.insets[0]!;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const unit of groupUnits) {
        for (const polygon of unit.polygons) {
          for (const ring of [polygon.outer, ...polygon.holes]) {
            for (const [lon, lat] of ring.coords) {
              const [x, y] = inset.plane(lon, lat);
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
      }
      if (minX <= maxX) {
        // Keep every zone of the inset at least as readable as the map's minimum piece size even when the frame
        // has to shrink the inset on its outer edge; a group that can only fit by making an island too small is
        // split into smaller groups instead.
        let minReadableScale = 0;
        for (const unit of groupUnits) {
          const largest = largestPieceAtScale1(inset, unit);
          const scale = largest <= 0 ? Infinity : Math.sqrt(minInsetPiecePixels / largest);
          if (scale > minReadableScale) minReadableScale = scale;
        }
        const margin = Math.min(params.margin, INSET_MARGIN_SHARE) * mainView.frame.side;
        const west = minX - margin;
        const north = maxY + margin;
        result = { width: maxX + margin - west, height: north - (minY - margin), minReadableScale };
      }
    }
    planeCache.set(cacheKey, result);
    return result;
  };
  const sizeOf = (keys: readonly string[], scale = 1): { w: number; h: number } | null => {
    const cacheKey = `${keys.join('|')}@${scale}`;
    const cached = sizeCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const plane = planeSizeOf(keys);
    let result: { w: number; h: number } | null = null;
    if (plane !== null) {
      const localPixel = mainPixel / scale;
      const w = Math.max(1, Math.ceil(plane.width / localPixel));
      const h = Math.max(1, Math.ceil(plane.height / localPixel));
      if (w <= side && h <= side) result = { w, h };
    }
    sizeCache.set(cacheKey, result);
    return result;
  };

  interface Candidate {
    keys: string[];
    w: number;
    h: number;
  }
  // Main land bbox in pixels; when a map has a single cluster the main body is every candidate unit. For the
  // multi-cluster path it is filled from the raster above (mainMinX..mainMaxY).
  const readableInsetKey = (key: string): boolean => {
    const plane = planeSizeOf([key]);
    return plane !== null && plane.minReadableScale <= 1 + 1e-9;
  };
  let pending: Candidate[] = [];
  for (let c = 1; c < clusters.length; c++) {
    if (clusters[c]!.indices.every((i) => mainIndices.has(i))) continue;
    const allKeys = clusters[c]!.indices.map((i) => geo[i]!.key);
    const keys = allKeys.filter(readableInsetKey);
    for (const key of allKeys) if (!keys.includes(key)) excluded.add(key);
    if (keys.length === 0) continue;
    const size = sizeOf(keys);
    if (size !== null) {
      pending.push({ keys, ...size });
      continue;
    }
    for (const key of keys) {
      const single = sizeOf([key]);
      if (single === null) excluded.add(key);
      else pending.push({ keys: [key], ...single });
    }
  }
  const byKeyOrder = new Map(zones.map((z, i) => [z.key, i]));
  const zoneByKey = new Map(zones.map((z) => [z.key, z]));
  const orderKeys = (keys: string[]): string[] => [...keys].sort((a, b) => (byKeyOrder.get(a) ?? 0) - (byKeyOrder.get(b) ?? 0));
  const sortPending = (): void => {
    pending.sort((a, b) => b.w * b.h - a.w * a.h || (byKeyOrder.get(a.keys[0]!) ?? 0) - (byKeyOrder.get(b.keys[0]!) ?? 0));
  };

  const sectorOf = (dx: number, dy: number): number => {
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return -1;
    const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    return ((sector % 8) + 8) % 8;
  };
  /** Direction from the main land centroid to the group's geographic centre, in screen pixels. */
  const desiredDirection = (keys: readonly string[]): [number, number] | null => {
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const key of keys) {
      const zone = zoneByKey.get(key);
      if (zone === undefined) continue;
      for (const polygon of zone.polygons) {
        for (const [lon, lat] of polygon.outer) {
          if (lon < west) west = lon;
          if (lon > east) east = lon;
          if (lat < south) south = lat;
          if (lat > north) north = lat;
        }
      }
    }
    if (west > east) return null;
    const [u, v] = mainView.toUV((west + east) / 2, (south + north) / 2);
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    return [u - cx, v - cy];
  };

  const EDGE_CYCLE: readonly Edge[] = ['right', 'bottom', 'left', 'top'];
  /** Real geographic direction -> outer edge of the frame. West/southwest and northwest islands stay on the west edge. */
  const edgeOfDirection = (dx: number, dy: number): Edge => {
    const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    if (angle >= 120 && angle <= 240) return 'left';
    if (angle > 240 && angle < 300) return 'top';
    if (angle >= 300 || angle <= 45) return 'right';
    return 'bottom';
  };
  const edgeDistance = (a: Edge, b: Edge): number => {
    const ia = EDGE_CYCLE.indexOf(a);
    const ib = EDGE_CYCLE.indexOf(b);
    const diff = Math.abs(ia - ib);
    return Math.min(diff, EDGE_CYCLE.length - diff);
  };
  const edgePriority = (preferred: Edge): { edge: Edge; delta: number }[] => {
    const adjacent: Edge[] = [];
    for (const edge of EDGE_CYCLE) {
      const d = edgeDistance(preferred, edge);
      if (d === 1) adjacent.push(edge);
    }
    return [{ edge: preferred, delta: 0 }, ...adjacent.map((edge): { edge: Edge; delta: number } => ({ edge, delta: 1 }))];
  };

  const placed: InsetPlacement[] = [];
  // Insets keep clear open water around them: they never touch chosen land, grey context or another inset.
  const insetGap = Math.max(6, Math.round(side * 0.04));
  const overflows = (x: number, y: number, w: number, h: number): boolean =>
    placed.some((p) => x < p.at[0] + p.w + insetGap && p.at[0] < x + w + insetGap && y < p.at[1] + p.h + insetGap && p.at[1] < y + h + insetGap);
  const openSea = (x: number, y: number, w: number, h: number): boolean => {
    const x0 = Math.max(0, x - insetGap);
    const y0 = Math.max(0, y - insetGap);
    const x1 = Math.min(side, x + w + insetGap);
    const y1 = Math.min(side, y + h + insetGap);
    if (landIn(x0, y0, x1 - x0, y1 - y0) !== 0) return false;
    return goodWater[Math.min(side - 1, y + (h >> 1)) * side + Math.min(side - 1, x + (w >> 1))] === 1;
  };
  /** Best spot on one outer edge, flush to it, over padded open water and aligned with the real direction. */
  const spotOnEdge = (
    edge: Edge,
    w: number,
    h: number,
    desired: [number, number] | null,
    edgeDelta: number,
  ): { at: [number, number]; delta: number; angle: number; edge: Edge } | null => {
    const maxX = side - w;
    const maxY = side - h;
    if (maxX < 0 || maxY < 0) return null;
    const positions: [number, number][] = [];
    const alongX = edge === 'top' || edge === 'bottom';
    const limit = alongX ? maxX : maxY;
    const step = 4;
    const values: number[] = [];
    for (let v = 0; v < limit; v += step) values.push(v);
    values.push(limit);
    for (const v of values) {
      if (edge === 'left') positions.push([0, v]);
      else if (edge === 'right') positions.push([maxX, v]);
      else if (edge === 'top') positions.push([v, 0]);
      else positions.push([v, maxY]);
    }
    let best: { at: [number, number]; delta: number; angle: number; edge: Edge } | null = null;
    let bestAngle = Infinity;
    let bestDist = Infinity;
    for (const [x, y] of positions) {
      if (overflows(x, y, w, h)) continue;
      if (!openSea(x, y, w, h)) continue;
      const dx = x + w / 2 - cx;
      const dy = y + h / 2 - cy;
      let angle = 0;
      if (desired !== null && Math.hypot(dx, dy) > 1e-9 && Math.hypot(desired[0], desired[1]) > 1e-9) {
        const cross = dx * desired[1] - dy * desired[0];
        const dot = dx * desired[0] + dy * desired[1];
        angle = Math.abs(Math.atan2(cross, dot));
      }
      const directionDelta =
        desired === null || Math.hypot(desired[0], desired[1]) <= 1e-9 || Math.hypot(dx, dy) <= 1e-9
          ? 0
          : Math.max(0, Math.ceil(angle / (Math.PI / 6) - 1e-9));
      const dist = dx * dx + dy * dy;
      if (angle < bestAngle - 1e-9 || (Math.abs(angle - bestAngle) <= 1e-9 && (dist < bestDist || (dist === bestDist && (best === null || y < best.at[1] || (y === best.at[1] && x < best.at[0])))))) {
        best = { at: [x, y], delta: edgeDelta + directionDelta, angle, edge };
        bestAngle = angle;
        bestDist = dist;
      }
    }
    return best;
  };

  /** The largest shrink (never below INSET_SCALE_MIN) that lets the inset fit on its real-direction edge. */
  const placeWithScale = (keys: readonly string[], desired: [number, number] | null): InsetPlacement | null => {
    const steps = Math.round((1 - INSET_SCALE_MIN) / INSET_SCALE_STEP);
    const preferred = desired === null ? 'left' : edgeOfDirection(desired[0], desired[1]);
    const maxTotalDelta = 3;
    const plane = planeSizeOf(keys);
    const readableScale = plane === null ? Infinity : plane.minReadableScale;
    const widestFrame = Math.round(params.margin * 100) >= Math.round(MARGIN_MAX * 100);
    const baseMinScale = Math.max(readableScale, INSET_PREFERRED_MIN_SCALE);
    const fallbackMinScale = Math.max(readableScale, INSET_SCALE_MIN);
    const findAtScale = (
      scale: number,
      maxDelta: number,
      minScale: number,
    ): { w: number; h: number; spot: { at: [number, number]; delta: number; angle: number; edge: Edge } } | null => {
      if (scale + 1e-9 < minScale) return null;
      const size = sizeOf(keys, scale);
      if (size === null) return null;
      let best: { w: number; h: number; spot: { at: [number, number]; delta: number; angle: number; edge: Edge } } | null = null;
      for (const { edge, delta: edgeDelta } of edgePriority(preferred)) {
        if (edgeDelta > maxDelta) continue;
        const spot = spotOnEdge(edge, size.w, size.h, desired, edgeDelta);
        if (spot === null || spot.delta > maxDelta) continue;
        if (
          best === null ||
          spot.delta < best.spot.delta ||
          (spot.delta === best.spot.delta && spot.angle < best.spot.angle - 1e-9)
        ) {
          best = { w: size.w, h: size.h, spot };
        }
      }
      return best;
    };
    const search = (maxDelta: number, minScale: number): InsetPlacement | null => {
      let lo = 0;
      let hi = steps;
      if (minScale > 1 + 1e-9) hi = -1;
      else if (minScale > INSET_SCALE_MIN) hi = Math.min(hi, Math.floor((1 - minScale) / INSET_SCALE_STEP + 1e-9));
      let best: InsetPlacement | null = null;
      while (lo <= hi) {
        const step = (lo + hi) >> 1;
        const scale = Number((1 - step * INSET_SCALE_STEP).toFixed(2));
        const found = findAtScale(scale, maxDelta, minScale);
        if (found === null) {
          lo = step + 1;
        } else {
          best = { keys: [...keys], w: found.w, h: found.h, at: found.spot.at, delta: found.spot.delta, scale, edge: found.spot.edge };
          hi = step - 1;
        }
      }
      return best;
    };
    // Keep the insets readable and close to their real direction; shrink further only when the widest canvas still
    // cannot fit them at the preferred scale.
    for (let maxDelta = 0; maxDelta <= maxTotalDelta; maxDelta++) {
      const best = search(maxDelta, baseMinScale);
      if (best !== null) return best;
    }
    if (widestFrame) {
      for (let maxDelta = 0; maxDelta <= maxTotalDelta; maxDelta++) {
        const best = search(maxDelta, fallbackMinScale);
        if (best !== null) return best;
      }
    }
    return null;
  };

  for (;;) {
    if (pending.length === 0) break;
    sortPending();
    const next = pending.shift()!;
    const placedChoice = placeWithScale(next.keys, desiredDirection(next.keys));
    if (placedChoice !== null) {
      placed.push({ ...placedChoice, keys: orderKeys(placedChoice.keys) });
      continue;
    }
    if (next.keys.length > 1) {
      for (const key of next.keys) {
        const single = sizeOf([key], 1);
        if (single === null) excluded.add(key);
        else pending.push({ keys: [key], ...single });
      }
      continue;
    }
    excluded.add(next.keys[0]!);
  }

  if (planOptions.compact !== false && mainMaxX >= mainMinX && mainMaxY >= mainMinY && placed.length > 0) {
    // Interior compaction: every inset sits on its real-side outer border of the final cropped map, over open
    // water (no chosen or grey land inside the rectangle) connected to the main sea, at its chosen scale, with
    // insetGap clearance from other insets. Same-side insets share their border line and are moved together;
    // the layout is accepted only when the final crop rectangle is strictly smaller.
    const initialDeltas = placed.map((p) => p.delta);
    const desiredOf = placed.map((p) => desiredDirection(p.keys));
    const allowedEdgesOf = placed.map((p) => {
      const desired = desiredDirection(p.keys);
      const preferred = desired === null ? 'left' : edgeOfDirection(desired[0], desired[1]);
      return edgePriority(preferred);
    });

    const layoutScore = (list: readonly InsetPlacement[]): { area: number; perimeter: number } => {
      let minX = mainMinX;
      let minY = mainMinY;
      let maxX = mainMaxX;
      let maxY = mainMaxY;
      for (const p of list) {
        if (p.at[0] < minX) minX = p.at[0];
        if (p.at[1] < minY) minY = p.at[1];
        if (p.at[0] + p.w - 1 > maxX) maxX = p.at[0] + p.w - 1;
        if (p.at[1] + p.h - 1 > maxY) maxY = p.at[1] + p.h - 1;
      }
      if (minX > maxX || minY > maxY) return { area: 0, perimeter: 0 };
      const contentW = maxX - minX + 1;
      const contentH = maxY - minY + 1;
      const margin = Math.max(1, Math.round(Math.max(contentW, contentH) * LIBRARY_CROP_MARGIN_SHARE));
      const left = Math.max(0, minX - margin);
      const top = Math.max(0, minY - margin);
      const right = Math.min(side - 1, maxX + margin);
      const bottom = Math.min(side - 1, maxY + margin);
      const width = right - left + 1;
      const height = bottom - top + 1;
      return { area: width * height, perimeter: width + height };
    };
    const strictlySmallerScore = (
      a: { area: number; perimeter: number },
      b: { area: number; perimeter: number },
    ): boolean => a.area < b.area || (a.area === b.area && a.perimeter < b.perimeter);
    const bordersOk = (list: readonly InsetPlacement[]): boolean => {
      let minX = mainMinX;
      let minY = mainMinY;
      let maxX = mainMaxX;
      let maxY = mainMaxY;
      for (const p of list) {
        if (p.at[0] < minX) minX = p.at[0];
        if (p.at[1] < minY) minY = p.at[1];
        if (p.at[0] + p.w - 1 > maxX) maxX = p.at[0] + p.w - 1;
        if (p.at[1] + p.h - 1 > maxY) maxY = p.at[1] + p.h - 1;
      }
      for (const p of list) {
        if (p.edge === 'left' && p.at[0] !== minX) return false;
        if (p.edge === 'right' && p.at[0] + p.w - 1 !== maxX) return false;
        if (p.edge === 'top' && p.at[1] !== minY) return false;
        if (p.edge === 'bottom' && p.at[1] + p.h - 1 !== maxY) return false;
      }
      return true;
    };
    const waterAt = (x: number, y: number, w: number, h: number): boolean => {
      if (x < 0 || y < 0 || x + w > side || y + h > side) return false;
      if (landIn(x, y, w, h) !== 0) return false;
      return goodWater[(y + (h >> 1)) * side + (x + (w >> 1))] === 1;
    };
    const angleTo = (x: number, y: number, w: number, h: number, desired: [number, number] | null): number => {
      if (desired === null) return 0;
      const dx = x + w / 2 - cx;
      const dy = y + h / 2 - cy;
      if (Math.hypot(dx, dy) <= 1e-9 || Math.hypot(desired[0], desired[1]) <= 1e-9) return 0;
      const cross = dx * desired[1] - dy * desired[0];
      const dot = dx * desired[0] + dy * desired[1];
      return Math.abs(Math.atan2(cross, dot));
    };
    const sectorDelta = (angle: number): number =>
      Math.max(0, Math.ceil(angle / (Math.PI / 6) - 1e-9));
    const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
      a.x < b.x + b.w + insetGap && b.x < a.x + a.w + insetGap && a.y < b.y + b.h + insetGap && b.y < a.y + a.h + insetGap;
    const permutations = (items: readonly number[]): number[][] => {
      if (items.length <= 1) return [items.slice()];
      const out: number[][] = [];
      for (let i = 0; i < items.length; i++) {
        const rest = items.slice(0, i).concat(items.slice(i + 1));
        for (const tail of permutations(rest)) out.push([items[i]!, ...tail]);
      }
      return out;
    };

    const tryOptimize = (moveIndices: readonly number[], edge: Edge): boolean => {
      const groupSet = new Set<number>(moveIndices);
      for (let i = 0; i < placed.length; i++) if (placed[i]!.edge === edge) groupSet.add(i);
      const indices = [...groupSet].sort((a, b) => a - b);
      if (indices.length === 0) return false;
      // Every inset in the group must allow this side and keep its real direction.
      for (const i of indices) {
        const p = placed[i]!;
        const edges = allowedEdgesOf[i]!;
        const edgeEntry = edges.find((e) => e.edge === edge);
        if (edgeEntry === undefined) return false;
      }
      const baseLayout = placed.slice();
      const baseScore = layoutScore(baseLayout);
      const old = indices.map((i) => placed[i]!);
      const others: InsetPlacement[] = [];
      for (let i = 0; i < placed.length; i++) if (!groupSet.has(i)) others.push(placed[i]!);

      let otherMinX = mainMinX;
      let otherMinY = mainMinY;
      let otherMaxX = mainMaxX;
      let otherMaxY = mainMaxY;
      let fixedLeft: number | undefined;
      let fixedRight: number | undefined;
      let fixedTop: number | undefined;
      let fixedBottom: number | undefined;
      for (const p of others) {
        if (p.at[0] < otherMinX) otherMinX = p.at[0];
        if (p.at[1] < otherMinY) otherMinY = p.at[1];
        if (p.at[0] + p.w - 1 > otherMaxX) otherMaxX = p.at[0] + p.w - 1;
        if (p.at[1] + p.h - 1 > otherMaxY) otherMaxY = p.at[1] + p.h - 1;
        if (p.edge === 'left') fixedLeft = fixedLeft === undefined ? p.at[0] : Math.max(fixedLeft, p.at[0]);
        if (p.edge === 'right') fixedRight = fixedRight === undefined ? p.at[0] + p.w - 1 : Math.min(fixedRight, p.at[0] + p.w - 1);
        if (p.edge === 'top') fixedTop = fixedTop === undefined ? p.at[1] : Math.max(fixedTop, p.at[1]);
        if (p.edge === 'bottom') fixedBottom = fixedBottom === undefined ? p.at[1] + p.h - 1 : Math.min(fixedBottom, p.at[1] + p.h - 1);
      }

      const alongX = edge === 'top' || edge === 'bottom';
      const insets = indices.map((i) => placed[i]!);
      let bMin: number;
      let bMax: number;
      if (edge === 'bottom') {
        bMin = Math.max(otherMaxY, ...insets.map((p) => p.h - 1));
        bMax = side - 1;
      } else if (edge === 'top') {
        bMin = 0;
        bMax = Math.min(otherMinY, ...insets.map((p) => side - p.h));
      } else if (edge === 'left') {
        bMin = 0;
        bMax = Math.min(otherMinX, ...insets.map((p) => side - p.w));
      } else {
        bMin = Math.max(otherMaxX, ...insets.map((p) => p.w - 1));
        bMax = side - 1;
      }
      if (bMin > bMax) return false;

      const fixedOk = (x: number, y: number, w: number, h: number): boolean => {
        if (fixedLeft !== undefined && x < fixedLeft) return false;
        if (fixedRight !== undefined && x + w - 1 > fixedRight) return false;
        if (fixedTop !== undefined && y < fixedTop) return false;
        if (fixedBottom !== undefined && y + h - 1 > fixedBottom) return false;
        return true;
      };
      const rectAt = (p: InsetPlacement, b: number, along: number): { x: number; y: number; w: number; h: number } => {
        if (edge === 'bottom') return { x: along, y: b - p.h + 1, w: p.w, h: p.h };
        if (edge === 'top') return { x: along, y: b, w: p.w, h: p.h };
        if (edge === 'left') return { x: b, y: along, w: p.w, h: p.h };
        return { x: b - p.w + 1, y: along, w: p.w, h: p.h };
      };
      const validAlong = (
        localIndex: number,
        p: InsetPlacement,
        b: number,
        step: number,
        window?: { center: number; radius: number },
      ): number[] => {
        const limit = alongX ? side - p.w : side - p.h;
        const values: number[] = [];
        const start = window === undefined ? 0 : Math.max(0, window.center - window.radius);
        const end = window === undefined ? limit : Math.min(limit, window.center + window.radius);
        for (let v = start; v <= end; v += step) values.push(v);
        if (window === undefined && (values.length === 0 || values[values.length - 1] !== limit)) values.push(limit);
        const desired = desiredOf[indices[localIndex]!]!;
        // Outer-border spots on the real side keep the direction within one 60-degree side band.
        const allowedAngle = Math.max(MAX_DIRECTION_MISS, initialDeltas[indices[localIndex]!]!) * (Math.PI / 3);
        const out: number[] = [];
        for (const along of values) {
          const r = rectAt(p, b, along);
          if (!fixedOk(r.x, r.y, r.w, r.h)) continue;
          if (!waterAt(r.x, r.y, r.w, r.h)) continue;
          if (angleTo(r.x, r.y, r.w, r.h, desired) > allowedAngle + 1e-9) continue;
          let clash = false;
          for (const o of others) {
            if (overlap(r, { x: o.at[0], y: o.at[1], w: o.w, h: o.h })) {
              clash = true;
              break;
            }
          }
          if (clash) continue;
          out.push(along);
        }
        return out;
      };

      interface GroupChoice {
        along: number[];
        score: { area: number; perimeter: number };
        movement: number;
        delta: number;
        angle: number;
      }
      const bestAtBoundary = (
        b: number,
        alongStep: number,
        windows?: { center: number; radius: number }[],
      ): GroupChoice | null => {
        const lists: number[][] = [];
        for (let li = 0; li < insets.length; li++) {
          const list = validAlong(li, insets[li]!, b, alongStep, windows?.[li]);
          if (list.length === 0) return null;
          lists.push(list);
        }
        const perms = insets.length <= 4 ? permutations(insets.map((_, i) => i)) : [insets.map((_, i) => i)];
        const extentOf = (li: number): number => (alongX ? insets[li]!.w : insets[li]!.h);
        const lowerBound = (list: readonly number[], value: number): number => {
          let lo = 0;
          let hi = list.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (list[mid]! < value) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        let best: GroupChoice | null = null;
        for (const order of perms) {
          const first = order[0]!;
          for (const start of lists[first]!) {
            const chosen = new Array<number>(insets.length).fill(0);
            chosen[first] = start;
            let end = start + extentOf(first) - 1;
            let ok = true;
            for (let oi = 1; oi < order.length; oi++) {
              const li = order[oi]!;
              const need = end + 1 + insetGap;
              const atIndex = lowerBound(lists[li]!, need);
              if (atIndex >= lists[li]!.length) {
                ok = false;
                break;
              }
              const val = lists[li]![atIndex]!;
              chosen[li] = val;
              end = val + extentOf(li) - 1;
            }
            if (!ok) continue;
            if (order.length < insets.length) continue;
            // Complete the layout with the chosen positions and evaluate its crop.
            const trial: InsetPlacement[] = baseLayout.slice();
            let movement = 0;
            let totalDelta = 0;
            let totalAngle = 0;
            for (let li = 0; li < insets.length; li++) {
              const idx = indices[li]!;
              const p = insets[li]!;
              const r = rectAt(p, b, chosen[li]!);
              const edges = allowedEdgesOf[idx]!;
              const edgeEntry = edges.find((entry) => entry.edge === edge)!;
              const angle = angleTo(r.x, r.y, r.w, r.h, desiredOf[idx]!);
              const delta = edgeEntry.delta + sectorDelta(angle);
              trial[idx] = { ...p, at: [r.x, r.y], edge, delta };
              movement += Math.abs(r.x - p.at[0]) + Math.abs(r.y - p.at[1]);
              totalDelta += delta;
              totalAngle += angle;
            }
            const score = layoutScore(trial);
            const candidate: GroupChoice = { along: chosen, score, movement, delta: totalDelta, angle: totalAngle };
            const better =
              best === null ||
              candidate.score.area < best.score.area ||
              (candidate.score.area === best.score.area &&
                (candidate.score.perimeter < best.score.perimeter ||
                  (candidate.score.perimeter === best.score.perimeter &&
                    (candidate.movement < best.movement ||
                      (candidate.movement === best.movement &&
                        (candidate.delta < best.delta ||
                          (candidate.delta === best.delta &&
                            (candidate.angle < best.angle - 1e-9 ||
                              (Math.abs(candidate.angle - best.angle) <= 1e-9 &&
                                chosen.some((v, k) => v !== best!.along[k]!))))))))));
            if (better) best = candidate;
          }
        }
        return best;
      };

      interface BoundaryBest {
        b: number;
        choice: GroupChoice;
      }
      let bestBoundary: BoundaryBest | null = null;
      const bValues: number[] = [];
      for (let b = bMin; b <= bMax; b += 8) bValues.push(b);
      if (bValues[bValues.length - 1] !== bMax) bValues.push(bMax);
      for (const b of bValues) {
        const choice = bestAtBoundary(b, 8);
        if (choice === null) continue;
        if (
          bestBoundary === null ||
          strictlySmallerScore(choice.score, bestBoundary.choice.score) ||
          (choice.score.area === bestBoundary.choice.score.area &&
            choice.score.perimeter === bestBoundary.choice.score.perimeter &&
            (choice.movement < bestBoundary.choice.movement ||
              (choice.movement === bestBoundary.choice.movement &&
                choice.delta < bestBoundary.choice.delta)))
        ) {
          bestBoundary = { b, choice };
        }
      }
      if (bestBoundary === null) return false;
      // Refine the boundary and along positions to single-pixel steps around the coarse optimum.
      const coarseAlong = bestBoundary.choice.along;
      const windows = coarseAlong.map((center) => ({ center, radius: 16 }));
      for (let b = Math.max(bMin, bestBoundary.b - 8); b <= Math.min(bMax, bestBoundary.b + 8); b++) {
        const choice = bestAtBoundary(b, 1, windows);
        if (choice === null) continue;
        if (
          strictlySmallerScore(choice.score, bestBoundary.choice.score) ||
          (choice.score.area === bestBoundary.choice.score.area &&
            choice.score.perimeter === bestBoundary.choice.score.perimeter &&
            (choice.movement < bestBoundary.choice.movement ||
              (choice.movement === bestBoundary.choice.movement &&
                choice.delta < bestBoundary.choice.delta)))
        ) {
          bestBoundary = { b, choice };
        }
      }
      const trial: InsetPlacement[] = baseLayout.slice();
      for (let li = 0; li < insets.length; li++) {
        const idx = indices[li]!;
        const p = insets[li]!;
        const r = rectAt(p, bestBoundary.b, bestBoundary.choice.along[li]!);
        const edges = allowedEdgesOf[idx]!;
        const edgeEntry = edges.find((entry) => entry.edge === edge)!;
        const angle = angleTo(r.x, r.y, r.w, r.h, desiredOf[idx]!);
        trial[idx] = { ...p, at: [r.x, r.y], edge, delta: edgeEntry.delta + sectorDelta(angle) };
      }
      if (!strictlySmallerScore(layoutScore(trial), baseScore)) return false;
      if (!bordersOk(trial)) return false;
      placed.length = 0;
      placed.push(...trial);
      return true;
    };

    for (let pass = 0; pass < 6; pass++) {
      let improved = false;
      for (const edge of ['right', 'bottom', 'left', 'top'] as const) {
        const group: number[] = [];
        for (let i = 0; i < placed.length; i++) if (placed[i]!.edge === edge) group.push(i);
        if (group.length > 0 && tryOptimize(group, edge)) improved = true;
      }
      for (let i = 0; i < placed.length; i++) {
        const currentEdge = placed[i]!.edge;
        for (const entry of allowedEdgesOf[i]!) {
          if (entry.edge === currentEdge) continue;
          if (tryOptimize([i], entry.edge)) {
            improved = true;
            break;
          }
        }
      }
      if (!improved) break;
    }
  }

  const finalPlacements = placed;
  const insets: InsetEntry[] = finalPlacements.map((p) => ({
    select: selectFilter(p.keys),
    at: p.at,
    ...(p.scale === 1 ? {} : { scale: p.scale }),
  }));
  const miss = finalPlacements.reduce((n, p) => n + p.delta, 0);
  const worst = finalPlacements.reduce((n, p) => Math.max(n, p.delta), 0);
  const clusterGrouping = clusters
    .slice(1)
    .filter((cluster) => !cluster.indices.every((i) => mainIndices.has(i)))
    .map((cluster) =>
      cluster.indices
        .map((i) => geo[i]!.key)
        .filter(readableInsetKey)
        .sort()
        .join(','),
    )
    .filter((keys) => keys !== '')
    .sort()
    .join(';');
  const complete = insetGrouping(insets) === clusterGrouping;
  if (finalPlacements.length > 0) {
    const finalCuration = makeCuration(zones, excluded, params, insets);
    const finalChecked = checkCuration(features, finalCuration);
    if (!finalChecked.ok) return { insets: [], excluded, miss: 0, worst: 0, error: 'curation-failed' };
    const built = buildViews({ selected: finalChecked.value.selection.selected, params, insets });
    if (!built.ok) return { insets: [], excluded, miss: 0, worst: 0, error: 'views-failed' };
  }
  return { insets, excluded, miss, worst, complete };
}

export function landKeysByNumbering(features: readonly ImportFeature[], curation: Curation): Map<number, string> {
  const checked = checkCuration(features, curation);
  const out = new Map<number, string>();
  if (!checked.ok) return out;
  const numbering = numberMap({
    territories: checked.value.territories,
    factions: checked.value.factions,
    factionOf: checked.value.factionOf,
    seas: curation.seas,
  });
  for (const land of numbering.land) out.set(land.id, land.territory.key);
  return out;
}

/**
 * Countries straddling the antimeridian (Fiji) have raw longitudes near both +180 and -180; the importer's
 * Lambert centre would be at longitude 0 and fail `selection-too-wide`. Rotate every longitude of such a country
 * by one constant (circular mean) so its vertices sit in one usual range; geometry, shared borders and distances
 * stay identical because rotation is rigid.
 */
export function rotateZonesWithShift(zones: RawZone[]): { zones: RawZone[]; shift: number } {
  let west = Infinity;
  let east = -Infinity;
  let sumSin = 0;
  let sumCos = 0;
  for (const zone of zones) {
    for (const polygon of zone.polygons) {
      for (const [lon] of polygon.outer) {
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        const angle = (lon * Math.PI) / 180;
        sumSin += Math.sin(angle);
        sumCos += Math.cos(angle);
      }
    }
  }
  if (!(east - west > 180)) return { zones, shift: 0 };
  let shift = -(Math.atan2(sumSin, sumCos) * 180) / Math.PI;
  shift = ((shift % 360) + 360) % 360;
  const wrap = (lon: number): number => {
    let value = lon + shift;
    while (value > 180) value -= 360;
    while (value <= -180) value += 360;
    return value;
  };
  return {
    shift,
    zones: zones.map((zone) => ({
      ...zone,
      polygons: zone.polygons.map((polygon) => ({
        outer: polygon.outer.map(([lon, lat]) => [wrap(lon), lat] as LonLat),
        holes: polygon.holes.map((hole) => hole.map(([lon, lat]) => [wrap(lon), lat] as LonLat)),
      })),
    })),
  };
}

function errorKinds(errors: readonly ImportError[]): string[] {
  const kinds: string[] = [];
  for (const error of errors) if (!kinds.includes(error.kind)) kinds.push(error.kind);
  return kinds;
}

/**
 * Builds the library file of one country. Rounds the geometry to a per-country grid, drops small far pieces,
 * plans insets for zones far from the main body, and converts with the real importer; adjusts the reach and
 * minimum piece size, and excludes zones that still do not fit.
 */
export function buildCountry(input: BuildCountryInput, options: BuildCountryOptions = {}): CountryOutcome {
  if (options.context === undefined) return buildCountryCore(input, options, false);
  const primary = buildCountryCore(input, options, true);
  const unsafe = !primary.ok
    ? primary.report.error ?? 'failed'
    : primary.report.seas === undefined || primary.report.seas === 0
      ? 'no-sea'
      : primary.report.excluded.length > 0
        ? `excluded:${primary.report.excluded.map((e) => e.key).join(',')}`
        : undefined;
  if (unsafe === undefined) return primary;
  // A country whose sea/context conversion failed, lost a zone or needed a bridge keeps the old land-only map,
  // with its old shapes and zones, and is listed in the report as a fallback (unsafe) map.
  if (primary.ok && unsafe === 'no-sea') {
    // A coastless country has no water to seed; its old map is the right result and it is not an unsafe fallback.
    return buildCountryCore(input, { ...options, context: undefined }, false);
  }
  const fallback = buildCountryCore(input, { ...options, context: undefined }, false);
  if (fallback.ok) return { ...fallback, report: { ...fallback.report, fallback: unsafe } };
  return { ...primary, report: { ...primary.report, fallback: unsafe } };
}

/** Keeps grown blobs of the main view inside its base geometry bounds, so the base frame (centre, frame and
 * therefore sea seed pixels) does not move when a tiny zone grows. Inset views refit to their own island. */
function growWithinBaseFrame(
  views: ReadonlyMap<string, View>,
  baseZones: readonly WZone[],
  step: number,
): (view: View, ring: readonly GridPoint[]) => boolean {
  interface Bounds {
    west: number;
    south: number;
    east: number;
    north: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }
  const bounds = new Map<View, Bounds>();
  for (const zone of baseZones) {
    const view = views.get(zone.key);
    if (view === undefined) continue;
    let b = bounds.get(view);
    if (b === undefined) {
      b = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      bounds.set(view, b);
    }
    for (const polygon of zone.polygons) {
      for (const ring of [polygon.outer, ...polygon.holes]) {
        for (const [lon, lat] of ring) {
          if (lon < b.west) b.west = lon;
          if (lon > b.east) b.east = lon;
          if (lat < b.south) b.south = lat;
          if (lat > b.north) b.north = lat;
          const [x, y] = view.plane(lon, lat);
          if (x < b.minX) b.minX = x;
          if (x > b.maxX) b.maxX = x;
          if (y < b.minY) b.minY = y;
          if (y > b.maxY) b.maxY = y;
        }
      }
    }
  }
  return (view, ring) => {
    if (view.kind !== 'main') return true;
    const b = bounds.get(view);
    if (b === undefined) return true;
    for (const [lon, lat] of gridToLonLat(ring, step)) {
      if (lon < b.west || lon > b.east || lat < b.south || lat > b.north) return false;
      const [x, y] = view.plane(lon, lat);
      if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) return false;
    }
    return true;
  };
}

function buildCountryCore(input: BuildCountryInput, options: BuildCountryOptions, useContext: boolean): CountryOutcome {
  const id = input.id;
  const name = input.name;
  const sourceContext = useContext ? options.context : undefined;
  const requestedParams: Params = {
    ...LIBRARY_DEFAULTS,
    ...(options.side === undefined ? {} : { side: options.side }),
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.minPieceSize === undefined ? {} : { minPieceSize: options.minPieceSize }),
  };
  let params: Params = { ...requestedParams };
  let seas: SeaEntry[] = [];
  const rotatedInput = rotateZonesWithShift([...input.zones]);
  const rawZones = rotatedInput.zones;
  const rotation = rotatedInput.shift;
  const context = sourceContext === undefined ? undefined : rotateLibraryContext(sourceContext, rotation);
  let droppedPieces: ZoneDroppedPieces[] = [];
  const reportBase = (extra: Partial<CountryReport>): CountryReport => ({
    id,
    name,
    ok: false,
    zones: rawZones.length,
    playable: 0,
    regions: 0,
    insets: 0,
    excluded: [],
    droppedPieces,
    bytes: 0,
    params,
    attempts: 0,
    ...extra,
  });
  if (rawZones.length < 2) return { ok: false, report: reportBase({ error: 'too-few-zones' }), errors: [] };

  // 1. Drop small pieces far from their zone's main piece, make every zone name unique, then cluster zones into
  // the main body and outliers.
  const droppedEntries: { index: number; zone: RawZone; pieces: DroppedPiece[] }[] = [];
  const filteredBase = rawZones.map((zone, index) => {
    const result = dropFarPieces(zone.polygons);
    if (result.pieces.length > 0) droppedEntries.push({ index, zone, pieces: result.pieces });
    return { ...zone, polygons: result.polygons };
  });
  const nameResult = resolveZoneNames(filteredBase);
  if (!nameResult.ok) {
    return { ok: false, report: reportBase({ error: `duplicate-zone-name:${nameResult.duplicate}` }), errors: [] };
  }
  const resolvedNames = nameResult.names;
  const resolvedNamesEn = resolveZoneNamesEn(filteredBase);
  droppedPieces = droppedEntries.map((entry) => ({
    key: entry.zone.key,
    name: resolvedNames[entry.index]!,
    pieces: entry.pieces,
  }));
  const filtered = filteredBase.map((zone, index) => ({ ...zone, name: resolvedNames[index]!, nameEn: resolvedNamesEn[index]! }));
  const geoForCluster = rawZones.map((z) => ({ polygons: z.polygons }));
  const rawClusters = clusterZones(geoForCluster, CLUSTER_DEGREES, {
    threshold: MERGE_DEGREES,
    minSize: MERGE_MIN_ZONES,
    areaMode: 'bbox',
  });
  const mainIndices = rawClusters[0]!.indices;
  const mainPolys = mainIndices.flatMap((i) => filtered[i]!.polygons);
  const mainBox = bboxOf(mainPolys);
  const span = mainBox === null ? 1 : Math.max(mainBox.east - mainBox.west, mainBox.north - mainBox.south);
  const step = niceStep(span / 4096);
  const rawByKey = new Map(rawZones.map((zone) => [zone.key, zone.polygons]));

  // 2. Quantize every zone to that grid, removing repeated points. Shared borders stay identical.
  const baseZones: WZone[] = filtered.map((zone) => {
    const polygons: QPolygon[] = [];
    for (const polygon of zone.polygons) {
      let gridOuter = quantizeRing(polygon.outer, step);
      if (!gridRingValid(gridOuter)) gridOuter = provisionalGridRing(polygon.outer, step);
      const gridHoles = polygon.holes
        .map((hole) => quantizeRing(hole, step))
        .filter((hole) => gridRingValid(hole));
      polygons.push({
        gridOuter,
        gridHoles,
        outer: closed(gridOuter, step),
        holes: gridHoles.map((hole) => closed(hole, step)),
      });
    }
    return {
      key: zone.key,
      name: zone.name,
      nameEn: zone.nameEn,
      ...(zone.region === undefined ? {} : { region: zone.region }),
      polygons,
      clusterPolygons: rawByKey.get(zone.key) ?? [],
    };
  });
  const cloneZones = (input: readonly WZone[]): WZone[] =>
    input.map((zone) => ({
      ...zone,
      polygons: zone.polygons.map((polygon) => ({
        gridOuter: polygon.gridOuter.map(([x, y]) => [x, y] as GridPoint),
        gridHoles: polygon.gridHoles.map((hole) => hole.map(([x, y]) => [x, y] as GridPoint)),
        outer: polygon.outer.map(([lon, lat]) => [lon, lat] as LonLat),
        holes: polygon.holes.map((hole) => hole.map(([lon, lat]) => [lon, lat] as LonLat)),
      })),
    }));
  let zones: WZone[] = cloneZones(baseZones);

  let { features, geojson } = featuresOf(zones);
  let sourceBytes = new TextEncoder().encode(JSON.stringify(geojson));
  // Sea placement is planned once from this base geometry, before any zone grows.
  const seaBaseFeatures = features;
  const growDesired = new Map<string, number>();
  const mustGrow = new Set<string>();
  const rebuild = (): void => {
    const built = featuresOf(zones);
    features = built.features;
    geojson = built.geojson;
    sourceBytes = new TextEncoder().encode(JSON.stringify(geojson));
  };

  const excluded = new Set<string>(zones.filter((z) => z.polygons.length === 0).map((z) => z.key));
  let insets: InsetEntry[] = [];
  const basePlanParams: Params = { ...params };
  const planAt = (margin: number): PlanOutcome => {
    const p = widenedParams(basePlanParams, margin);
    return planInsets(zones, features, excluded, p, {
      ...(context === undefined ? {} : { context }),
      minInsetPiecePixels: 1,
      compact: false,
    });
  };
  let planned = planAt(params.margin);
  if (planned.error === undefined && (!planned.complete || planned.worst > MAX_DIRECTION_MISS)) {
    // A zone did not fit or an inset could not sit in its real direction: widen the canvas by steps (keeping the main
    // pixel scale) until every cluster is placed as one readable inset in its real direction. Widening never goes so
    // far that a cluster's real position falls inside the main frame (that plan has that cluster merged into main),
    // so a remote part is never drawn both as an inset and as grey context at its real place.
    const first = Math.round(basePlanParams.margin * 100);
    const last = Math.round(MARGIN_MAX * 100);
    const acceptable = (value: PlanOutcome): boolean =>
      value.error === undefined && value.complete === true && value.worst <= MAX_DIRECTION_MISS;
    const accept = (margin: number): PlanOutcome | null => {
      const candidate = planAt(margin);
      if (!acceptable(candidate)) return null;
      planned = candidate;
      params = widenedParams(basePlanParams, margin);
      return candidate;
    };
    // Coarse steps of 0.02 first, then check the step just below the first hit; odd steps only if no even one works.
    const margins: { c: number; margin: number }[] = [];
    for (let c = first + 1; c <= last; c++) margins.push({ c, margin: c === last ? Math.max(c / 100, MARGIN_MAX) : c / 100 });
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
      minInsetPiecePixels: 1,
    });
    if (compacted.error === undefined) planned = compacted;
  }
  if (planned.error !== undefined) {
    return { ok: false, report: reportBase({ excluded: zones.filter((z) => planned.excluded.has(z.key)).map((z) => ({ key: z.key, name: z.name })), error: planned.error }), errors: [] };
  }
  for (const key of planned.excluded) excluded.add(key);
  insets = planned.insets;

  const fail = (error: string, errors: ImportError[] = [], attempts = 0): CountryOutcome => {
    const excludedZones = zones.filter((z) => excluded.has(z.key)).map((z) => ({ key: z.key, name: z.name }));
    const playable = zones.length - excluded.size;
    const reg = validRegions(zones.filter((z) => !excluded.has(z.key)));
    return {
      ok: false,
      report: reportBase({ ok: false, playable, regions: reg.ok ? reg.names.length : 0, insets: insets.length, excluded: excludedZones, attempts, error }),
      errors,
    };
  };

  let insetReplans = 0;
  let seaPlanMinPieceSize = params.minPieceSize;
  for (let attempt = 1; attempt <= 48; attempt++) {
    const prepared = prepareLibraryConversion(features, zones, excluded, params, insets, context, seaBaseFeatures, {
      planMinPieceSize: seaPlanMinPieceSize,
    });
    if (!prepared.ok) return fail(prepared.error, [], attempt);
    params = prepared.value.params;
    seas = prepared.value.seas;
    const curation = prepared.value.curation;
    let outcome: Converted | ImportFailure = convertMap({
      curation,
      primary: { file: 'country.geojson', bytes: sourceBytes },
      context: prepared.value.contextInput,
    });
    if (outcome.ok) {
      if (context !== undefined && outcome.details.bridges.length > 0) return fail(`bridges:${outcome.details.bridges.length}`, [], attempt);
      const cropped = convertLibraryWithCrop(
        { curation, primary: { file: 'country.geojson', bytes: sourceBytes }, context: prepared.value.contextInput },
        params,
        contentBoxOfOutcome(outcome),
      );
      if (!cropped.ok) return fail(`crop:${cropped.stage}:${errorKinds(cropped.errors)}`, cropped.errors, attempt);
      outcome = cropped.outcome;
      params = cropped.params;
      const playable = zones.filter((z) => !excluded.has(z.key));
      if (playable.length < 2) return fail('too-few-zones-left', [], attempt);
      const rawRegions = validRegions(playable);
      const storedRegionOf = new Map<string, string>();
      const storedRegionEnOf = new Map<string, string>();
      const regionNames: string[] = [];
      if (rawRegions.ok) {
        for (const zone of zones) {
          if (zone.region === undefined) continue;
          const translated = options.regions === undefined ? zone.region : Object.hasOwn(options.regions, zone.region) ? options.regions[zone.region] : undefined;
          if (translated === undefined) return fail(`region-not-in-table:${zone.region}`, [], attempt);
          if (!isValidName(translated)) return fail(`region-name-invalid:${zone.region}`, [], attempt);
          storedRegionOf.set(zone.key, translated);
          if (options.regionsEn !== undefined) {
            if (!Object.hasOwn(options.regionsEn, zone.region)) return fail(`region-not-in-english-table:${zone.region}`, [], attempt);
            storedRegionEnOf.set(zone.key, options.regionsEn[zone.region]!);
          }
        }
        const seen = new Set<string>();
        for (const zone of playable) {
          const name = storedRegionOf.get(zone.key);
          if (name === undefined) return fail(`region-not-in-table:${zone.region ?? ''}`, [], attempt);
          if (!seen.has(name)) {
            seen.add(name);
            regionNames.push(name);
          }
        }
        if (regionNames.length < 2 || regionNames.length > playable.length - 1) return fail('region-translation-invalid', [], attempt);
      }
      const touching = convertedTouching(outcome);
      const playableZones = zones.filter((z) => !excluded.has(z.key));
      const zoneFactions: ColorFaction[] = playableZones.map((z) => ({
        key: z.key,
        polygons: z.polygons.map((p) => ({ outer: p.outer })),
      }));
      const zoneColorResult = assignLibraryColors(zoneFactions, touching);
      const zoneColorOf = new Map(playableZones.map((z, i) => [z.key, zoneColorResult.colors[i]!]));
      let regionColors: string[] | undefined;
      if (regionNames.length > 0) {
        const regionFactions: ColorFaction[] = regionNames.map((region) => ({
          key: region,
          polygons: playableZones
            .filter((z) => storedRegionOf.get(z.key) === region)
            .flatMap((z) => z.polygons.map((p) => ({ outer: p.outer }))),
        }));
        const regionPairs = new Set<string>();
        for (const [a, b] of touching.landPairs) {
          const ra = storedRegionOf.get(a);
          const rb = storedRegionOf.get(b);
          if (ra === undefined || rb === undefined || ra === rb) continue;
          regionPairs.add(ra < rb ? `${ra}\u0000${rb}` : `${rb}\u0000${ra}`);
        }
        const regionCoastal = new Set<string>();
        for (const key of touching.coastal) {
          const region = storedRegionOf.get(key);
          if (region !== undefined) regionCoastal.add(region);
        }
        const regionTouch: ConvertedTouching = {
          landPairs: [...regionPairs].map((entry) => entry.split('\u0000') as [string, string]),
          coastal: regionCoastal,
        };
        regionColors = [...assignLibraryColors(regionFactions, regionTouch).colors];
      }
      const englishNames = uniqueEnglishNames(zones.map((z) => z.name), zones.map((z) => z.nameEn));
      const storedZones: StoredZone[] = zones.map((z, index) => {
        const region = regionNames.length > 0 ? storedRegionOf.get(z.key) : undefined;
        const color = zoneColorOf.get(z.key);
        return {
          k: z.key,
          n: z.name,
          ...(englishNames[index] === undefined ? {} : { ne: englishNames[index] }),
          ...(region === undefined ? {} : { r: region }),
          ...differing('re', region === undefined ? undefined : storedRegionEnOf.get(z.key), region ?? ''),
          ...(color === undefined ? {} : { col: color }),
        };
      });
      const geometry: [number, string[][]][] = [];
      zones.forEach((zone, index) => {
        if (zone.polygons.length === 0) {
          geometry.push([index, []]);
          return;
        }
        geometry.push([
          index,
          zone.polygons.map((p) => [encodeRing(p.gridOuter), ...p.gridHoles.map((h) => encodeRing(h))]),
        ]);
      });
      const stored: StoredCountry = {
        v: 1,
        id,
        name,
        ...differing('nameEn', input.nameEn, name),
        zones: storedZones,
        grid: step,
        geometry,
        params,
        insets,
        ...(seas.length === 0 ? {} : { seas }),
        exclude: excludedList(zones, excluded),
        ...(seas.length === 0 || rotation === 0 ? {} : { rotation }),
        ...(regionColors === undefined ? {} : { regionColors }),
      };
      const bytes = new TextEncoder().encode(JSON.stringify(stored));
      const report: CountryReport = {
        id,
        name,
        ok: true,
        zones: zones.length,
        playable: playable.length,
        regions: regionNames.length,
        insets: insets.length,
        excluded: zones.filter((z) => excluded.has(z.key)).map((z) => ({ key: z.key, name: z.name })),
        droppedPieces,
        bytes: bytes.length,
        params,
        attempts: attempt,
        ...(seas.length === 0 ? {} : { seas: seas.length }),
      };
      return { ok: true, file: stored, bytes, report };
    }

    let changed = false;
    const errors = outcome.errors;
    const excludedBefore = excluded.size;
    const paramsBefore = JSON.stringify(params);

    if (outcome.stage === 'pixels') {
      const below = errors.filter((e): e is Extract<ImportError, { kind: 'territory-below-min-size' }> => e.kind === 'territory-below-min-size');
      if (below.length > 0) {
        const landKeys = new Set(zones.map((z) => z.key));
        // The legacy builder lowered minPieceSize to the smallest readable land piece instead of
        // growing; the same value here keeps the map's sea plan (seeds, basins, tiling) unchanged.
        for (const e of below) {
          if (e.largest >= 1 && e.largest < seaPlanMinPieceSize && landKeys.has(e.territory)) {
            seaPlanMinPieceSize = e.largest;
          }
        }
        const positive = below.filter((e) => !excluded.has(e.territory) && landKeys.has(e.territory));
        if (positive.length > 0) {
          // Growth is always reapplied from the pristine geometry to every zone that was ever
          // reported below the minimum (with its latest desired size), so retries never stack
          // blobs, lose an earlier growth, or keep holes punched by an earlier layout.
          for (const e of positive) mustGrow.add(e.territory);
          for (const key of mustGrow) if (excluded.has(key)) mustGrow.delete(key);
          const largestOf = new Map(positive.map((e) => [e.territory, e.largest]));
          for (const e of positive) {
            const previous = growDesired.get(e.territory);
            const desired =
              previous === undefined
                ? params.minPieceSize * GROW_SAFETY
                : Math.min(56, Math.max(previous * 1.1, previous * 44 / Math.max(1, e.largest)));
            growDesired.set(e.territory, desired);
          }
          zones = cloneZones(baseZones);
          rebuild();
          const views = viewsOfCuration(features, curation);
          let grew = false;
          if (views !== null) {
            const entries: GrowEntry[] = [];
            for (const zone of zones) {
              if (!mustGrow.has(zone.key)) continue;
              const view = views.get(zone.key);
              if (view === undefined) continue;
              const desired = growDesired.get(zone.key) ?? params.minPieceSize * GROW_SAFETY;
              growDesired.set(zone.key, desired);
              entries.push({ zone, view, desired });
            }
            if (entries.length > 0) {
              grew = growZonesPacked(zones, entries, step, { withinBounds: growWithinBaseFrame(views, baseZones, step) });
            }
          }
          if (grew) {
            rebuild();
          } else {
            for (const e of positive) excluded.add(e.territory);
          }
          changed = true;
        }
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
              if (key !== undefined) excluded.add(key);
            }
          }
          changed = true;
        }
      }
      if (!changed) return fail(`pixels:${errorKinds(errors).join(',')}`, errors, attempt);
    } else if (outcome.stage === 'projection') {
      const tooWide = errors.filter((e): e is Extract<ImportError, { kind: 'selection-too-wide' }> => e.kind === 'selection-too-wide');
      if (tooWide.length > 0) {
        for (const e of tooWide) excluded.add(e.unit);
        changed = true;
      }
      if (!changed && insetReplans < 2) {
        // A grown tiny-zone blob can land under a previously planned inset rectangle. Re-plan the
        // insets against the grown geometry instead of excluding the inset zone for that.
        const hints = errors as unknown as { kind: string }[];
        if (hints.some((e) => e.kind === 'inset-hides-land' || e.kind === 'inset-outside-image' || e.kind === 'empty-inset')) {
          let replanned = planInsets(zones, features, excluded, params, {
            ...(context === undefined ? {} : { context }),
            minInsetPiecePixels: 1,
            compact: false,
          });
          if (replanned.error === undefined) {
            const compacted = planInsets(zones, features, excluded, params, {
              ...(context === undefined ? {} : { context }),
              minInsetPiecePixels: 1,
            });
            if (compacted.error === undefined) replanned = compacted;
          }
          if (replanned.error === undefined && JSON.stringify(replanned.insets) !== JSON.stringify(insets)) {
            for (const key of replanned.excluded) excluded.add(key);
            insets = replanned.insets;
            insetReplans++;
            changed = true;
          }
        }
      }
      if (!changed) {
        // An inset geometry error: exclude the zones of the named inset(s) and let the next attempt re-plan.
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
        if (!changed) return fail(`projection:${errorKinds(errors).join(',')}`, errors, attempt);
      }
    } else {
      return fail(`${outcome.stage}:${errorKinds(errors).join(',')}`, errors, attempt);
    }

    const excludedChanged = excluded.size !== excludedBefore;
    if (excludedChanged) {
      const replanned = planInsets(zones, features, excluded, params, { ...(context === undefined ? {} : { context }), minInsetPiecePixels: 1 });
      if (replanned.error !== undefined) return fail(`plan:${replanned.error}`, [], attempt);
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
      if (JSON.stringify(params) !== paramsBefore) {
        // Plans depend on the frame side only, which adjustments never change; params keep their new values.
      }
    }
  }
  return fail('too-many-attempts');
}
