// Spec 052 map library: turns one country's Natural Earth admin-1 zones into the compact library file,
// planning insets and really converting the result with the importer until it succeeds or a zone is excluded.
// Pure and deterministic: no file system, no clock, no randomness.

import { isValidName } from '@mbrg/shared';
import type { Curation, Filter, InsetEntry, Params, SeaEntry, UnitEntry } from '../importer/curation';
import { checkCuration } from '../importer/check-curation';
import { convertMap, type ImportError } from '../importer/import';
import { numberMap } from '../importer/numbering';
import { polygonsOf } from '../importer/pixels';
import type { ImportFeature } from '../importer/types';
import type { Unit } from '../importer/units';
import { INSET_MARGIN_SHARE, beyondHorizon, buildViews, visiblePolygons, type View } from '../importer/views';
import { rasterize } from '../core/rasterize';
import type { SourcePolygon } from '../core/types';
import type { SourceInput } from '../importer/read-source';
import { encodeRing, gridToClosedLonLat, niceStep, quantizeRing, type GridPoint, type LonLat } from './encoding';
import { LIBRARY_CONTEXT_FILE, rotateLibraryContext } from './context';
import { assignLibraryColors, convertedTouching, type ColorFaction, type ConvertedTouching } from './colors';
import { planAutoSea, type ContextPolygons } from './sea';
import { bboxOf, cleanName, clusterZones, dropFarPieces, type DroppedPiece, type RawPolygon, type RawZone } from './zones';

/** The fixed import parameters of a library map before per-country adjustments. */
export const LIBRARY_DEFAULTS: Params = { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', exclaveReach: 1024, tiling: false };

/** Zones whose boxes are at most this many degrees apart form one cluster at the base threshold. */
const CLUSTER_DEGREES = 2;
/** Two clusters of at least two zones each merge when at most this many degrees apart (Malaysia). */
const MERGE_DEGREES = 5.5;
const MERGE_MIN_ZONES = 2;
/** Margin escalation ceiling when an inset does not fit (the importer allows up to 0.5); steps are 0.01. */
const MARGIN_MAX = 0.5;
/** At the base margin an inset may sit up to this many compass sectors (90 degrees) off its real direction. */
const SAME_SIDE_DELTA = 2;
/** Spec 052 map library: an inset is shrunk only as much as needed to fit (largest scale first), never below this. */
const INSET_SCALE_MIN = 0.1;
const INSET_SCALE_STEP = 0.01;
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
}

/** The stored country file: zones, compact geometry and the fixed part of the curation. */
export interface StoredCountry {
  v: 1;
  id: string;
  name: string;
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
  zones: readonly RawZone[];
}

export interface BuildCountryOptions {
  /** Image side; 2048 in the real library, smaller only in tests. */
  side?: number;
  margin?: number;
  minPieceSize?: number;
  /** Reviewable raw region name -> Spanish name table of this country; a used region missing here fails the country. */
  regions?: Readonly<Record<string, string>>;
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
  const names = zones.map((zone) => zone.name);
  const groups = new Map<string, number[]>();
  zones.forEach((zone, index) => {
    const list = groups.get(zone.name);
    if (list === undefined) groups.set(zone.name, [index]);
    else list.push(index);
  });
  for (const [base, indices] of groups) {
    if (indices.length < 2) continue;
    const labels = indices.map((index) => spanishType(zones[index]!.typeEn));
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
        names[index] = readableSourceName(base, sources[k]!);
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
  const seenNames = new Set<string>();
  for (const name of names) {
    if (!isValidName(name) || seenNames.has(name)) return { ok: false, duplicate: name };
    seenNames.add(name);
  }
  return { ok: true, names };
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
): PreparedConversionOutcome {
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
  });
  if (!auto.ok) return { ok: false, error: `auto-sea:${auto.error}` };
  if (auto.seeds.length === 0) return { ok: true, value: { params, curation: initial, contextInput: [], seas: [] } };
  const existingTiling = params.tiling === false || params.tiling === undefined ? { zones: new Map<string, number>() } : params.tiling;
  const seaParams: Params = {
    ...params,
    // One and a half ocean seeds per land territory keeps sea tiles large enough that facing coasts share a
    // zone (Madagascar-Mozambique, Cuba-Haití, Malta-Italy, Japan-Korea) while Iceland never reaches Germany.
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

/** Selects insets for zones far from the country's main cluster and places them without hiding main land. */
interface InsetPlacement {
  keys: string[];
  w: number;
  h: number;
  at: [number, number];
  delta: number;
  scale: number;
}

interface PlanOutcome {
  insets: InsetEntry[];
  excluded: Set<string>;
  /** Sum of compass-sector misses of the placed insets (0 when every inset sits in its real direction). */
  miss: number;
  /** Largest compass-sector difference from an inset's real direction, in 45-degree sectors (0..4). */
  worst: number;
  error?: string;
}

function selectFilter(keys: readonly string[]): Filter[] {
  return [{ property: 'key', in: [...keys] }];
}

export interface PlanInsetsOptions {
  context?: LibraryContext;
  /** Regions pick the largest land mass as main body even when another cluster has more small provinces. */
  clusterOrder?: 'count' | 'area';
  mergeMinZones?: number;
}

export function planInsets(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  baseExcluded: ReadonlySet<string>,
  params: Params,
  planOptions: PlanInsetsOptions = {},
): PlanOutcome {
  const context = planOptions.context;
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
  if (clusters.length <= 1) return { insets: [], excluded, miss: 0, worst: 0 };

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

  const sizeCache = new Map<string, { w: number; h: number } | null>();
  const planeCache = new Map<string, { width: number; height: number } | null>();
  const mainPixel = mainView.frame.side / side;
  /** Cached inset plane size (with its capped margin) at scale 1: the projection is built once per group. */
  const planeSizeOf = (keys: readonly string[]): { width: number; height: number } | null => {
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
    let result: { width: number; height: number } | null = null;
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
        const margin = Math.min(params.margin, INSET_MARGIN_SHARE) * mainView.frame.side;
        const west = minX - margin;
        const north = maxY + margin;
        result = { width: maxX + margin - west, height: north - (minY - margin) };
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
  let pending: Candidate[] = [];
  for (let c = 1; c < clusters.length; c++) {
    if (clusters[c]!.indices.every((i) => mainIndices.has(i))) continue;
    const keys = clusters[c]!.indices.map((i) => geo[i]!.key);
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

  const placed: InsetPlacement[] = [];
  const findSpot = (w: number, h: number, desired: [number, number] | null, maxDelta: number): { at: [number, number]; delta: number } | null => {
    const maxX = side - w;
    const maxY = side - h;
    if (maxX < 0 || maxY < 0) return null;
    const xs: number[] = [];
    for (let x = 0; x < maxX; x += 4) xs.push(x);
    xs.push(maxX);
    const ys: number[] = [];
    for (let y = 0; y < maxY; y += 4) ys.push(y);
    ys.push(maxY);
    const desiredSector = desired === null ? -1 : sectorOf(desired[0], desired[1]);
    let best: { at: [number, number]; delta: number } | null = null;
    let bestDelta = Infinity;
    let bestDist = Infinity;
    for (const y of ys) {
      for (const x of xs) {
        if (placed.some((p) => x < p.at[0] + p.w && p.at[0] < x + w && y < p.at[1] + p.h && p.at[1] < y + h)) continue;
        if (landIn(x, y, w, h) !== 0) continue;
        const dx = x + w / 2 - cx;
        const dy = y + h / 2 - cy;
        const sector = sectorOf(dx, dy);
        const delta = desiredSector < 0 || sector < 0 ? 0 : Math.min((sector - desiredSector + 8) % 8, (desiredSector - sector + 8) % 8);
        if (delta > maxDelta) continue;
        const dist = dx * dx + dy * dy;
        if (delta < bestDelta || (delta === bestDelta && (dist < bestDist || (dist === bestDist && (best === null || y < best.at[1] || (y === best.at[1] && x < best.at[0])))))) {
          best = { at: [x, y], delta };
          bestDelta = delta;
          bestDist = dist;
        }
      }
    }
    return best;
  };

  /** The largest shrink (never below INSET_SCALE_MIN) that lets the inset fit in its real direction. */
  const placeWithScale = (keys: readonly string[], desired: [number, number] | null): InsetPlacement | null => {
    const steps = Math.round((1 - INSET_SCALE_MIN) / INSET_SCALE_STEP);
    // Keep the real compass sector whenever any scale can; a same-side fallback is the last resort.
    const maxDeltas = desired === null ? [0] : [0, 1, SAME_SIDE_DELTA];
    for (const maxDelta of maxDeltas) {
      // A smaller rectangle always fits at least as well as a larger one, so binary-search the largest scale.
      let lo = 0;
      let hi = steps;
      let best: InsetPlacement | null = null;
      while (lo <= hi) {
        const step = (lo + hi) >> 1;
        const scale = Number((1 - step * INSET_SCALE_STEP).toFixed(2));
        const size = sizeOf(keys, scale);
        const spot = size === null ? null : findSpot(size.w, size.h, desired, maxDelta);
        if (spot === null) {
          lo = step + 1;
        } else {
          best = { keys: [...keys], w: size!.w, h: size!.h, at: spot.at, delta: spot.delta, scale };
          hi = step - 1;
        }
      }
      if (best !== null) return best;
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

  const insets: InsetEntry[] = placed.map((p) => ({
    select: selectFilter(p.keys),
    at: p.at,
    ...(p.scale === 1 ? {} : { scale: p.scale }),
  }));
  const miss = placed.reduce((n, p) => n + p.delta, 0);
  const worst = placed.reduce((n, p) => Math.max(n, p.delta), 0);
  if (placed.length > 0) {
    const finalCuration = makeCuration(zones, excluded, params, insets);
    const finalChecked = checkCuration(features, finalCuration);
    if (!finalChecked.ok) return { insets: [], excluded, miss: 0, worst: 0, error: 'curation-failed' };
    const built = buildViews({ selected: finalChecked.value.selection.selected, params, insets });
    if (!built.ok) return { insets: [], excluded, miss: 0, worst: 0, error: 'views-failed' };
  }
  return { insets, excluded, miss, worst };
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

function buildCountryCore(input: BuildCountryInput, options: BuildCountryOptions, useContext: boolean): CountryOutcome {
  const id = input.id;
  const name = input.name;
  const sourceContext = useContext ? options.context : undefined;
  const baseParams: Params = {
    ...LIBRARY_DEFAULTS,
    ...(options.side === undefined ? {} : { side: options.side }),
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.minPieceSize === undefined ? {} : { minPieceSize: options.minPieceSize }),
  };
  let params: Params = { ...baseParams };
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
  droppedPieces = droppedEntries.map((entry) => ({
    key: entry.zone.key,
    name: resolvedNames[entry.index]!,
    pieces: entry.pieces,
  }));
  const filtered = filteredBase.map((zone, index) => ({ ...zone, name: resolvedNames[index]! }));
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
  const zones: WZone[] = filtered.map((zone) => {
    const polygons: QPolygon[] = [];
    for (const polygon of zone.polygons) {
      const gridOuter = quantizeRing(polygon.outer, step);
      if (gridOuter.length === 0) continue;
      const gridHoles = polygon.holes
        .map((hole) => quantizeRing(hole, step))
        .filter((hole) => hole.length > 0);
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
      ...(zone.region === undefined ? {} : { region: zone.region }),
      polygons,
      clusterPolygons: rawByKey.get(zone.key) ?? [],
    };
  });

  const { features, geojson } = featuresOf(zones);
  const sourceBytes = new TextEncoder().encode(JSON.stringify(geojson));

  const excluded = new Set<string>(zones.filter((z) => z.polygons.length === 0).map((z) => z.key));
  let insets: InsetEntry[] = [];
  const planAt = (margin: number): PlanOutcome =>
    planInsets(zones, features, excluded, { ...params, margin }, context === undefined ? {} : { context });
  let planned = planAt(params.margin);
  const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((k) => b.has(k));
  if (planned.error === undefined && (planned.excluded.size > excluded.size || planned.worst > SAME_SIDE_DELTA)) {
    // A zone did not fit or an inset could only sit more than 90 degrees off its real direction: grow the margin
    // by steps and keep the smallest margin where everything that can fit at all fits and sits in its preferred
    // compass sector. A placement on the same general side at the base margin never raises the margin.
    const steps: number[] = [];
    const first = Math.round(params.margin * 100);
    const last = Math.round(MARGIN_MAX * 100);
    for (let c = first; c <= last; c++) steps.push(c === first ? params.margin : c / 100);
    if (steps[steps.length - 1]! < MARGIN_MAX) steps.push(MARGIN_MAX);
    const maxResult = steps.length > 1 ? planAt(steps[steps.length - 1]!) : planned;
    const optimalAtStep = (value: PlanOutcome): boolean =>
      value.error === undefined && sameSet(value.excluded, maxResult.excluded) && value.miss === maxResult.miss;
    if (maxResult.error === undefined && !optimalAtStep(planned)) {
      let lo = 0;
      let hi = steps.length - 1;
      const cache = new Map<number, PlanOutcome>([[0, planned], [hi, maxResult]]);
      const at = (i: number): PlanOutcome => {
        let value = cache.get(i);
        if (value === undefined) {
          value = planAt(steps[i]!);
          cache.set(i, value);
        }
        return value;
      };
      if (optimalAtStep(maxResult)) {
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (optimalAtStep(at(mid))) hi = mid;
          else lo = mid + 1;
        }
        planned = at(lo);
        if (lo > 0) params = { ...params, margin: steps[lo]! };
      }
    }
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

  for (let attempt = 1; attempt <= 48; attempt++) {
    const prepared = prepareLibraryConversion(features, zones, excluded, params, insets, context);
    if (!prepared.ok) return fail(prepared.error, [], attempt);
    params = prepared.value.params;
    seas = prepared.value.seas;
    const curation = prepared.value.curation;
    const outcome = convertMap({
      curation,
      primary: { file: 'country.geojson', bytes: sourceBytes },
      context: prepared.value.contextInput,
    });
    if (outcome.ok) {
      if (context !== undefined && outcome.details.bridges.length > 0) return fail(`bridges:${outcome.details.bridges.length}`, [], attempt);
      const playable = zones.filter((z) => !excluded.has(z.key));
      if (playable.length < 2) return fail('too-few-zones-left', [], attempt);
      const rawRegions = validRegions(playable);
      const storedRegionOf = new Map<string, string>();
      const regionNames: string[] = [];
      if (rawRegions.ok) {
        for (const zone of zones) {
          if (zone.region === undefined) continue;
          const translated = options.regions === undefined ? zone.region : Object.hasOwn(options.regions, zone.region) ? options.regions[zone.region] : undefined;
          if (translated === undefined) return fail(`region-not-in-table:${zone.region}`, [], attempt);
          if (!isValidName(translated)) return fail(`region-name-invalid:${zone.region}`, [], attempt);
          storedRegionOf.set(zone.key, translated);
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
      const storedZones: StoredZone[] = zones.map((z) => {
        const region = regionNames.length > 0 ? storedRegionOf.get(z.key) : undefined;
        const color = zoneColorOf.get(z.key);
        return {
          k: z.key,
          n: z.name,
          ...(region === undefined ? {} : { r: region }),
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
        const zero = below.filter((e) => e.largest === 0);
        for (const e of zero) excluded.add(e.territory);
        const positive = below.filter((e) => e.largest >= 1);
        if (positive.length > 0) {
          const newMin = Math.min(...positive.map((e) => e.largest));
          if (newMin >= 1 && newMin < params.minPieceSize) {
            params = { ...params, minPieceSize: newMin };
            changed = true;
          }
        }
        if (zero.length > 0) changed = true;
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
      const replanned = planInsets(zones, features, excluded, params, context === undefined ? {} : { context });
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
