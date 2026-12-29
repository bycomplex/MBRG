// Spec 052 map library delivery 2: region maps from the Natural Earth admin-1 source.
// A subregion file stores its provinces once (geometry + both mode plans); a whole-continent
// descriptor reuses the subregion files and plans only the countries mode. Pure and deterministic.

import { isValidName, uniqueEnglishNames } from '@mbrg/shared';
import { differing } from './english';
import type { InsetEntry, Params, SeaEntry } from '../importer/curation';
import type { ImportError, ImportFailure } from '../importer/import';
import type { ImportFeature } from '../importer/types';
import { makeView, type View } from '../importer/views';
import { project, projectionCenter } from '../core/projection';
import { encodeRing, gridToClosedLonLat, niceStep, quantizeRing, type GridPoint, type LonLat } from './encoding';
import {
  LIBRARY_DEFAULTS,
  MAX_DIRECTION_MISS,
  featuresOf,
  landKeysByNumbering,
  makeCuration,
  planInsets,
  prepareLibraryConversion,
  resolveZoneNames,
  resolveZoneNamesEn,
  widenedParams,
  type LibraryContext,
  type QPolygon,
  type WZone,
} from './country';
import { rotateLibraryContext } from './context';
import { assignLibraryColors, convertedTouching, type ColorFaction, type ConvertedTouching } from './colors';
import { contentBoxOfOutcome, convertLibraryWithCrop } from './crop';
import { convertMap, type Converted } from '../importer/import';
import { bboxOf, clusterZones, dropFarPieces, type RawZone } from './zones';
import { GROW_SAFETY, gridRingValid, growZoneGeometry, growZonesPacked, growthView, provisionalGridRing, punchNeighbours, viewsOfCuration, type GrowEntry } from './grow';

function clonePolygons(polygons: readonly QPolygon[]): QPolygon[] {
  return polygons.map((polygon) => ({
    gridOuter: polygon.gridOuter.map(([x, y]) => [x, y] as GridPoint),
    gridHoles: polygon.gridHoles.map((hole) => hole.map(([x, y]) => [x, y] as GridPoint)),
    outer: polygon.outer.map(([lon, lat]) => [lon, lat] as LonLat),
    holes: polygon.holes.map((hole) => hole.map(([lon, lat]) => [lon, lat] as LonLat)),
  }));
}

function ringAreaInView(view: View, ring: readonly (readonly [number, number])[]): number {
  let sum = 0;
  let prev: [number, number] | null = null;
  let first: [number, number] | null = null;
  for (const [lon, lat] of ring) {
    const point = view.toUV(lon, lat);
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    if (first === null) first = point;
    if (prev !== null) sum += prev[0] * point[1] - point[0] * prev[1];
    prev = point;
  }
  if (first !== null && prev !== null) sum += prev[0] * first[1] - first[0] * prev[1];
  return Math.abs(sum) / 2;
}

function zoneMainAreaInView(view: View, zone: WZone): number {
  const parts: { x0: number; y0: number; x1: number; y1: number; area: number }[] = [];
  for (const polygon of zone.polygons) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [lon, lat] of polygon.outer) {
      const [x, y] = view.toUV(lon, lat);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x0 > x1) continue;
    let area = ringAreaInView(view, polygon.outer);
    for (const hole of polygon.holes) area -= ringAreaInView(view, hole);
    parts.push({ x0, y0, x1, y1, area: Math.max(0, area) });
  }
  if (parts.length === 0) return 0;
  const parent = parts.map((_, i) => i);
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
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i]!;
      const b = parts[j]!;
      if (!(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0)) parent[find(i)] = find(j);
    }
  }
  const totals = new Map<number, number>();
  for (let i = 0; i < parts.length; i++) {
    const root = find(i);
    totals.set(root, (totals.get(root) ?? 0) + parts[i]!.area);
  }
  return Math.max(0, ...totals.values());
}

/**
 * Pre-grows every zone that is still below the minimum in its own cluster's view before insets are
 * planned. Outlying tiny islands get a local view at the main map's pixel scale (the same scale an
 * inset uses), so planning sees their readable size and keeps them instead of excluding them.
 */
function preGrowZones(zones: WZone[], step: number): Set<string> {
  const grown = new Set<string>();
  const active = zones.filter((zone) => zone.polygons.length > 0);
  if (active.length === 0) return grown;
  const geo = active.map((zone) => ({ key: zone.key, polygons: zone.clusterPolygons }));
  const clusters = clusterZones(geo, CLUSTER_DEGREES, {
    threshold: MERGE_DEGREES,
    minSize: MERGE_MIN_ZONES,
    order: 'area',
    areaMode: 'land',
  });
  const params = LIBRARY_DEFAULTS;
  const globalView = growthView(active, params);
  const clusterMembers = clusters.map((cluster) => cluster.indices.map((i) => active[i]!).filter((z) => z !== undefined));
  const mainIndices = clusters[0]?.indices ?? active.map((_, i) => i);
  const mainView = growthView(mainIndices.map((i) => active[i]!), params);
  if (mainView === null) return grown;
  const entries: GrowEntry[] = [];
  const addCluster = (indices: readonly number[], view: View, desired: number): void => {
    for (const index of indices) {
      const zone = active[index];
      if (zone === undefined) continue;
      if (zoneMainAreaInView(view, zone) >= params.minPieceSize * 0.95) continue;
      entries.push({ zone, view, desired });
    }
  };
  // Main-cluster zones are grown later by solveMode with their real conversion view (avoiding a
  // second growth when the projected polygon area understates the rasterized piece). Only outlying
  // clusters need growth before planning so their insets stay readable.
  for (let ci = 1; ci < clusters.length; ci++) {
    const indices = clusters[ci]!.indices;
    const members = clusterMembers[ci]!;
    const points: [number, number][] = [];
    for (const zone of members) {
      const rawPolys = zone.clusterPolygons.length > 0 ? zone.clusterPolygons : zone.polygons.map((p) => ({ outer: p.outer, holes: p.holes }));
      for (const polygon of rawPolys) for (const [lon, lat] of polygon.outer) points.push([lon, lat]);
    }
    if (points.length === 0) continue;
    const center = projectionCenter(points);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [lon, lat] of points) {
      const [x, y] = project(center, lon, lat);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const frameSide = (globalView ?? mainView).frame.side;
    const frame = {
      west: (minX + maxX) / 2 - frameSide / 2,
      north: (minY + maxY) / 2 + frameSide / 2,
      side: frameSide,
    };
    const view = makeView('inset', mainView.projection, center.lon0, center.lat0, frame, params.side, params.side);
    addCluster(indices, view, params.minPieceSize * 1.05);
  }
  if (entries.length === 0) return grown;
  const before = new Map(entries.map((entry) => [entry.zone.key, entry.zone.polygons.length]));
  growZonesPacked(zones, entries, step);
  for (const entry of entries) {
    if (entry.zone.polygons.length > (before.get(entry.zone.key) ?? 0)) grown.add(entry.zone.key);
  }
  return grown;
}

const CLUSTER_DEGREES = 2;
const MERGE_DEGREES = 5.5;
/** Region maps merge even single-zone clusters within 5.5 degrees (Fiji stays in the Melanesia main frame). */
const MERGE_MIN_ZONES = 1;
const MARGIN_MAX = 0.5;
const MAX_NAME_CODE_POINTS = 80;
const FAR_PART_MIN_MAIN_ZONES = 4;

export interface RegionCountry {
  id: string;
  name: string;
  nameEn?: string;
}

export interface StoredRegionZone {
  k: string;
  n: string;
  /** The English name, only where it differs from `n`. */
  ne?: string;
  c: string;
}

export interface StoredRegionMode {
  params: Params;
  insets: InsetEntry[];
  seas?: SeaEntry[];
  exclude: string[];
  omit: string[];
  leftOut: string[];
  /** One #rrggbb colour per playable faction, in mode order (absent in older files). */
  colors?: string[];
}

export interface StoredRegion {
  v: 1;
  id: string;
  name: string;
  continent: string;
  nameEn?: string;
  continentEn?: string;
  countries: { id: string; name: string; nameEn?: string }[];
  parts?: string[];
  zones?: StoredRegionZone[];
  grid?: number;
  geometry?: [number, string[][]][];
  /** Longitude rotation applied to the stored geometry and to the shared context before conversion, degrees. */
  rotation?: number;
  modes: { countries: StoredRegionMode; provinces?: StoredRegionMode };
}

export interface RegionReport {
  id: string;
  name: string;
  continent: string;
  ok: boolean;
  countries: number;
  provinces: number;
  countriesZones: number;
  provincesZones: number;
  omitted: number;
  excludedCountries: number;
  excludedProvinces: number;
  leftOut: string[];
  bytes: number;
  error?: string;
}

function nameWithSuffix(base: string, suffix: string): string {
  const room = Math.max(1, MAX_NAME_CODE_POINTS - [...suffix].length);
  return [...base].slice(0, room).join('').trimEnd() + suffix;
}

/** Repeated names across the zones take their country name in brackets, numbered when that is not enough. */
function suffixByCountry(bases: readonly string[], countryNameAt: (index: number) => string): string[] {
  const names = [...bases];
  const groups = new Map<string, number[]>();
  names.forEach((name, index) => {
    const list = groups.get(name);
    if (list === undefined) groups.set(name, [index]);
    else list.push(index);
  });
  for (const [base, indices] of groups) {
    if (indices.length < 2) continue;
    indices.forEach((index) => {
      names[index] = nameWithSuffix(base, ` (${countryNameAt(index)})`);
    });
  }
  const used = new Set<string>();
  for (let i = 0; i < names.length; i++) {
    let name = names[i]!;
    if (!isValidName(name) || used.has(name)) {
      const countryName = countryNameAt(i);
      let n = 2;
      let candidate = nameWithSuffix(name, ` (${countryName})`);
      while (used.has(candidate)) candidate = nameWithSuffix(name, ` (${countryName} ${n++})`);
      name = candidate;
    }
    used.add(name);
    names[i] = name;
  }
  return names;
}

/** Makes the names of one region unique: repeated names across countries take the country name, in each language. */
export function resolveRegionNames(
  zones: readonly RawZone[],
  countryOf: (key: string) => string | undefined,
  countryNameOf: (iso: string) => string | undefined,
  countryNameEnOf: (iso: string) => string | undefined = countryNameOf,
): RawZone[] {
  // within-country duplicates first (same rule as country maps)
  const byCountry = new Map<string, RawZone[]>();
  zones.forEach((zone) => {
    const iso = countryOf(zone.key) ?? '';
    const list = byCountry.get(iso);
    if (list === undefined) byCountry.set(iso, [zone]);
    else list.push(zone);
  });
  const resolved = new Map<string, string>();
  const resolvedEn = new Map<string, string>();
  for (const [, list] of byCountry) {
    const result = resolveZoneNames(list);
    if (!result.ok) throw new Error(`duplicate-zone-name:${result.duplicate}`);
    const english = resolveZoneNamesEn(list);
    list.forEach((zone, i) => {
      resolved.set(zone.key, result.names[i]!);
      resolvedEn.set(zone.key, english[i]!);
    });
  }
  const isoAt = (index: number): string => countryOf(zones[index]!.key) ?? '';
  const names = suffixByCountry(zones.map((zone) => resolved.get(zone.key) ?? zone.name), (i) => countryNameOf(isoAt(i)) ?? isoAt(i));
  const english = suffixByCountry(zones.map((zone) => resolvedEn.get(zone.key) ?? zone.name), (i) => countryNameEnOf(isoAt(i)) ?? isoAt(i));
  return zones.map((zone, i) => ({ ...zone, name: names[i]!, nameEn: english[i]! }));
}

/** Drops small far pieces of every zone, keeping each zone's own geometry. */
export function prepareRegionZones(countries: readonly RegionCountry[], zonesByCountry: ReadonlyMap<string, readonly RawZone[]>): { zones: RawZone[]; countryOf: Map<string, string> } {
  const countryOf = new Map<string, string>();
  const zones: RawZone[] = [];
  for (const country of countries) {
    const list = zonesByCountry.get(country.id) ?? [];
    for (const zone of list) {
      const dropped = dropFarPieces(zone.polygons).polygons;
      const key = `${country.id}:${zone.key}`;
      countryOf.set(key, country.id);
      zones.push({ ...zone, key, polygons: dropped });
    }
  }
  return { zones, countryOf };
}

/** Keys of far parts of a country left out of the countries mode: provinces outside the region main cluster of a country whose main body lies in it. */
export function omittedZoneKeys(rawZones: readonly RawZone[], countryOf: ReadonlyMap<string, string>, preserve: ReadonlySet<string> = new Set()): Set<string> {
  const clusters = clusterZones(rawZones.map((z) => ({ polygons: z.polygons })), CLUSTER_DEGREES, {
    threshold: MERGE_DEGREES,
    minSize: MERGE_MIN_ZONES,
    order: 'area',
  });
  const mainKeys = new Set<string>(clusters[0]?.indices.map((i) => rawZones[i]!.key) ?? []);
  const inMainByCountry = new Map<string, number>();
  for (const zone of rawZones) {
    if (!mainKeys.has(zone.key)) continue;
    const iso = countryOf.get(zone.key) ?? '';
    if (preserve.has(iso)) continue;
    inMainByCountry.set(iso, (inMainByCountry.get(iso) ?? 0) + 1);
  }
  const omit = new Set<string>();
  for (const zone of rawZones) {
    if (mainKeys.has(zone.key)) continue;
    const iso = countryOf.get(zone.key) ?? '';
    if (preserve.has(iso)) continue;
    if ((inMainByCountry.get(iso) ?? 0) >= FAR_PART_MIN_MAIN_ZONES) omit.add(zone.key);
  }
  return omit;
}

export function quantizeWZone(zone: RawZone, step: number): WZone {
  const polygons: QPolygon[] = [];
  for (const polygon of zone.polygons) {
    let gridOuter = quantizeRing(polygon.outer, step);
    if (!gridRingValid(gridOuter)) gridOuter = provisionalGridRing(polygon.outer, step);
    const gridHoles = polygon.holes.map((h) => quantizeRing(h, step)).filter((h) => gridRingValid(h));
    polygons.push({
      gridOuter,
      gridHoles,
      outer: gridToClosedLonLat(gridOuter, step) as LonLat[],
      holes: gridHoles.map((h) => gridToClosedLonLat(h, step) as LonLat[]),
    });
  }
  return {
    key: zone.key,
    name: zone.name,
    ...(zone.nameEn === undefined ? {} : { nameEn: zone.nameEn }),
    ...(zone.region === undefined ? {} : { region: zone.region, sourceRegion: zone.region }),
    polygons,
    clusterPolygons: zone.polygons,
  };
}

function errorKinds(errors: readonly ImportError[]): string {
  const kinds: string[] = [];
  for (const error of errors) if (!kinds.includes(error.kind)) kinds.push(error.kind);
  return kinds.join(',');
}

export interface SolveResult {
  ok: boolean;
  params: Params;
  insets: InsetEntry[];
  seas: SeaEntry[];
  excluded: Set<string>;
  attempts: number;
  error?: string;
  errors: ImportError[];
  /** Land touching and coastal flags of the successful conversion, used to assign faction colours. */
  touching?: ConvertedTouching;
}

function zoneFactions(zones: readonly WZone[]): ColorFaction[] {
  return zones.map((zone) => ({ key: zone.key, polygons: zone.polygons.map((p) => ({ outer: p.outer })) }));
}

/** Plans insets and converts with the real importer until it succeeds; adjusts min size, reach and exclusions. */
export function solveMode(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  sourceBytes: Uint8Array,
  baseExcluded: ReadonlySet<string>,
  baseParams: Params,
  context?: LibraryContext,
  readabilityLog?: Set<string>,
  keepBelowMin?: ReadonlySet<string>,
  growth?: {
    grow: (
      below: readonly { key: string; largest: number }[],
      views: ReadonlyMap<string, View>,
    ) => { features: ImportFeature[]; sourceBytes: Uint8Array } | null;
  },
): SolveResult {
  let currentFeatures = features;
  let currentSourceBytes = sourceBytes;
  const excluded = new Set(baseExcluded);
  let params: Params = { ...baseParams };
  let insets: InsetEntry[] = [];
  let seas: SeaEntry[] = [];
  const basePlanParams: Params = { ...params };
  const planAt = (margin: number) =>
    planInsets(zones, features, excluded, widenedParams(basePlanParams, margin), {
      ...(context === undefined ? {} : { context }),
      clusterOrder: 'area',
      mergeMinZones: MERGE_MIN_ZONES,
      minInsetPiecePixels: Math.max(1, params.minPieceSize),
      compact: false,
    });
  let planned = planAt(params.margin);
  if (planned.error === undefined && (!planned.complete || planned.worst > MAX_DIRECTION_MISS)) {
    const first = Math.round(basePlanParams.margin * 100);
    const last = Math.round(MARGIN_MAX * 100);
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
      clusterOrder: 'area',
      mergeMinZones: MERGE_MIN_ZONES,
      minInsetPiecePixels: Math.max(1, params.minPieceSize),
    });
    if (compacted.error === undefined) planned = compacted;
  }
  if (planned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: 0, error: planned.error, errors: [] };
  for (const key of planned.excluded) excluded.add(key);
  insets = planned.insets;
  let insetReplans = 0;
  for (let attempt = 1; attempt <= 64; attempt++) {
    const prepared = prepareLibraryConversion(currentFeatures, zones, excluded, params, insets, context);
    if (!prepared.ok) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: prepared.error, errors: [] };
    params = prepared.value.params;
    seas = prepared.value.seas;
    const curation = prepared.value.curation;
    const source = { curation, primary: { file: 'country.geojson', bytes: currentSourceBytes }, context: prepared.value.contextInput };
    const full = convertMap(source);
    let outcome: Converted | ImportFailure = full;
    if (full.ok && full.details.bridges.length === 0) {
      const cropped = convertLibraryWithCrop(source, params, contentBoxOfOutcome(full));
      if (cropped.ok) {
        outcome = cropped.outcome;
        params = cropped.params;
      } else {
        outcome = { ok: false, stage: cropped.stage, errors: cropped.errors };
      }
    }
    if (outcome.ok) {
      if (outcome.details.bridges.length === 0) {
        return {
          ok: true,
          params,
          insets,
          seas,
          excluded,
          attempts: attempt,
          errors: [],
          touching: convertedTouching(outcome),
        };
      }
      // A bridge line (FR-602) would join disconnected land across sea or other land. The map must be connected
      // through its own seas and borders instead, so the territory that needed the bridge is left out and listed.
      const keyOf = landKeysByNumbering(currentFeatures, curation);
      let removed = false;
      for (const bridge of outcome.details.bridges) {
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
        mergeMinZones: MERGE_MIN_ZONES,
        minInsetPiecePixels: Math.max(1, params.minPieceSize),
      });
      if (replanned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors: [] };
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
      continue;
    }
    let changed = false;
    const errors = outcome.errors;
    const excludedBefore = excluded.size;
    if (outcome.stage === 'pixels') {
      const below = errors.filter((e): e is Extract<ImportError, { kind: 'territory-below-min-size' }> => e.kind === 'territory-below-min-size');
      if (below.length > 0 && growth !== undefined) {
        const zoneKeys = new Set(zones.map((z) => z.key));
        const unknown = below.filter((e) => !zoneKeys.has(e.territory));
        if (unknown.length === 0) {
          const views = viewsOfCuration(currentFeatures, curation);
          if (views !== null) {
            const rebuilt = growth.grow(
              below.map((e) => ({ key: e.territory, largest: e.largest })),
              views,
            );
            if (rebuilt !== null) {
              currentFeatures = rebuilt.features;
              currentSourceBytes = rebuilt.sourceBytes;
              continue;
            }
          }
        }
      }
      if (below.length > 0) {
        // Readability rule of region maps: a land territory is kept only if its largest 4-connected piece has at
        // least params.minPieceSize pixels (default 40, about 6x6 px at 2048). Below that it is left out and listed.
        const zoneKeys = new Set(zones.map((z) => z.key));
        const unknown = below.filter((e) => !zoneKeys.has(e.territory));
        let lowered = params.minPieceSize;
        for (const e of below) {
          if (!zoneKeys.has(e.territory)) continue;
          // A region group of a country whose whole land is readable stays even when its own piece is under
          // the general threshold (Malta's Gozo or Hong Kong's Kowloon); everything else below still leaves.
          if (keepBelowMin?.has(e.territory) && e.largest >= 1) {
            if (e.largest < lowered) lowered = e.largest;
          } else {
            excluded.add(e.territory);
            readabilityLog?.add(e.territory);
          }
        }
        if (unknown.length > 0) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `pixels:${errorKinds(unknown)}`, errors: unknown };
        if (lowered < params.minPieceSize) params = { ...params, minPieceSize: lowered };
        changed = true;
      }
      const unreachable = errors.filter((e): e is Extract<ImportError, { kind: 'unreachable-exclave' }> => e.kind === 'unreachable-exclave');
      if (unreachable.length > 0) {
        if (params.exclaveReach === undefined || params.exclaveReach < 1024) {
          params = { ...params, exclaveReach: 1024 };
          changed = true;
        } else {
          const keyOf = landKeysByNumbering(currentFeatures, curation);
          for (const e of unreachable) {
            for (const idValue of e.territories) {
              const key = keyOf.get(idValue);
              if (key !== undefined) excluded.add(key);
            }
          }
          changed = true;
        }
      }
      if (!changed) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `pixels:${errorKinds(errors)}`, errors };
    } else if (outcome.stage === 'projection') {
      const tooWide = errors.filter((e): e is Extract<ImportError, { kind: 'selection-too-wide' }> => e.kind === 'selection-too-wide');
      if (tooWide.length > 0) {
        for (const e of tooWide) excluded.add(e.unit);
        changed = true;
      }
      if (!changed && insetReplans < 2) {
        const hints = errors as unknown as { kind: string }[];
        if (hints.some((e) => e.kind === 'inset-hides-land' || e.kind === 'inset-outside-image' || e.kind === 'empty-inset')) {
          const replanned = planInsets(zones, currentFeatures, excluded, params, {
            ...(context === undefined ? {} : { context }),
            clusterOrder: 'area',
            mergeMinZones: MERGE_MIN_ZONES,
            minInsetPiecePixels: Math.max(1, params.minPieceSize),
          });
          if (replanned.error === undefined && JSON.stringify(replanned.insets) !== JSON.stringify(insets)) {
            for (const key of replanned.excluded) excluded.add(key);
            insets = replanned.insets;
            insetReplans++;
            changed = true;
          }
        }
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
      // Readability exclusions can leave a few readable pieces of a country isolated inside grey other land;
      // without a sea contact they would need a bridge line, so those pieces are left out too and listed.
      const keyOf = landKeysByNumbering(currentFeatures, curation);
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
    const excludedChanged = excluded.size !== excludedBefore;
    if (excludedChanged) {
      const replanned = planInsets(zones, features, excluded, params, {
        ...(context === undefined ? {} : { context }),
        clusterOrder: 'area',
        mergeMinZones: MERGE_MIN_ZONES,
        minInsetPiecePixels: Math.max(1, params.minPieceSize),
      });
      if (replanned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors };
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
    }
  }
  return { ok: false, params, insets, seas, excluded, attempts: 64, error: 'too-many-attempts', errors: [] };
}

export interface ProvinceGroupsTable {
  v: number;
  /** Spanish/common player-facing names for Natural Earth `region` values, by country ISO. */
  nameTranslations: Record<string, Record<string, string>>;
  /** Explicit reviewed assignment for provinces missing the `region` attribute, by country ISO then raw zone key. */
  missingRegions: Record<string, Record<string, string>>;
}

export interface SubregionBuildInput {
  id: string;
  name: string;
  continent: string;
  countries: readonly RegionCountry[];
  /** Prepared, rotated raw zones of this subregion (keys prefixed with the country id). */
  rawZones: readonly RawZone[];
  countryOf: ReadonlyMap<string, string>;
  step: number;
  context?: LibraryContext;
  /** Longitude rotation used for the prepared zones, degrees (absent: none). */
  rotation?: number;
  /** ISO codes intentionally left out of the mode plans (reviewed table). */
  excludedCountries?: ReadonlySet<string>;
  /** Reviewed province grouping names and explicit gap assignments. */
  provinceGroups?: ProvinceGroupsTable;
  /** Spanish names of dependent territories (not countries of this map) for grouping their provinces. */
  dependencyNames?: ReadonlyMap<string, string>;
  dependencyNamesEn?: ReadonlyMap<string, string>;
  nameEn?: string;
  continentEn?: string;
  /** English names of the grouped provinces, like `provinceGroups.nameTranslations`. */
  provinceGroupsEn?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface SubregionBuildOutcome {
  stored: StoredRegion;
  bytes: Uint8Array;
  report: RegionReport;
  /** Quantized province zones, reused for the continent plan. */
  wzones: WZone[];
}

function storedMode(result: SolveResult, zones: readonly WZone[], excluded: ReadonlySet<string>, omit: ReadonlySet<string>, extraLeftOut: readonly string[], colors: readonly string[] = []): StoredRegionMode {
  const nameOf = new Map(zones.map((z) => [z.key, z.name]));
  const leftOut = new Set<string>(extraLeftOut);
  for (const key of excluded) {
    const name = nameOf.get(key);
    if (name !== undefined) leftOut.add(name);
    else leftOut.add(key);
  }
  return {
    params: result.params,
    insets: result.insets,
    ...(result.seas.length === 0 ? {} : { seas: result.seas }),
    exclude: [...excluded],
    omit: [...omit],
    leftOut: [...leftOut],
    ...(colors.length === 0 ? {} : { colors: [...colors] }),
  };
}

/** Share of unreadable provinces from which a country groups its provinces by Natural Earth region. */
export const UNREADABLE_GROUP_SHARE = 0.14;

function rawKeyOf(zoneKey: string, iso: string): string {
  const prefix = `${iso}:`;
  return zoneKey.startsWith(prefix) ? zoneKey.slice(prefix.length) : zoneKey;
}

function zoneBBox(zone: WZone): { west: number; south: number; east: number; north: number } | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const polygon of zone.polygons) {
    for (const [lon, lat] of polygon.outer) {
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  return west > east ? null : { west, south, east, north };
}

function boxGap(a: { west: number; south: number; east: number; north: number }, b: { west: number; south: number; east: number; north: number }): number {
  const dx = a.east < b.west ? b.west - a.east : b.east < a.west ? a.west - b.east : 0;
  const dy = a.north < b.south ? b.south - a.north : b.north < a.south ? a.south - b.north : 0;
  return Math.hypot(dx, dy);
}

/** Zone edge keys (undirected grid edges) and lengths in grid units. */
function zoneEdges(zone: WZone, edges: Map<string, number>, visit: (key: string, length: number) => void): void {
  const addRing = (ring: readonly [number, number][]): void => {
    const n = ring.length;
    if (n < 2) return;
    for (let i = 0; i < n; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % n]!;
      const ka = `${a[0]},${a[1]}`;
      const kb = `${b[0]},${b[1]}`;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      let len = edges.get(key);
      if (len === undefined) {
        len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        edges.set(key, len);
      }
      visit(key, len);
    }
  };
  for (const polygon of zone.polygons) {
    addRing(polygon.gridOuter.map(([x, y]) => [x, y] as [number, number]));
    for (const hole of polygon.gridHoles) addRing(hole.map(([x, y]) => [x, y] as [number, number]));
  }
}

function makeZoneNamesUnique(
  zones: WZone[],
  countryOf: ReadonlyMap<string, string>,
  countryNameOf: ReadonlyMap<string, string>,
  countryNameEnOf: ReadonlyMap<string, string>,
): WZone[] {
  const isoAt = (index: number): string => countryOf.get(zones[index]!.key) ?? '';
  const names = suffixByCountry(zones.map((z) => z.name), (i) => countryNameOf.get(isoAt(i)) ?? isoAt(i));
  const english = suffixByCountry(zones.map((z) => z.nameEn ?? z.name), (i) => countryNameEnOf.get(isoAt(i)) ?? isoAt(i));
  return zones.map((zone, i) => (zone.name === names[i] && zone.nameEn === english[i] ? zone : { ...zone, name: names[i]!, nameEn: english[i]! }));
}

/**
 * Replaces unreadable province zones so no selected country keeps a hole:
 * a) a country with at least 14% unreadable provinces and a complete Natural Earth `region` attribute
 *    (or explicit reviewed gap assignments) groups all its provinces by region;
 * b) any other unreadable province joins the readable same-country neighbour with the longest shared border,
 *    or the nearest same-country readable neighbour when it is an island;
 * c) a country with no readable province becomes one territory with the country name if the whole country is
 *    readable, or is excluded as a whole country (key added to `provinceExcluded`).
 */
function transformUnreadableProvinces(
  zones: WZone[],
  unreadable: ReadonlySet<string>,
  input: SubregionBuildInput,
  activeExcluded: ReadonlySet<string>,
  groupedCountries: Set<string>,
  groupedZoneKeys: Set<string>,
  provinceExcluded: Set<string>,
): WZone[] {
  const countryOf = input.countryOf;
  const countryNameOf = new Map<string, string>(input.dependencyNames ?? []);
  for (const country of input.countries) countryNameOf.set(country.id, country.name);
  const countryNameEnOf = new Map<string, string>(input.dependencyNamesEn ?? []);
  for (const country of input.countries) countryNameEnOf.set(country.id, country.nameEn ?? country.name);
  const table = input.provinceGroups;
  const byCountry = new Map<string, WZone[]>();
  for (const zone of zones) {
    // Dependent territories attached to a sovereign group their own provinces instead of mixing with the sovereign's.
    const colon = zone.key.indexOf(':');
    const iso = colon > 0 ? zone.key.slice(0, colon) : countryOf.get(zone.key) ?? '';
    const list = byCountry.get(iso);
    if (list === undefined) byCountry.set(iso, [zone]);
    else list.push(zone);
  }
  const consumed = new Set<string>();
  const replacements = new Map<string, WZone>();
  const record = (anchor: string, consumedKeys: readonly string[], final: WZone): void => {
    for (const key of consumedKeys) consumed.add(key);
    replacements.set(anchor, final);
  };
  for (const [iso, list] of byCountry) {
    const active = list.filter((z) => !activeExcluded.has(z.key));
    const unreadableHere = active.filter((z) => unreadable.has(z.key));
    if (unreadableHere.length === 0) continue;
    const readable = active.filter((z) => !unreadable.has(z.key));

    // a) Group the whole country by Natural Earth region when enough provinces are unreadable and regions are complete.
    if (!groupedCountries.has(iso) && active.length > 0 && unreadableHere.length / active.length >= UNREADABLE_GROUP_SHARE && table !== undefined) {
      const rawRegion = new Map<string, string>();
      let complete = true;
      for (const zone of active) {
        const rawKey = rawKeyOf(zone.key, iso);
        const region = zone.sourceRegion ?? table.missingRegions[iso]?.[rawKey];
        if (region === undefined || region === '') {
          complete = false;
          break;
        }
        rawRegion.set(zone.key, region);
      }
      if (complete) {
        groupedCountries.add(iso);
        const byRegion = new Map<string, WZone[]>();
        for (const zone of active) {
          const region = rawRegion.get(zone.key)!;
          const members = byRegion.get(region);
          if (members === undefined) byRegion.set(region, [zone]);
          else members.push(zone);
        }
        for (const [region, members] of byRegion) {
          const anchor = members[0]!.key;
          groupedZoneKeys.add(anchor);
          const translated = byRegion.size === 1 ? countryNameOf.get(iso) ?? region : table.nameTranslations[iso]?.[region] ?? region;
          const translatedEn = byRegion.size === 1 ? countryNameEnOf.get(iso) ?? region : input.provinceGroupsEn?.[iso]?.[region] ?? region;
          record(anchor, members.map((z) => z.key), {
            key: anchor,
            name: translated,
            nameEn: translatedEn,
            polygons: members.flatMap((z) => z.polygons),
            clusterPolygons: members.flatMap((z) => z.clusterPolygons),
          });
        }
        continue;
      }
    }

    // c) No readable province in the country: one country territory, or whole country out when already single.
    if (readable.length === 0) {
      if (active.length === 1) {
        provinceExcluded.add(active[0]!.key);
        continue;
      }
      const anchor = active[0]!.key;
      const name = countryNameOf.get(iso) ?? active[0]!.name;
      record(anchor, active.map((z) => z.key), {
        key: anchor,
        name,
        nameEn: countryNameEnOf.get(iso) ?? active[0]!.nameEn ?? name,
        polygons: active.flatMap((z) => z.polygons),
        clusterPolygons: active.flatMap((z) => z.clusterPolygons),
      });
      continue;
    }

    // b) Merge each unreadable province into the readable same-country neighbour with the longest shared border,
    //    or the nearest readable one for an island.
    const edgeLengths = new Map<string, number>();
    const readableEdges = new Map<string, number[]>();
    readable.forEach((zone, index) => {
      const seen = new Set<string>();
      zoneEdges(zone, edgeLengths, (key, length) => {
        if (seen.has(key)) return;
        seen.add(key);
        const owners = readableEdges.get(key);
        if (owners === undefined) readableEdges.set(key, [index]);
        else owners.push(index);
      });
    });
    const readableBoxes = readable.map((zone) => zoneBBox(zone));
    const edgeLength = (zone: WZone, key: string): number => edgeLengths.get(key) ?? 0;
    const assigned = new Map<number, { zone: WZone; bordered: boolean }[]>();
    for (const zone of unreadableHere) {
      const border = new Float64Array(readable.length);
      const seen = new Set<string>();
      zoneEdges(zone, edgeLengths, (key) => {
        if (seen.has(key)) return;
        seen.add(key);
        const owners = readableEdges.get(key);
        if (owners === undefined) return;
        const length = edgeLength(zone, key);
        for (const owner of owners) border[owner] = border[owner]! + length;
      });
      let best = -1;
      let bestBorder = 0;
      for (let i = 0; i < readable.length; i++) {
        if (border[i]! > bestBorder) {
          bestBorder = border[i]!;
          best = i;
        }
      }
      if (best < 0) {
        const box = zoneBBox(zone);
        let bestGap = Infinity;
        for (let i = 0; i < readable.length; i++) {
          const other = readableBoxes[i];
          const gap = box === null || other === undefined || other === null ? Infinity : boxGap(box, other);
          if (gap < bestGap) {
            bestGap = gap;
            best = i;
          }
        }
      }
      if (best < 0) best = 0;
      const list = assigned.get(best);
      if (list === undefined) assigned.set(best, [{ zone, bordered: bestBorder > 0 }]);
      else list.push({ zone, bordered: bestBorder > 0 });
    }
    for (const [targetIndex, sources] of assigned) {
      const target = readable[targetIndex]!;
      // A land neighbour's polygons fill the shared-border hole. An unreadable island has no shared border and
      // every island piece is below minPieceSize, so cleanup would drop its pixels anyway: keep its name in the
      // nearest same-country territory and do not stretch that territory (or its frame) across an ocean.
      const bordered = sources.filter((source) => source.bordered).map((source) => source.zone);
      // When a grouped country collapses to one territory (Malta: Gozo and the south-east below readability),
      // name that territory after the country itself rather than an arbitrary surviving region.
      const collapsed = groupedCountries.has(iso) && readable.length === 1 && sources.length === unreadableHere.length;
      const collapseName = collapsed ? countryNameOf.get(iso) : undefined;
      record(target.key, [target.key, ...sources.map((source) => source.zone.key)], {
        ...target,
        ...(collapseName === undefined ? {} : { name: collapseName, nameEn: countryNameEnOf.get(iso) ?? collapseName }),
        polygons: bordered.length === 0 ? target.polygons : [...target.polygons, ...bordered.flatMap((z) => z.polygons)],
        clusterPolygons: target.clusterPolygons,
      });
    }
  }
  if (consumed.size === 0) return zones;
  const out: WZone[] = [];
  for (const zone of zones) {
    if (!consumed.has(zone.key)) {
      out.push(zone);
      continue;
    }
    const replacement = replacements.get(zone.key);
    if (replacement !== undefined) out.push(replacement);
  }
  return makeZoneNamesUnique(out, countryOf, countryNameOf, countryNameEnOf);
}

/** Builds one subregion file: provinces once, plus the plans of both modes (countries and provinces). */
export function buildRegionSubregion(input: SubregionBuildInput): SubregionBuildOutcome {
  const rotation = input.rotation ?? 0;
  const context = input.context === undefined ? undefined : rotateLibraryContext(input.context, rotation);
  const excludedCountries = input.excludedCountries ?? new Set<string>();
  let zones = input.rawZones.map((z) => quantizeWZone(z, input.step));
  const baseExcluded = new Set(
    zones.filter((z) => excludedCountries.has(input.countryOf.get(z.key) ?? '')).map((z) => z.key),
  );
  // Dependent territories attached to a sovereign take part in the map frame but not in its province
  // grouping or merging: they survive as their own zones and grow like any other tiny zone.
  const attachedKeys = new Set(
    zones
      .filter((z) => {
        const colon = z.key.indexOf(':');
        return colon > 0 && (input.countryOf.get(z.key) ?? z.key.slice(0, colon)) !== z.key.slice(0, colon);
      })
      .map((z) => z.key),
  );

  // Provinces mode: every readable province, region group or merged province is a zone and a faction.
  // Unreadable provinces (including zones whose quantized geometry vanished) are transformed (grouped by region,
  // merged into their longest-border neighbour, or merged into their whole country) until no hole remains.
  const provinceExcluded = new Set<string>();
  const groupedCountries = new Set<string>();
  const groupedZoneKeys = new Set<string>();
  let provincesResult: SolveResult | undefined;
  for (let pass = 0; pass < 16; pass++) {
    const inactive = new Set([...baseExcluded, ...provinceExcluded]);
    const zeroPoly = new Set<string>();
    for (const zone of zones) if (zone.polygons.length === 0 && !inactive.has(zone.key)) zeroPoly.add(zone.key);
    const solveExcluded = new Set([...inactive, ...zeroPoly]);
    const built = featuresOf(zones);
    const sourceBytes = new TextEncoder().encode(JSON.stringify(built.geojson));
    const readability = new Set<string>();
    const result = solveMode(zones, built.features, sourceBytes, solveExcluded, LIBRARY_DEFAULTS, context, readability, groupedZoneKeys);
    if (!result.ok) {
      const report: RegionReport = {
        id: input.id, name: input.name, continent: input.continent, ok: false,
        countries: input.countries.length, provinces: zones.length, countriesZones: 0, provincesZones: 0,
        omitted: 0, excludedCountries: 0, excludedProvinces: 0, leftOut: [], bytes: 0,
        error: `provinces:${result.error ?? 'unknown'}`,
      };
      return { stored: {} as StoredRegion, bytes: new Uint8Array(), report, wzones: zones };
    }
    // A dependent territory that is a single zone is kept for growth rather than merged or excluded.
    const attachedCounts = new Map<string, number>();
    for (const zone of zones) {
      if (!attachedKeys.has(zone.key)) continue;
      const own = zone.key.slice(0, zone.key.indexOf(':'));
      attachedCounts.set(own, (attachedCounts.get(own) ?? 0) + 1);
    }
    const growOnly = new Set<string>();
    for (const zone of zones) {
      if (attachedKeys.has(zone.key) && attachedCounts.get(zone.key.slice(0, zone.key.indexOf(':'))) === 1) growOnly.add(zone.key);
    }
    const unreadable = new Set<string>([...readability, ...zeroPoly]);
    for (const key of result.excluded) if (!solveExcluded.has(key) && !readability.has(key)) unreadable.add(key);
    for (const key of growOnly) unreadable.delete(key);
    if (unreadable.size === 0) {
      provincesResult = result;
      break;
    }
    const beforeKeys = zones.map((z) => z.key).join('|');
    const beforeExcluded = provinceExcluded.size;
    zones = transformUnreadableProvinces(zones, unreadable, input, inactive, groupedCountries, groupedZoneKeys, provinceExcluded);
    if (zones.map((z) => z.key).join('|') === beforeKeys && provinceExcluded.size === beforeExcluded) {
      const report: RegionReport = {
        id: input.id, name: input.name, continent: input.continent, ok: false,
        countries: input.countries.length, provinces: zones.length, countriesZones: 0, provincesZones: 0,
        omitted: 0, excludedCountries: 0, excludedProvinces: 0, leftOut: [], bytes: 0,
        error: `provinces:readability-no-progress`,
      };
      return { stored: {} as StoredRegion, bytes: new Uint8Array(), report, wzones: zones };
    }
  }
  if (provincesResult === undefined) {
    const report: RegionReport = {
      id: input.id, name: input.name, continent: input.continent, ok: false,
      countries: input.countries.length, provinces: zones.length, countriesZones: 0, provincesZones: 0,
      omitted: 0, excludedCountries: 0, excludedProvinces: 0, leftOut: [], bytes: 0,
      error: 'provinces:readability-too-many-passes',
    };
    return { stored: {} as StoredRegion, bytes: new Uint8Array(), report, wzones: zones };
  }
  // Grow every zone that survives the readability grouping and is still too small in this map,
  // instead of leaving it out: the stored geometry is enlarged and its grown outline is cut out
  // of the neighbouring zones.
  const finalBase = new Set(zones.filter((z) => baseExcluded.has(z.key)).map((z) => z.key));
  const candidateZones = zones.filter((z) => !finalBase.has(z.key));
  preGrowZones(candidateZones, input.step);
  const rebuildZones = (): { features: ImportFeature[]; sourceBytes: Uint8Array } => {
    const built = featuresOf(zones);
    return { features: built.features, sourceBytes: new TextEncoder().encode(JSON.stringify(built.geojson)) };
  };
  let finalBuilt = rebuildZones();
  const baseProvincePolygons = new Map(zones.map((z) => [z.key, clonePolygons(z.polygons)]));
  const growDesired = new Map<string, number>();
  const mustGrow = new Set<string>();
  const targetDesired = LIBRARY_DEFAULTS.minPieceSize * GROW_SAFETY;
  const growth = {
    grow: (below: readonly { key: string; largest: number }[], views: ReadonlyMap<string, View>) => {
      const zoneOf = new Map(candidateZones.map((z) => [z.key, z]));
      let any = false;
      for (const item of below) {
        const zone = zoneOf.get(item.key);
        if (zone === undefined || !views.has(item.key)) continue;
        mustGrow.add(item.key);
        const previous = growDesired.get(item.key);
        const desired =
          previous === undefined
            ? targetDesired
            : Math.min(56, Math.max(previous * 1.1, previous * 44 / Math.max(1, item.largest)));
        growDesired.set(item.key, desired);
        any = true;
      }
      if (!any || mustGrow.size === 0) return null;
      // Always rebuild growth from the pristine province geometry so retries neither stack blobs nor
      // keep holes punched by a previous layout; every zone that ever fell below keeps its blob.
      for (const zone of zones) {
        const base = baseProvincePolygons.get(zone.key);
        if (base !== undefined) zone.polygons = clonePolygons(base);
      }
      const entries: GrowEntry[] = [];
      for (const key of mustGrow) {
        const zone = zoneOf.get(key);
        const view = views.get(key);
        if (zone === undefined || view === undefined) continue;
        entries.push({ zone, view, desired: growDesired.get(key) ?? targetDesired });
      }
      if (entries.length === 0) return null;
      if (!growZonesPacked(zones, entries, input.step)) return null;
      return rebuildZones();
    },
  };
  const provincesFinal = solveMode(zones, finalBuilt.features, finalBuilt.sourceBytes, finalBase, LIBRARY_DEFAULTS, context, undefined, undefined, growth);
  if (!provincesFinal.ok) {
    const report: RegionReport = {
      id: input.id, name: input.name, continent: input.continent, ok: false,
      countries: input.countries.length, provinces: zones.length, countriesZones: 0, provincesZones: 0,
      omitted: 0, excludedCountries: 0, excludedProvinces: 0, leftOut: [], bytes: 0,
      error: `provinces:${provincesFinal.error ?? 'unknown'}`,
    };
    return { stored: {} as StoredRegion, bytes: new Uint8Array(), report, wzones: zones };
  }
  provincesResult = provincesFinal;
  finalBuilt = rebuildZones();
  const emptyTouch: ConvertedTouching = { landPairs: [], coastal: new Set() };
  const provincePlayable = zones.filter((z) => !provincesResult.excluded.has(z.key));
  const provinceColors = assignLibraryColors(zoneFactions(provincePlayable), provincesResult.touching ?? emptyTouch).colors;

  // Countries mode: one merged zone per country; far parts of a country with a main body are left out and listed.
  const omitKeys = omittedZoneKeys(zones.map((z) => ({ key: z.key, name: z.name, polygons: z.clusterPolygons })), input.countryOf);
  const nameOfZone = new Map(zones.map((z) => [z.key, z.name]));
  const sourceNameOf = new Map(input.rawZones.map((z) => [z.key, z.name]));
  const countryName = new Map(input.countries.map((c) => [c.id, c.name]));
  const extraLeftOut: string[] = [];
  for (const key of [...omitKeys].sort()) {
    const iso = input.countryOf.get(key) ?? '';
    const zn = sourceNameOf.get(key) ?? nameOfZone.get(key) ?? key;
    const cn = countryName.get(iso) ?? iso;
    extraLeftOut.push(`${zn} (${cn})`);
  }
  const merged: WZone[] = [];
  for (const country of input.countries) {
    const own = zones.filter((z) => input.countryOf.get(z.key) === country.id && !omitKeys.has(z.key));
    if (own.length === 0) continue;
    merged.push({
      key: country.id,
      name: country.name,
      ...(country.nameEn === undefined ? {} : { nameEn: country.nameEn }),
      polygons: own.flatMap((z) => z.polygons),
      clusterPolygons: own.flatMap((z) => z.clusterPolygons),
    });
  }
  const mergedFeatures = featuresOf(merged);
  const mergedSource = new TextEncoder().encode(JSON.stringify(mergedFeatures.geojson));
  const mergedBaseExcluded = new Set(
    merged.filter((z) => z.polygons.length === 0 || excludedCountries.has(z.key)).map((z) => z.key),
  );
  const countriesResult = solveMode(merged, mergedFeatures.features, mergedSource, mergedBaseExcluded, LIBRARY_DEFAULTS, context);
  if (!countriesResult.ok) {
    const report: RegionReport = {
      id: input.id, name: input.name, continent: input.continent, ok: false,
      countries: input.countries.length, provinces: zones.length, countriesZones: 0, provincesZones: 0,
      omitted: omitKeys.size, excludedCountries: 0, excludedProvinces: 0, leftOut: extraLeftOut, bytes: 0,
      error: `countries:${countriesResult.error ?? 'unknown'}`,
    };
    return { stored: {} as StoredRegion, bytes: new Uint8Array(), report, wzones: zones };
  }

  const countryPlayable = merged.filter((z) => !countriesResult.excluded.has(z.key));
  const countryColors = assignLibraryColors(zoneFactions(countryPlayable), countriesResult.touching ?? emptyTouch).colors;
  const englishNames = uniqueEnglishNames(zones.map((z) => z.name), zones.map((z) => z.nameEn));
  const storedZones: StoredRegionZone[] = zones.map((z, index) => ({
    k: z.key,
    n: z.name,
    ...(englishNames[index] === undefined ? {} : { ne: englishNames[index] }),
    c: input.countryOf.get(z.key) ?? '',
  }));
  const geometry: [number, string[][]][] = zones.map((zone, index) => [
    index,
    zone.polygons.length === 0
      ? []
      : zone.polygons.map((p) => [encodeRing(p.gridOuter), ...p.gridHoles.map((h) => encodeRing(h))]),
  ]);
  const stored: StoredRegion = {
    v: 1,
    id: input.id,
    name: input.name,
    continent: input.continent,
    ...differing('nameEn', input.nameEn, input.name),
    ...differing('continentEn', input.continentEn, input.continent),
    countries: input.countries.map((c) => ({ id: c.id, name: c.name, ...differing('nameEn', c.nameEn, c.name) })),
    zones: storedZones,
    grid: input.step,
    geometry,
    ...(rotation === 0 ? {} : { rotation }),
    modes: {
      countries: storedMode(countriesResult, merged, countriesResult.excluded, omitKeys, extraLeftOut, countryColors),
      provinces: storedMode(provincesResult, zones, provincesResult.excluded, new Set(), [], provinceColors),
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(stored));
  const countriesZoneCount = merged.length - countriesResult.excluded.size;
  const provincesZoneCount = zones.length - provincesResult.excluded.size;
  const leftOut = new Set<string>([...stored.modes.countries.leftOut, ...(stored.modes.provinces?.leftOut ?? [])]);
  const report: RegionReport = {
    id: input.id, name: input.name, continent: input.continent, ok: true,
    countries: input.countries.length,
    provinces: zones.length,
    countriesZones: countriesZoneCount,
    provincesZones: provincesZoneCount,
    omitted: omitKeys.size,
    excludedCountries: countriesResult.excluded.size,
    excludedProvinces: provincesResult.excluded.size,
    leftOut: [...leftOut],
    bytes: bytes.length,
  };
  return { stored, bytes, report, wzones: zones };
}

export interface ContinentBuildInput {
  id: string;
  name: string;
  continent: string;
  countries: readonly RegionCountry[];
  parts: readonly string[];
  /** Quantized province zones of every subregion of the continent (plus optional extra countries). */
  wzones: readonly WZone[];
  countryOf: ReadonlyMap<string, string>;
  omitKeys: ReadonlySet<string>;
  /** Countries only in the whole continent (Russia in Asia): their zones are stored in the descriptor. */
  extraCountryIds?: ReadonlySet<string>;
  /** Additional zone keys stored in the descriptor (deferred dependencies such as Gibraltar in Europe). */
  extraZoneKeys?: ReadonlySet<string>;
  grid?: number;
  context?: LibraryContext;
  /** Longitude rotation used for the zones, degrees (absent: none). */
  rotation?: number;
  /** ISO codes intentionally left out (reviewed table). */
  excludedCountries?: ReadonlySet<string>;
  provinceGroups?: ProvinceGroupsTable;
  /** Original names of the continent's zones before subregion transformations (for omitted far-part names). */
  sourceNames?: ReadonlyMap<string, string>;
  nameEn?: string;
  continentEn?: string;
}

/** Builds a whole-continent descriptor (countries mode only), reusing the subregion files. */
export function buildRegionContinent(input: ContinentBuildInput): { stored: StoredRegion; bytes: Uint8Array; report: RegionReport } {
  const rotation = input.rotation ?? 0;
  const context = input.context === undefined ? undefined : rotateLibraryContext(input.context, rotation);
  const excludedCountries = input.excludedCountries ?? new Set<string>();
  const baseCountries = input.countries;
  const omitKeys = input.omitKeys;
  const nameOf = new Map(input.wzones.map((z) => [z.key, z.name]));
  const grid = input.grid ?? 0.01;
  const extraCountryIds = input.extraCountryIds ?? new Set<string>();
  const extraStoreKeys = input.extraZoneKeys ?? new Set<string>();
  const buildMerged = (zoneList: readonly WZone[], countriesList: readonly RegionCountry[]): WZone[] => {
    const out: WZone[] = [];
    for (const country of countriesList) {
      const own = zoneList.filter((z) => input.countryOf.get(z.key) === country.id && !omitKeys.has(z.key));
      if (own.length === 0) continue;
      out.push({
        key: country.id,
        name: country.name,
        ...(country.nameEn === undefined ? {} : { nameEn: country.nameEn }),
        polygons: own.flatMap((z) => z.polygons.map((p) => ({
          gridOuter: p.gridOuter.map(([x, y]) => [x, y] as GridPoint),
          gridHoles: p.gridHoles.map((h) => h.map(([x, y]) => [x, y] as GridPoint)),
          outer: p.outer.map(([lon, lat]) => [lon, lat] as LonLat),
          holes: p.holes.map((h) => h.map(([lon, lat]) => [lon, lat] as LonLat)),
        }))),
        clusterPolygons: own.flatMap((z) => z.clusterPolygons),
      });
    }
    return out;
  };
  const deferredExtraKeys = [...extraStoreKeys].filter((key) => {
    const country = input.countryOf.get(key) ?? '';
    return !extraCountryIds.has(country);
  });
  let merged = buildMerged(input.wzones, baseCountries);
  const predictedView = growthView(merged, LIBRARY_DEFAULTS);
  if (predictedView !== null) {
    const deferredZones = input.wzones.filter((z) => deferredExtraKeys.includes(z.key));
    for (const zone of deferredZones) {
      const result = growZoneGeometry(zone, predictedView, LIBRARY_DEFAULTS.minPieceSize, grid, { onlyBelow: true, others: deferredZones });
      if (result.grew) punchNeighbours(deferredZones, zone, result.outlines, grid);
    }
  }
  merged = buildMerged(input.wzones, baseCountries);
  const preGrownCountries = preGrowZones(merged, grid);
  const baseMergedPolygons = new Map(merged.map((z) => [z.key, clonePolygons(z.polygons)]));
  const mergedFeatures = featuresOf(merged);
  const mergedSource = new TextEncoder().encode(JSON.stringify(mergedFeatures.geojson));
  const baseExcluded = new Set(
    merged.filter((z) => z.polygons.length === 0 || excludedCountries.has(z.key)).map((z) => z.key),
  );
  const overrides: WZone[] = [];
  const overrideByCountry = new Map<string, WZone>();
  const refreshOverrides = (keys: Iterable<string>): void => {
    overrides.length = 0;
    overrideByCountry.clear();
    const byKey = new Map(merged.map((z) => [z.key, z]));
    for (const key of keys) {
      const zone = byKey.get(key);
      if (zone === undefined) continue;
      const override: WZone = {
        key: `${key}:grow`,
        name: zone.name,
        ...(zone.nameEn === undefined ? {} : { nameEn: zone.nameEn }),
        polygons: clonePolygons(zone.polygons),
        clusterPolygons: [],
      };
      overrideByCountry.set(key, override);
      overrides.push(override);
    }
  };
  refreshOverrides(preGrownCountries);
  const growDesired = new Map<string, number>();
  const mustGrow = new Set<string>();
  const targetDesired = LIBRARY_DEFAULTS.minPieceSize * GROW_SAFETY;
  const growth = {
    grow: (below: readonly { key: string; largest: number }[], views: ReadonlyMap<string, View>) => {
      const zoneOf = new Map(merged.map((z) => [z.key, z]));
      let any = false;
      for (const item of below) {
        if (!zoneOf.has(item.key) || !views.has(item.key)) continue;
        mustGrow.add(item.key);
        const previous = growDesired.get(item.key);
        const desired =
          previous === undefined
            ? targetDesired
            : Math.min(56, Math.max(previous * 1.1, previous * 44 / Math.max(1, item.largest)));
        growDesired.set(item.key, desired);
        any = true;
      }
      if (!any || mustGrow.size === 0) return null;
      // Reapply all growth from the pristine merged geometry; clear old overrides so retries never
      // duplicate a grown blob or keep neighbour holes from a previous layout.
      for (const zone of merged) {
        const base = baseMergedPolygons.get(zone.key);
        if (base !== undefined) zone.polygons = clonePolygons(base);
      }
      const entries: GrowEntry[] = [];
      for (const key of mustGrow) {
        const zone = zoneOf.get(key);
        const view = views.get(key);
        if (zone === undefined || view === undefined) continue;
        entries.push({ zone, view, desired: growDesired.get(key) ?? targetDesired });
      }
      if (entries.length === 0) return null;
      if (!growZonesPacked(merged, entries, grid)) return null;
      const overrideKeys = new Set(preGrownCountries);
      for (const entry of entries) {
        const baseLength = baseMergedPolygons.get(entry.zone.key)?.length ?? 0;
        if (entry.zone.polygons.length > baseLength) overrideKeys.add(entry.zone.key);
      }
      refreshOverrides(overrideKeys);
      const built = featuresOf(merged);
      return { features: built.features, sourceBytes: new TextEncoder().encode(JSON.stringify(built.geojson)) };
    },
  };
  const result = solveMode(merged, mergedFeatures.features, mergedSource, baseExcluded, LIBRARY_DEFAULTS, context, undefined, undefined, growth);
  if (!result.ok) {
    const report: RegionReport = {
      id: input.id, name: input.name, continent: input.continent, ok: false,
      countries: input.countries.length, provinces: input.wzones.length, countriesZones: 0, provincesZones: 0,
      omitted: omitKeys.size, excludedCountries: 0, excludedProvinces: 0, leftOut: [], bytes: 0,
      error: result.error ?? 'unknown',
    };
    return { stored: {} as StoredRegion, bytes: new Uint8Array(), report };
  }
  const overrideCountries = new Set(overrides.map((z) => z.key.slice(0, z.key.indexOf(':'))));
  // Countries with a grown override draw before the countries they overlap, preserving the other order.
  const orderedCountries = [
    ...baseCountries.filter((c) => overrideCountries.has(c.id)),
    ...baseCountries.filter((c) => !overrideCountries.has(c.id)),
  ];
  const mergedByKey = new Map(merged.map((z) => [z.key, z]));
  const finalMerged = orderedCountries
    .map((c) => mergedByKey.get(c.id))
    .filter((z): z is WZone => z !== undefined);
  const countries = orderedCountries;
  const countryName = new Map(countries.map((c) => [c.id, c.name]));
  const extraLeftOut: string[] = [];
  for (const key of [...omitKeys].sort()) {
    const iso = input.countryOf.get(key) ?? '';
    extraLeftOut.push(`${input.sourceNames?.get(key) ?? nameOf.get(key) ?? key} (${countryName.get(iso) ?? iso})`);
  }
  const extraZones = input.wzones.filter((z) => {
    const country = input.countryOf.get(z.key) ?? '';
    if (extraCountryIds.has(country)) return !overrideCountries.has(country);
    return extraStoreKeys.has(z.key);
  });
  const allExtraZones = [...extraZones, ...overrides];
  const extraNamesEn = uniqueEnglishNames(allExtraZones.map((z) => z.name), allExtraZones.map((z) => z.nameEn));
  const countryPlayable = finalMerged.filter((z) => !result.excluded.has(z.key));
  const countryColors = assignLibraryColors(
    zoneFactions(countryPlayable),
    result.touching ?? { landPairs: [], coastal: new Set() },
  ).colors;
  const stored: StoredRegion = {
    v: 1,
    id: input.id,
    name: input.name,
    continent: input.continent,
    ...differing('nameEn', input.nameEn, input.name),
    ...differing('continentEn', input.continentEn, input.continent),
    countries: countries.map((c) => ({ id: c.id, name: c.name, ...differing('nameEn', c.nameEn, c.name) })),
    parts: [...input.parts],
    ...(rotation === 0 ? {} : { rotation }),
    ...(allExtraZones.length === 0
      ? {}
      : {
          zones: allExtraZones.map((z, index) => ({
            k: z.key,
            n: z.name,
            ...(extraNamesEn[index] === undefined ? {} : { ne: extraNamesEn[index] }),
            c: input.countryOf.get(z.key) ?? z.key.slice(0, Math.max(0, z.key.indexOf(':'))),
          })),
          grid,
          geometry: allExtraZones.map((zone, index): [number, string[][]] => [
            index,
            zone.polygons.length === 0 ? [] : zone.polygons.map((p) => [encodeRing(p.gridOuter), ...p.gridHoles.map((h) => encodeRing(h))]),
          ]),
        }),
    modes: {
      countries: storedMode(result, finalMerged, result.excluded, omitKeys, extraLeftOut, countryColors),
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(stored));
  const report: RegionReport = {
    id: input.id, name: input.name, continent: input.continent, ok: true,
    countries: countries.length,
    provinces: input.wzones.length,
    countriesZones: finalMerged.length - result.excluded.size,
    provincesZones: 0,
    omitted: omitKeys.size,
    excludedCountries: result.excluded.size,
    excludedProvinces: 0,
    leftOut: stored.modes.countries.leftOut,
    bytes: bytes.length,
  };
  return { stored, bytes, report };
}

/** One subregion of a continent worker: its prepared zones (keys prefixed, names resolved). */
export interface PreparedSubregion {
  id: string;
  name: string;
  countries: RegionCountry[];
  zones: RawZone[];
}

export interface ContinentPreparation {
  subregions: { id: string; name: string; zones: RawZone[] }[];
  omitKeys: Set<string>;
  step: number;
  /** Longitude rotation applied to every zone of the continent, degrees (0 when unrotated). */
  rotation: number;
}

/** Rotates a continent's zones together, computes the shared grid step and the far parts left out of countries mode. */
export function prepareContinent(
  subregions: readonly PreparedSubregion[],
  countryOf: ReadonlyMap<string, string>,
  preserve: ReadonlySet<string> = new Set(),
): ContinentPreparation {
  const all: RawZone[] = [];
  for (const sub of subregions) for (const zone of sub.zones) all.push(zone);
  // The whole continent shares one rotation constant and one grid, so countries across subregions keep shared borders.
  const rotationResult = rotateWithShift(all);
  const rotated = rotationResult.zones;
  const rotatedByKey = new Map(rotated.map((z) => [z.key, z]));
  const out = subregions.map((sub) => ({
    id: sub.id,
    name: sub.name,
    zones: sub.zones.map((z) => rotatedByKey.get(z.key)!),
  }));
  const clusters = clusterZones(rotated.map((z) => ({ polygons: z.polygons })), CLUSTER_DEGREES, {
    threshold: MERGE_DEGREES,
    minSize: MERGE_MIN_ZONES,
    order: 'area',
  });
  const mainIndices = clusters[0]?.indices ?? [];
  const mainPolys = mainIndices.flatMap((i) => rotated[i]!.polygons);
  const mainBox = bboxOf(mainPolys);
  const span = mainBox === null ? 1 : Math.max(mainBox.east - mainBox.west, mainBox.north - mainBox.south);
  const step = niceStep(span / 4096);
  return { subregions: out, omitKeys: omittedZoneKeys(rotated, countryOf, preserve), step, rotation: rotationResult.shift };
}

/** Same rigid longitude rotation as country.ts, applied to the whole continent together. */
function rotateWithShift(zones: RawZone[]): { zones: RawZone[]; shift: number } {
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



