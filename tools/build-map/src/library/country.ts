// Spec 052 map library: turns one country's Natural Earth admin-1 zones into the compact library file,
// planning insets and really converting the result with the importer until it succeeds or a zone is excluded.
// Pure and deterministic: no file system, no clock, no randomness.

import type { Curation, Filter, InsetEntry, Params, UnitEntry } from '../importer/curation';
import { checkCuration } from '../importer/check-curation';
import { convertMap, type ImportError } from '../importer/import';
import { numberMap } from '../importer/numbering';
import { polygonsOf } from '../importer/pixels';
import type { ImportFeature } from '../importer/types';
import type { Unit } from '../importer/units';
import { buildViews } from '../importer/views';
import { rasterize } from '../core/rasterize';
import type { SourcePolygon } from '../core/types';
import { encodeRing, gridToClosedLonLat, niceStep, quantizeRing, type GridPoint, type LonLat } from './encoding';
import { bboxOf, clusterZones, dropFarPieces, type RawPolygon, type RawZone } from './zones';

/** The fixed import parameters of a library map before per-country adjustments. */
export const LIBRARY_DEFAULTS: Params = { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', exclaveReach: 1024, tiling: false };

/** Zones whose boxes are at most this many degrees apart form one cluster at the base threshold. */
const CLUSTER_DEGREES = 2;
/** Two clusters of at least two zones each merge when at most this many degrees apart (Malaysia). */
const MERGE_DEGREES = 5.5;
const MERGE_MIN_ZONES = 2;

/** One zone entry of the stored country file. */
export interface StoredZone {
  k: string;
  n: string;
  r?: string;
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
  exclude: string[];
}

export interface ExcludedZone {
  key: string;
  name: string;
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
  bytes: number;
  params: Params;
  attempts: number;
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
}

interface QPolygon {
  gridOuter: GridPoint[];
  gridHoles: GridPoint[][];
  outer: LonLat[];
  holes: LonLat[][];
}

interface WZone {
  key: string;
  name: string;
  region?: string;
  polygons: QPolygon[];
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

function featuresOf(zones: readonly WZone[]): { features: ImportFeature[]; geojson: Record<string, unknown> } {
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

function excludedList(zones: readonly WZone[], excluded: ReadonlySet<string>): string[] {
  return zones.filter((z) => excluded.has(z.key)).map((z) => z.key);
}

function makeCuration(zones: readonly WZone[], excluded: ReadonlySet<string>, params: Params, insets: InsetEntry[]): Curation {
  const playable = zones.filter((z) => !excluded.has(z.key));
  const names = uniqueFactionNames(playable.map((z) => z.name));
  const factions = playable.map((zone, i) => ({ key: zone.key, name: names[i]! }));
  const units = new Map<string, UnitEntry>();
  const curation: Curation = {
    primary: 'country.geojson',
    context: [],
    columns: { key: 'key', name: ['name'] },
    select: [],
    exclude: excludedList(zones, excluded),
    params,
    units,
    territoryNames: new Map(),
    factions,
    factionBy: { property: 'key' },
    seas: [],
    insets,
  };
  return curation;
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
}

interface PlanOutcome {
  insets: InsetEntry[];
  excluded: Set<string>;
  error?: string;
}

function selectFilter(keys: readonly string[]): Filter[] {
  return [{ property: 'key', in: [...keys] }];
}

function planInsets(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  baseExcluded: ReadonlySet<string>,
  params: Params,
): PlanOutcome {
  const excluded = new Set(baseExcluded);
  const candidates = zones.filter((z) => !excluded.has(z.key) && z.polygons.length > 0);
  if (candidates.length === 0) return { insets: [], excluded, error: 'no-zones' };

  const geo = candidates.map((z) => ({ key: z.key, polygons: z.polygons.map((p): RawPolygon => ({ outer: p.outer, holes: p.holes })) }));
  const clusters = clusterZones(geo, CLUSTER_DEGREES, { threshold: MERGE_DEGREES, minSize: MERGE_MIN_ZONES });
  if (clusters.length <= 1) return { insets: [], excluded };

  const mainKeys = new Set(clusters[0]!.indices.map((i) => geo[i]!.key));
  const mainZones = zones.filter((z) => mainKeys.has(z.key) && !excluded.has(z.key));
  if (mainZones.length === 0) return { insets: [], excluded, error: 'no-main-cluster' };

  const curation = makeCuration(zones, excluded, params, []);
  const checked = checkCuration(features, curation);
  if (!checked.ok) return { insets: [], excluded, error: 'curation-failed' };
  const unitsByKey = new Map<string, Unit>();
  for (const unit of checked.value.selection.selected) unitsByKey.set(unit.key, unit);
  const mainUnits: Unit[] = [];
  for (const zone of mainZones) {
    const unit = unitsByKey.get(zone.key);
    if (unit !== undefined) mainUnits.push(unit);
  }
  const baseViews = buildViews({ selected: mainUnits, params, insets: [] });
  if (!baseViews.ok) return { insets: [], excluded, error: 'main-view-failed' };
  const mainView = baseViews.value.main;
  const side = params.side;
  const mainPixels = rasterize(side, [{ value: 1, polygons: mainUnits.flatMap((u) => polygonsOf(mainView, u.polygons)) }]);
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
      if (mainPixels[row + x] === 1) {
        rowSum++;
        sumX += x + 0.5;
        sumY += y + 0.5;
        count++;
      }
      prefix[outRow + x + 1] = prefix[prevRow + x + 1]! + rowSum;
    }
  }
  const cx = count === 0 ? side / 2 : sumX / count;
  const cy = count === 0 ? side / 2 : sumY / count;
  const landIn = (x: number, y: number, w: number, h: number): number =>
    prefix[(y + h) * stride + x + w]! - prefix[y * stride + x + w]! - prefix[(y + h) * stride + x]! + prefix[y * stride + x]!;

  const sizeCache = new Map<string, { w: number; h: number } | null>();
  const sizeOf = (keys: readonly string[]): { w: number; h: number } | null => {
    const cacheKey = keys.join('|');
    const cached = sizeCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const groupUnits = keys.map((k) => unitsByKey.get(k)).filter((u): u is Unit => u !== undefined);
    if (groupUnits.length !== keys.length) {
      sizeCache.set(cacheKey, null);
      return null;
    }
    const built = buildViews({
      selected: [...mainUnits, ...groupUnits],
      params,
      insets: [{ select: selectFilter(keys), at: [0, 0] }],
    });
    let result: { w: number; h: number } | null = null;
    if (built.ok && built.value.insets.length === 1) {
      const rect = built.value.insets[0]!.rect;
      if (rect.w <= side && rect.h <= side) result = { w: rect.w, h: rect.h };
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
  const orderKeys = (keys: string[]): string[] => [...keys].sort((a, b) => (byKeyOrder.get(a) ?? 0) - (byKeyOrder.get(b) ?? 0));
  const sortPending = (): void => {
    pending.sort((a, b) => b.w * b.h - a.w * a.h || (byKeyOrder.get(a.keys[0]!) ?? 0) - (byKeyOrder.get(b.keys[0]!) ?? 0));
  };

  const placed: InsetPlacement[] = [];
  const findSpot = (w: number, h: number): [number, number] | null => {
    const maxX = side - w;
    const maxY = side - h;
    if (maxX < 0 || maxY < 0) return null;
    const xs: number[] = [];
    for (let x = 0; x < maxX; x += 4) xs.push(x);
    xs.push(maxX);
    const ys: number[] = [];
    for (let y = 0; y < maxY; y += 4) ys.push(y);
    ys.push(maxY);
    let best: [number, number] | null = null;
    let bestScore = Infinity;
    for (const y of ys) {
      for (const x of xs) {
        if (placed.some((p) => x < p.at[0] + p.w && p.at[0] < x + w && y < p.at[1] + p.h && p.at[1] < y + h)) continue;
        if (landIn(x, y, w, h) !== 0) continue;
        const dx = x + w / 2 - cx;
        const dy = y + h / 2 - cy;
        const score = dx * dx + dy * dy + y * 1e-6 + x * 1e-9;
        if (score < bestScore) {
          bestScore = score;
          best = [x, y];
        }
      }
    }
    return best;
  };

  for (;;) {
    if (pending.length === 0) break;
    sortPending();
    const next = pending.shift()!;
    const spot = findSpot(next.w, next.h);
    if (spot !== null) {
      placed.push({ keys: orderKeys(next.keys), w: next.w, h: next.h, at: spot });
      continue;
    }
    if (next.keys.length > 1) {
      for (const key of next.keys) {
        const single = sizeOf([key]);
        if (single === null) excluded.add(key);
        else pending.push({ keys: [key], ...single });
      }
      continue;
    }
    excluded.add(next.keys[0]!);
  }

  const insets: InsetEntry[] = placed.map((p) => ({ select: selectFilter(p.keys), at: p.at }));
  if (placed.length > 0) {
    const finalCuration = makeCuration(zones, excluded, params, insets);
    const finalChecked = checkCuration(features, finalCuration);
    if (!finalChecked.ok) return { insets: [], excluded, error: 'curation-failed' };
    const built = buildViews({ selected: finalChecked.value.selection.selected, params, insets });
    if (!built.ok) return { insets: [], excluded, error: 'views-failed' };
  }
  return { insets, excluded };
}

function landKeysByNumbering(features: readonly ImportFeature[], curation: Curation): Map<number, string> {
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
function rotateZones(zones: RawZone[]): RawZone[] {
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
  if (!(east - west > 180)) return zones;
  let shift = -(Math.atan2(sumSin, sumCos) * 180) / Math.PI;
  shift = ((shift % 360) + 360) % 360;
  const wrap = (lon: number): number => {
    let value = lon + shift;
    while (value > 180) value -= 360;
    while (value <= -180) value += 360;
    return value;
  };
  return zones.map((zone) => ({
    ...zone,
    polygons: zone.polygons.map((polygon) => ({
      outer: polygon.outer.map(([lon, lat]) => [wrap(lon), lat] as LonLat),
      holes: polygon.holes.map((hole) => hole.map(([lon, lat]) => [wrap(lon), lat] as LonLat)),
    })),
  }));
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
  const id = input.id;
  const name = input.name;
  const baseParams: Params = {
    ...LIBRARY_DEFAULTS,
    ...(options.side === undefined ? {} : { side: options.side }),
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.minPieceSize === undefined ? {} : { minPieceSize: options.minPieceSize }),
  };
  let params: Params = { ...baseParams };
  const rawZones = rotateZones([...input.zones]);
  const reportBase = (extra: Partial<CountryReport>): CountryReport => ({
    id,
    name,
    ok: false,
    zones: rawZones.length,
    playable: 0,
    regions: 0,
    insets: 0,
    excluded: [],
    bytes: 0,
    params,
    attempts: 0,
    ...extra,
  });
  if (rawZones.length < 2) return { ok: false, report: reportBase({ error: 'too-few-zones' }), errors: [] };

  // 1. Drop small pieces far from their zone's main piece, then cluster zones into the main body and outliers.
  const filtered = rawZones.map((zone) => ({ ...zone, polygons: dropFarPieces(zone.polygons).polygons }));
  const geoForCluster = filtered.map((z) => ({ polygons: z.polygons }));
  const rawClusters = clusterZones(geoForCluster, CLUSTER_DEGREES, { threshold: MERGE_DEGREES, minSize: MERGE_MIN_ZONES });
  const mainIndices = rawClusters[0]!.indices;
  const mainPolys = mainIndices.flatMap((i) => filtered[i]!.polygons);
  const mainBox = bboxOf(mainPolys);
  const span = mainBox === null ? 1 : Math.max(mainBox.east - mainBox.west, mainBox.north - mainBox.south);
  const step = niceStep(span / 4096);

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
    return { key: zone.key, name: zone.name, ...(zone.region === undefined ? {} : { region: zone.region }), polygons };
  });

  const { features, geojson } = featuresOf(zones);
  const sourceBytes = new TextEncoder().encode(JSON.stringify(geojson));

  const excluded = new Set<string>(zones.filter((z) => z.polygons.length === 0).map((z) => z.key));
  let insets: InsetEntry[] = [];
  const planned = planInsets(zones, features, excluded, params);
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
    const curation = makeCuration(zones, excluded, params, insets);
    const outcome = convertMap({
      curation,
      primary: { file: 'country.geojson', bytes: sourceBytes },
      context: [],
    });
    if (outcome.ok) {
      const playable = zones.filter((z) => !excluded.has(z.key));
      if (playable.length < 2) return fail('too-few-zones-left', [], attempt);
      const regions = validRegions(playable);
      const storedZones: StoredZone[] = zones.map((z) => ({
        k: z.key,
        n: z.name,
        ...(regions.ok && z.region !== undefined ? { r: z.region } : {}),
      }));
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
        exclude: excludedList(zones, excluded),
      };
      const bytes = new TextEncoder().encode(JSON.stringify(stored));
      const report: CountryReport = {
        id,
        name,
        ok: true,
        zones: zones.length,
        playable: playable.length,
        regions: regions.ok ? regions.names.length : 0,
        insets: insets.length,
        excluded: zones.filter((z) => excluded.has(z.key)).map((z) => ({ key: z.key, name: z.name })),
        bytes: bytes.length,
        params,
        attempts: attempt,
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
      const replanned = planInsets(zones, features, excluded, params);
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
