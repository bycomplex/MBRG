// Spec 052 map library delivery 2: region maps from the Natural Earth admin-1 source.
// A subregion file stores its provinces once (geometry + both mode plans); a whole-continent
// descriptor reuses the subregion files and plans only the countries mode. Pure and deterministic.

import { isValidName } from '@mbrg/shared';
import type { InsetEntry, Params, SeaEntry } from '../importer/curation';
import { convertMap, type ImportError } from '../importer/import';
import type { ImportFeature } from '../importer/types';
import { encodeRing, gridToClosedLonLat, niceStep, quantizeRing, type LonLat } from './encoding';
import {
  LIBRARY_DEFAULTS,
  featuresOf,
  landKeysByNumbering,
  makeCuration,
  planInsets,
  prepareLibraryConversion,
  resolveZoneNames,
  type LibraryContext,
  type QPolygon,
  type WZone,
} from './country';
import { rotateLibraryContext } from './context';
import { bboxOf, clusterZones, dropFarPieces, type RawZone } from './zones';

const CLUSTER_DEGREES = 2;
const MERGE_DEGREES = 5.5;
/** Region maps merge even single-zone clusters within 5.5 degrees (Fiji stays in the Melanesia main frame). */
const MERGE_MIN_ZONES = 1;
const MARGIN_MAX = 0.5;
const SAME_SIDE_DELTA = 2;
const MAX_NAME_CODE_POINTS = 80;
const FAR_PART_MIN_MAIN_ZONES = 4;

export interface RegionCountry {
  id: string;
  name: string;
}

export interface StoredRegionZone {
  k: string;
  n: string;
  c: string;
}

export interface StoredRegionMode {
  params: Params;
  insets: InsetEntry[];
  seas?: SeaEntry[];
  exclude: string[];
  omit: string[];
  leftOut: string[];
}

export interface StoredRegion {
  v: 1;
  id: string;
  name: string;
  continent: string;
  countries: { id: string; name: string }[];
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

/** Makes the names of one region unique: repeated names across countries take the Spanish country name. */
export function resolveRegionNames(zones: readonly RawZone[], countryOf: (key: string) => string | undefined, countryNameOf: (iso: string) => string | undefined): RawZone[] {
  // within-country duplicates first (same rule as country maps)
  const byCountry = new Map<string, RawZone[]>();
  zones.forEach((zone, index) => {
    const iso = countryOf(zone.key) ?? '';
    const list = byCountry.get(iso);
    if (list === undefined) byCountry.set(iso, [zone]);
    else list.push(zone);
    void index;
  });
  const resolved = new Map<string, string>();
  for (const [iso, list] of byCountry) {
    const result = resolveZoneNames(list);
    if (!result.ok) throw new Error(`duplicate-zone-name:${result.duplicate}`);
    list.forEach((zone, i) => resolved.set(zone.key, result.names[i]!));
  }
  const names = zones.map((zone) => resolved.get(zone.key) ?? zone.name);
  const groups = new Map<string, number[]>();
  names.forEach((name, index) => {
    const list = groups.get(name);
    if (list === undefined) groups.set(name, [index]);
    else list.push(index);
  });
  for (const [base, indices] of groups) {
    if (indices.length < 2) continue;
    indices.forEach((index) => {
      const iso = countryOf(zones[index]!.key) ?? '';
      const countryName = countryNameOf(iso) ?? iso;
      names[index] = nameWithSuffix(base, ` (${countryName})`);
    });
  }
  const used = new Set<string>();
  for (let i = 0; i < names.length; i++) {
    let name = names[i]!;
    if (!isValidName(name) || used.has(name)) {
      const iso = countryOf(zones[i]!.key) ?? '';
      const countryName = countryNameOf(iso) ?? iso;
      let n = 2;
      let candidate = nameWithSuffix(name, ` (${countryName})`);
      while (used.has(candidate)) candidate = nameWithSuffix(name, ` (${countryName} ${n++})`);
      name = candidate;
    }
    used.add(name);
    names[i] = name;
  }
  return zones.map((zone, i) => ({ ...zone, name: names[i]! }));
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
    const gridOuter = quantizeRing(polygon.outer, step);
    if (gridOuter.length === 0) continue;
    const gridHoles = polygon.holes.map((h) => quantizeRing(h, step)).filter((h) => h.length > 0);
    polygons.push({
      gridOuter,
      gridHoles,
      outer: gridToClosedLonLat(gridOuter, step) as LonLat[],
      holes: gridHoles.map((h) => gridToClosedLonLat(h, step) as LonLat[]),
    });
  }
  return { key: zone.key, name: zone.name, polygons, clusterPolygons: zone.polygons };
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
}

/** Plans insets and converts with the real importer until it succeeds; adjusts min size, reach and exclusions. */
export function solveMode(
  zones: readonly WZone[],
  features: readonly ImportFeature[],
  sourceBytes: Uint8Array,
  baseExcluded: ReadonlySet<string>,
  baseParams: Params,
  context?: LibraryContext,
): SolveResult {
  const excluded = new Set(baseExcluded);
  let params: Params = { ...baseParams };
  let insets: InsetEntry[] = [];
  let seas: SeaEntry[] = [];
  const planAt = (margin: number) =>
    planInsets(zones, features, excluded, { ...params, margin }, {
      ...(context === undefined ? {} : { context }),
      clusterOrder: 'area',
      mergeMinZones: MERGE_MIN_ZONES,
    });
  const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((k) => b.has(k));
  let planned = planAt(params.margin);
  if (planned.error === undefined && (planned.excluded.size > excluded.size || planned.worst > SAME_SIDE_DELTA)) {
    const steps: number[] = [];
    const first = Math.round(params.margin * 100);
    const last = Math.round(MARGIN_MAX * 100);
    for (let c = first; c <= last; c++) steps.push(c === first ? params.margin : c / 100);
    if (steps[steps.length - 1]! < MARGIN_MAX) steps.push(MARGIN_MAX);
    const maxResult = steps.length > 1 ? planAt(steps[steps.length - 1]!) : planned;
    const optimalAtStep = (value: ReturnType<typeof planAt>): boolean =>
      value.error === undefined && sameSet(value.excluded, maxResult.excluded) && value.miss === maxResult.miss;
    if (maxResult.error === undefined && !optimalAtStep(planned)) {
      let lo = 0;
      let hi = steps.length - 1;
      const cache = new Map<number, ReturnType<typeof planAt>>([[0, planned], [hi, maxResult]]);
      const at = (i: number): ReturnType<typeof planAt> => {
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
  if (planned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: 0, error: planned.error, errors: [] };
  for (const key of planned.excluded) excluded.add(key);
  insets = planned.insets;

  for (let attempt = 1; attempt <= 64; attempt++) {
    const prepared = prepareLibraryConversion(features, zones, excluded, params, insets, context);
    if (!prepared.ok) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: prepared.error, errors: [] };
    params = prepared.value.params;
    seas = prepared.value.seas;
    const curation = prepared.value.curation;
    const outcome = convertMap({ curation, primary: { file: 'country.geojson', bytes: sourceBytes }, context: prepared.value.contextInput });
    if (outcome.ok) {
      if (outcome.details.bridges.length === 0) return { ok: true, params, insets, seas, excluded, attempts: attempt, errors: [] };
      // A bridge line (FR-602) would join disconnected land across sea or other land. The map must be connected
      // through its own seas and borders instead, so the territory that needed the bridge is left out and listed.
      const keyOf = landKeysByNumbering(features, curation);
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
      });
      if (replanned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors: [] };
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
      continue;
    }
    let changed = false;
    const errors = outcome.errors;
    const excludedBefore = excluded.size;
    const paramsBefore = JSON.stringify(params);
    if (outcome.stage === 'pixels') {
      const below = errors.filter((e): e is Extract<ImportError, { kind: 'territory-below-min-size' }> => e.kind === 'territory-below-min-size');
      if (below.length > 0) {
        // Readability rule of region maps: a land territory is kept only if its largest 4-connected piece has at
        // least params.minPieceSize pixels (default 40, about 6x6 px at 2048). Below that it is left out and listed.
        const zoneKeys = new Set(zones.map((z) => z.key));
        const unknown = below.filter((e) => !zoneKeys.has(e.territory));
        for (const e of below) if (zoneKeys.has(e.territory)) excluded.add(e.territory);
        if (unknown.length > 0) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `pixels:${errorKinds(unknown)}`, errors: unknown };
        changed = true;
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
      // Readability exclusions can leave a few readable pieces of a country isolated inside grey other land;
      // without a sea contact they would need a bridge line, so those pieces are left out too and listed.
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
      });
      if (replanned.error !== undefined) return { ok: false, params, insets, seas, excluded, attempts: attempt, error: `plan:${replanned.error}`, errors };
      for (const key of replanned.excluded) excluded.add(key);
      insets = replanned.insets;
      void paramsBefore;
    }
  }
  return { ok: false, params, insets, seas, excluded, attempts: 64, error: 'too-many-attempts', errors: [] };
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
}

export interface SubregionBuildOutcome {
  stored: StoredRegion;
  bytes: Uint8Array;
  report: RegionReport;
  /** Quantized province zones, reused for the continent plan. */
  wzones: WZone[];
}

function storedMode(result: SolveResult, zones: readonly WZone[], excluded: ReadonlySet<string>, omit: ReadonlySet<string>, extraLeftOut: readonly string[]): StoredRegionMode {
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
  };
}

/** Builds one subregion file: provinces once, plus the plans of both modes (countries and provinces). */
export function buildRegionSubregion(input: SubregionBuildInput): SubregionBuildOutcome {
  const rotation = input.rotation ?? 0;
  const context = input.context === undefined ? undefined : rotateLibraryContext(input.context, rotation);
  const excludedCountries = input.excludedCountries ?? new Set<string>();
  const zones = input.rawZones.map((z) => quantizeWZone(z, input.step));
  const { features, geojson } = featuresOf(zones);
  const sourceBytes = new TextEncoder().encode(JSON.stringify(geojson));
  const baseExcluded = new Set(
    zones.filter((z) => z.polygons.length === 0 || excludedCountries.has(input.countryOf.get(z.key) ?? '')).map((z) => z.key),
  );

  // Provinces mode: every province is a zone and a faction.
  const provincesResult = solveMode(zones, features, sourceBytes, baseExcluded, LIBRARY_DEFAULTS, context);
  if (!provincesResult.ok) {
    const report: RegionReport = {
      id: input.id, name: input.name, continent: input.continent, ok: false,
      countries: input.countries.length, provinces: zones.length, countriesZones: 0, provincesZones: 0,
      omitted: 0, excludedCountries: 0, excludedProvinces: 0, leftOut: [], bytes: 0,
      error: `provinces:${provincesResult.error ?? 'unknown'}`,
    };
    return { stored: {} as StoredRegion, bytes: new Uint8Array(), report, wzones: zones };
  }

  // Countries mode: one merged zone per country; far parts of a country with a main body are left out and listed.
  const omitKeys = omittedZoneKeys(input.rawZones, input.countryOf);
  const nameOfZone = new Map(zones.map((z) => [z.key, z.name]));
  const countryName = new Map(input.countries.map((c) => [c.id, c.name]));
  const extraLeftOut: string[] = [];
  for (const key of [...omitKeys].sort()) {
    const iso = input.countryOf.get(key) ?? '';
    const zn = nameOfZone.get(key) ?? key;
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

  const storedZones: StoredRegionZone[] = zones.map((z) => ({
    k: z.key,
    n: z.name,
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
    countries: input.countries.map((c) => ({ id: c.id, name: c.name })),
    zones: storedZones,
    grid: input.step,
    geometry,
    ...(rotation === 0 ? {} : { rotation }),
    modes: {
      countries: storedMode(countriesResult, merged, countriesResult.excluded, omitKeys, extraLeftOut),
      provinces: storedMode(provincesResult, zones, provincesResult.excluded, new Set(), []),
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
  grid?: number;
  context?: LibraryContext;
  /** Longitude rotation used for the zones, degrees (absent: none). */
  rotation?: number;
  /** ISO codes intentionally left out (reviewed table). */
  excludedCountries?: ReadonlySet<string>;
}

/** Builds a whole-continent descriptor (countries mode only), reusing the subregion files. */
export function buildRegionContinent(input: ContinentBuildInput): { stored: StoredRegion; bytes: Uint8Array; report: RegionReport } {
  const rotation = input.rotation ?? 0;
  const context = input.context === undefined ? undefined : rotateLibraryContext(input.context, rotation);
  const excludedCountries = input.excludedCountries ?? new Set<string>();
  const countries = input.countries;
  const countryName = new Map(input.countries.map((c) => [c.id, c.name]));
  const omitKeys = input.omitKeys;
  const extraLeftOut: string[] = [];
  const nameOf = new Map(input.wzones.map((z) => [z.key, z.name]));
  for (const key of [...omitKeys].sort()) {
    const iso = input.countryOf.get(key) ?? '';
    extraLeftOut.push(`${nameOf.get(key) ?? key} (${countryName.get(iso) ?? iso})`);
  }
  const merged: WZone[] = [];
  for (const country of input.countries) {
    const own = input.wzones.filter((z) => input.countryOf.get(z.key) === country.id && !omitKeys.has(z.key));
    if (own.length === 0) continue;
    merged.push({
      key: country.id,
      name: country.name,
      polygons: own.flatMap((z) => z.polygons),
      clusterPolygons: own.flatMap((z) => z.clusterPolygons),
    });
  }
  const mergedFeatures = featuresOf(merged);
  const mergedSource = new TextEncoder().encode(JSON.stringify(mergedFeatures.geojson));
  const baseExcluded = new Set(
    merged.filter((z) => z.polygons.length === 0 || excludedCountries.has(z.key)).map((z) => z.key),
  );
  const result = solveMode(merged, mergedFeatures.features, mergedSource, baseExcluded, LIBRARY_DEFAULTS, context);
  if (!result.ok) {
    const report: RegionReport = {
      id: input.id, name: input.name, continent: input.continent, ok: false,
      countries: input.countries.length, provinces: input.wzones.length, countriesZones: 0, provincesZones: 0,
      omitted: omitKeys.size, excludedCountries: 0, excludedProvinces: 0, leftOut: extraLeftOut, bytes: 0,
      error: result.error ?? 'unknown',
    };
    return { stored: {} as StoredRegion, bytes: new Uint8Array(), report };
  }
  const extraZones = input.extraCountryIds === undefined ? [] : input.wzones.filter((z) => input.extraCountryIds!.has(input.countryOf.get(z.key) ?? ''));
  const stored: StoredRegion = {
    v: 1,
    id: input.id,
    name: input.name,
    continent: input.continent,
    countries: countries.map((c) => ({ id: c.id, name: c.name })),
    parts: [...input.parts],
    ...(rotation === 0 ? {} : { rotation }),
    ...(extraZones.length === 0
      ? {}
      : {
          zones: extraZones.map((z) => ({ k: z.key, n: z.name, c: input.countryOf.get(z.key) ?? '' })),
          grid: input.grid ?? 0.01,
          geometry: extraZones.map((zone, index): [number, string[][]] => [
            index,
            zone.polygons.length === 0 ? [] : zone.polygons.map((p) => [encodeRing(p.gridOuter), ...p.gridHoles.map((h) => encodeRing(h))]),
          ]),
        }),
    modes: {
      countries: storedMode(result, merged, result.excluded, omitKeys, extraLeftOut),
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(stored));
  const report: RegionReport = {
    id: input.id, name: input.name, continent: input.continent, ok: true,
    countries: input.countries.length,
    provinces: input.wzones.length,
    countriesZones: merged.length - result.excluded.size,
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


