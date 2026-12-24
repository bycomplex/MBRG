// Spec 052 map library: offline generator. Reads a Natural Earth 1:10m admin-1 GeoJSON and writes
// apps/web/public/library/index.json, one compact file per country and PROVENANCE.md.
// Thin CLI: the data logic lives in ../library/*; countries run in bounded child processes.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildCountry, type CountryReport, type LibraryContext } from '../library/country';
import { LIBRARY_CONTEXT_FILE, buildLibraryContext, readContextPolygons } from '../library/context';
import { appendHoleFills, extractHoleFills } from '../library/fills';
import {
  buildRegionContinent,
  buildRegionSubregion,
  prepareContinent,
  prepareRegionZones,
  quantizeWZone,
  resolveRegionNames,
  type PreparedSubregion,
  type RegionCountry,
  type RegionReport,
} from '../library/region';
import { applyZoneOverrides, extractZones, type RawZone } from '../library/zones';

export interface LibraryCliDeps {
  root: string;
  stdout(text: string): void;
  stderr(text: string): void;
}

type WorkerLine =
  | { kind: 'country'; report: CountryReport; gzipBytes?: number; ms: number; fatal?: string }
  | { kind: 'region'; report: RegionReport; gzipBytes?: number; ms: number; fatal?: string };

interface RegionGroupsFile {
  v: 1;
  /** Territories intentionally left out of every region (named in each map's leftOut); still in the reviewed table. */
  excludeCountries?: Record<string, string>;
  /** Reviewed raw-zone assignments (for example Crimea pending decision); applied before countries are prepared. */
  zoneOverrides?: Record<string, { zones: string[]; adm0: string; note?: string }>;
  /** Dependent territories reviewed to belong to their sovereign when it plays in the map (ISO2 -> sovereign ISO2). */
  dependencies?: Record<string, string>;
  /** Raw zone keys kept out of every map silently (uninhabited islands such as Bouvet). */
  excludeZones?: string[];
  continents: {
    id: string;
    name: string;
    /** Restrict a country's zones in every region of this continent by their raw source region name (European Russia in Europe). */
    countryZoneFilters?: Record<string, { regions: string[] }>;
    /** Countries present only in the whole continent map (all zones), outside every subregion (Russia in Asia, Pacific islands in Oceania). */
    extraCountries?: Record<string, string>;
    aliases?: string[];
    subregions: { id: string; name: string; aliases?: string[]; countries: Record<string, string> }[];
  }[];
}

interface RegionIndexEntry {
  id: string;
  name: string;
  continent: string;
  modes: { countries: number; provinces?: number };
  bytes: number;
  aliases?: string[];
  countries?: string[];
}

const DEFAULT_OUT = 'apps/web/public/library';
const DEFAULT_NAMES = 'tools/build-map/data/library/countries.json';
const DEFAULT_DATE = '2026-12-22';
const SOURCE_URL = 'https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_1_states_provinces.geojson';
const SOURCE_LABEL = 'Natural Earth 1:10m Admin 1 - States, Provinces (ne_10m_admin_1_states_provinces.geojson)';
const MAX_COUNTRY_GZIP = 250 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const USAGE =
  'usage: library-map --source=<ne_10m_admin_1_states_provinces.geojson> [--out=<dir>] [--names=<countries.json>] ' +
  '[--workers=<n>] [--ids=ES,FR] [--date=<yyyy-mm-dd>]';

interface Options {
  source: string;
  out: string;
  names: string;
  workers: number;
  ids?: string[];
  date: string;
  /** Internal: worker builds the regions of one continent. */
  continent?: string;
}

function parseArgs(args: string[], root: string): Options | string {
  const seen = new Map<string, string>();
  const allowed = ['--source', '--out', '--names', '--workers', '--ids', '--date', '--continent'];
  for (const arg of args) {
    const at = arg.indexOf('=');
    const flag = at < 0 ? arg : arg.slice(0, at);
    const value = at < 0 ? '' : arg.slice(at + 1);
    if (!allowed.includes(flag)) return `unknown option: ${arg}`;
    if (value === '') return `missing value for ${flag}`;
    if (seen.has(flag)) return `duplicate option: ${flag}`;
    seen.set(flag, value);
  }
  const sourceArg = seen.get('--source');
  if (sourceArg === undefined) return 'the --source file is required';
  const resolvePath = (value: string): string => (isAbsolute(value) ? value : resolve(root, value));
  const workersRaw = seen.get('--workers') ?? '0';
  if (!/^\d+$/.test(workersRaw)) return `--workers must be a whole number: ${workersRaw}`;
  let workers = Number(workersRaw);
  if (workers === 0) workers = Math.max(1, Math.min(4, cpus().length - 1));
  if (workers < 1 || workers > 16) return '--workers must be 1 to 16';
  const idsRaw = seen.get('--ids');
  const ids = idsRaw === undefined ? undefined : idsRaw.split(',').filter((id) => id !== '');
  if (ids !== undefined && ids.some((id) => !/^[A-Z]{2}$/.test(id))) return '--ids must be comma-separated two-letter codes';
  const date = seen.get('--date') ?? DEFAULT_DATE;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return `--date must be yyyy-mm-dd: ${date}`;
  const continent = seen.get('--continent');
  return {
    source: resolvePath(sourceArg),
    out: resolvePath(seen.get('--out') ?? DEFAULT_OUT),
    names: resolvePath(seen.get('--names') ?? DEFAULT_NAMES),
    workers,
    ...(ids === undefined ? {} : { ids }),
    date,
    ...(continent === undefined ? {} : { continent }),
  };
}

function provenanceText(sourceSha256: string, date: string): string {
  return [
    '# Provenance: map library (spec 052)',
    '',
    `- Dataset: ${SOURCE_LABEL}`,
    `- URL: ${SOURCE_URL}`,
    `- Download date: ${date}`,
    `- SHA-256 of the source file: ${sourceSha256}`,
    '- Licence: Public domain (Natural Earth; https://www.naturalearthdata.com/about/terms-of-use/)',
    '- Country names: stored in tools/build-map/data/library/countries.json',
    '- Generator: tools/build-map/src/cli/library.ts (generated files; do not edit by hand)',
    '',
  ].join('\n');
}

/** Accent- and case-insensitive sort key for a country name, independent of the engine's collation tables. */
function sortKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function indexText(
  entries: readonly { id: string; name: string; zones: number; regions: number; bytes: number }[],
  regions: readonly RegionIndexEntry[] = [],
): string {
  const sorted = [...entries].sort((a, b) => {
    const ka = sortKey(a.name);
    const kb = sortKey(b.name);
    if (ka !== kb) return ka < kb ? -1 : 1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const countries = sorted.map((e) => ({ id: e.id, name: e.name, zones: e.zones, regions: e.regions, bytes: e.bytes }));
  const sortedRegions = [...regions].sort((a, b) => {
    const ka = sortKey(a.name);
    const kb = sortKey(b.name);
    if (ka !== kb) return ka < kb ? -1 : 1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const body: Record<string, unknown> = { v: 1, countries };
  if (sortedRegions.length > 0) body.regions = sortedRegions;
  return JSON.stringify(body) + '\n';
}

async function runWorkerSelf(args: string[], root: string): Promise<number> {
  const parsed = parseArgs(
    args.filter((a) => a !== '--worker'),
    root,
  );
  if (typeof parsed === 'string') {
    process.stderr.write(`${parsed}\n`);
    return 2;
  }
  if (parsed.continent !== undefined) return runRegionWorker({ ...parsed, continent: parsed.continent });
  const names = JSON.parse(readFileSync(parsed.names, 'utf8')) as Record<string, string>;
  const regionsPath = join(dirname(parsed.names), 'regions.json');
  const regionsTable = existsSync(regionsPath) ? (JSON.parse(readFileSync(regionsPath, 'utf8')) as Record<string, Record<string, string>>) : {};
  const sourceJson = JSON.parse(readFileSync(parsed.source, 'utf8')) as unknown;
  const zonesByIso = extractZones(sourceJson, 4);
  appendHoleFills(zonesByIso, extractHoleFills(sourceJson));
  const groups = regionGroupsOf(parsed.names);
  applyZoneOverrides(zonesByIso, groups?.zoneOverrides);
  const contextPath = join(parsed.out, LIBRARY_CONTEXT_FILE);
  const contextBytes = existsSync(contextPath) ? new Uint8Array(readFileSync(contextPath)) : undefined;
  const context: LibraryContext | undefined = contextBytes === undefined ? undefined : { bytes: contextBytes, polygons: readContextPolygons(contextBytes) };
  const ids = parsed.ids ?? Object.keys(names).sort();
  const countriesDir = join(parsed.out, 'countries');
  mkdirSync(countriesDir, { recursive: true });
  const emit = (line: WorkerLine): void => {
    process.stdout.write(JSON.stringify(line) + '\n');
  };
  for (const id of ids) {
    const started = Date.now();
    const name = names[id] ?? id;
    const zones = zonesByIso.get(id);
    if (zones === undefined) {
      emit({
        kind: 'country',
        ms: 0,
        report: {
          id,
          name,
          ok: false,
          zones: 0,
          playable: 0,
          regions: 0,
          insets: 0,
          excluded: [],
          droppedPieces: [],
          bytes: 0,
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          attempts: 0,
          error: 'source-has-no-country',
        },
      });
      continue;
    }
    try {
      const outcome = buildCountry({ id, name, zones }, { regions: regionsTable[id] ?? {}, ...(context === undefined ? {} : { context }) });
      const ms = Date.now() - started;
      if (!outcome.ok) {
        emit({ kind: 'country', report: outcome.report, ms });
        continue;
      }
      const gzipBytes = gzipSync(outcome.bytes).length;
      if (gzipBytes > MAX_COUNTRY_GZIP) {
        emit({
          kind: 'country',
          ms,
          gzipBytes,
          report: { ...outcome.report, ok: false, bytes: 0, error: `gzip-too-big:${gzipBytes}` },
        });
        continue;
      }
      writeFileSync(join(countriesDir, `${id}.json`), outcome.bytes);
      emit({ kind: 'country', report: outcome.report, gzipBytes, ms });
    } catch (error) {
      emit({
        kind: 'country',
        ms: Date.now() - started,
        report: {
          id,
          name,
          ok: false,
          zones: zones.length,
          playable: 0,
          regions: 0,
          insets: 0,
          excluded: [],
          droppedPieces: [],
          bytes: 0,
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          attempts: 0,
          error: `exception:${error instanceof Error ? error.message : String(error)}`,
        },
      });
    }
  }
  return 0;
}

function regionGroupsOf(namesPath: string): RegionGroupsFile | null {
  const path = join(dirname(namesPath), 'region-groups.json');
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as RegionGroupsFile;
}

interface RegionWorkerOutcome {
  lines: WorkerLine[];
  regionsDirWritten: boolean;
}

function runRegionWorker(opts: Options & { continent: string }): number {
  const groups = regionGroupsOf(opts.names);
  if (groups === null) {
    process.stderr.write('region-groups.json not found next to the names file\n');
    return 1;
  }
  const provinceGroupsPath = join(dirname(opts.names), 'province-groups.json');
  const provinceGroups = existsSync(provinceGroupsPath)
    ? (JSON.parse(readFileSync(provinceGroupsPath, 'utf8')) as import('../library/region').ProvinceGroupsTable)
    : undefined;
  const continent = groups.continents.find((c) => c.id === opts.continent);
  if (continent === undefined) {
    process.stderr.write(`unknown continent: ${opts.continent}\n`);
    return 1;
  }
  const sourceJson = JSON.parse(readFileSync(opts.source, 'utf8')) as unknown;
  // Region maps include every named source country, even those with fewer than four provinces (Luxembourg, Kiribati...).
  const zonesByIso = extractZones(sourceJson, 1);
  appendHoleFills(zonesByIso, extractHoleFills(sourceJson));
  applyZoneOverrides(zonesByIso, groups.zoneOverrides);
  const excludedCountries = new Set(Object.keys(groups.excludeCountries ?? {}));
  const dependencies = new Map(Object.entries(groups.dependencies ?? {}));
  const silentZones = new Set(groups.excludeZones ?? []);
  const contextPath = join(opts.out, LIBRARY_CONTEXT_FILE);
  const contextBytes = existsSync(contextPath) ? new Uint8Array(readFileSync(contextPath)) : undefined;
  const context: LibraryContext | undefined = contextBytes === undefined ? undefined : { bytes: contextBytes, polygons: readContextPolygons(contextBytes) };
  const emit = (line: WorkerLine): void => {
    process.stdout.write(JSON.stringify(line) + '\n');
  };
  const regionsDir = join(opts.out, 'regions');
  mkdirSync(regionsDir, { recursive: true });
  const fail = (id: string, name: string, error: string, ms = 0): void => {
    emit({
      kind: 'region',
      ms,
      report: {
        id, name, continent: continent.name, ok: false, countries: 0, provinces: 0,
        countriesZones: 0, provincesZones: 0, omitted: 0, excludedCountries: 0, excludedProvinces: 0,
        leftOut: [], bytes: 0, error,
      },
    });
  };
  // Prepare each subregion's zones (prefixed keys, unique Spanish names, far pieces dropped).
  const countryOf = new Map<string, string>();
  const prepared: (PreparedSubregion & { countries: RegionCountry[] })[] = [];
  for (const sub of continent.subregions) {
    const countries: RegionCountry[] = Object.entries(sub.countries).map(([id, name]) => ({ id, name }));
    const countryNameOf = new Map(countries.map((c) => [c.id, c.name]));
    const zonesByCountry = new Map<string, readonly RawZone[]>();
    for (const country of countries) {
      const raw = zonesByIso.get(country.id);
      if (raw === undefined) {
        fail(sub.id, sub.name, `source-has-no-country:${country.id}`);
        continue;
      }
      const filter = continent.countryZoneFilters?.[country.id];
      const zones = filter === undefined ? raw : raw.filter((zone) => zone.region !== undefined && filter.regions.includes(zone.region));
      if (zones.length === 0) {
        fail(sub.id, sub.name, `country-has-no-zone-after-filter:${country.id}`);
        continue;
      }
      zonesByCountry.set(country.id, zones);
    }
    if (zonesByCountry.size !== countries.length) continue;
    const preparedZones = prepareRegionZones(countries, zonesByCountry);
    for (const [key, iso] of preparedZones.countryOf) countryOf.set(key, iso);
    const named = resolveRegionNames(preparedZones.zones, (key) => countryOf.get(key), (iso) => countryNameOf.get(iso));
    prepared.push({ id: sub.id, name: sub.name, countries, zones: named });
  }
  if (prepared.length !== continent.subregions.length) return 1;

  // Extra countries appear only in the whole continent map, with all their zones (Russia in Asia).
  const extraPrepared: (PreparedSubregion & { countries: RegionCountry[] })[] = [];
  const extraEntries: { iso: string; name: string }[] = [];
  for (const [iso, name] of Object.entries(continent.extraCountries ?? {})) {
    const raw = zonesByIso.get(iso);
    if (raw === undefined || raw.length === 0) {
      fail(continent.id, continent.name, `source-has-no-country:${iso}`);
      return 1;
    }
    const country: RegionCountry = { id: iso, name };
    const preparedZones = prepareRegionZones([country], new Map([[iso, raw]]));
    for (const [key, cid] of preparedZones.countryOf) countryOf.set(key, cid);
    const names = new Map([[iso, name]]);
    const named = resolveRegionNames(preparedZones.zones, (key) => countryOf.get(key), (cid) => names.get(cid));
    extraPrepared.push({ id: `extra-${iso}`, name, countries: [country], zones: named });
    extraEntries.push({ iso, name });
  }
  const extraCountryIdsAll = new Set(Object.keys(continent.extraCountries ?? {}));

  // Non-dependency countries that play in the whole continent.
  const continentCountryIds = new Set<string>();
  for (const sub of continent.subregions) {
    for (const iso of Object.keys(sub.countries)) if (!dependencies.has(iso) && !excludedCountries.has(iso)) continentCountryIds.add(iso);
  }
  for (const { iso } of extraEntries) if (!dependencies.has(iso) && !excludedCountries.has(iso)) continentCountryIds.add(iso);
  let step: number;
  let rotation: number;
  let rotated: { id: string; name: string; zones: RawZone[] }[];
  let continentOmit: Set<string>;
  try {
    const prep = prepareContinent([...prepared, ...extraPrepared], countryOf, extraCountryIdsAll);
    step = prep.step;
    rotation = prep.rotation;
    rotated = prep.subregions;
    continentOmit = prep.omitKeys;
  } catch (error) {
    fail(continent.id, continent.name, `prepare:${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  const rotatedById = new Map(rotated.map((s) => [s.id, s]));
  const effectiveCountryOf = new Map(countryOf);
  for (const [key, iso] of effectiveCountryOf) {
    const owner = dependencies.get(iso);
    if (owner !== undefined) effectiveCountryOf.set(key, owner);
  }
  const dependencyNames = new Map<string, string>();
  for (const continentSub of continent.subregions) {
    for (const [iso, name] of Object.entries(continentSub.countries)) if (dependencies.has(iso)) dependencyNames.set(iso, name);
  }
  const allWzones: import('../library/country').WZone[] = [];
  const extraStoreKeys = new Set<string>();
  const deferredDependencyZones: RawZone[] = [];
  const continentCountries: RegionCountry[] = [];
  let anyFailed = false;
  for (const sub of prepared) {
    const started = Date.now();
    const entries = Object.entries(continent.subregions.find((s) => s.id === sub.id)!.countries);
    const keptCountries: RegionCountry[] = entries
      .filter(([iso]) => !dependencies.has(iso) && !excludedCountries.has(iso))
      .map(([id, name]) => ({ id, name }));
    const includedDependencies = new Set<string>();
    const deferredDependencies = new Set<string>();
    for (const [iso] of entries) {
      const owner = dependencies.get(iso);
      if (owner === undefined || excludedCountries.has(iso) || excludedCountries.has(owner)) continue;
      if (Object.hasOwn(continent.subregions.find((s) => s.id === sub.id)!.countries, owner) && !dependencies.has(owner)) {
        includedDependencies.add(iso);
      } else if (continentCountryIds.has(owner)) {
        deferredDependencies.add(iso);
      }
    }
    const activeOriginalIds = new Set<string>([...keptCountries.map((c) => c.id), ...includedDependencies]);
    const rawAll = rotatedById.get(sub.id)?.zones ?? sub.zones;
    const zones = rawAll.filter((zone) => {
      if (silentZones.has(zone.key)) return false;
      const iso = zone.key.slice(0, zone.key.indexOf(':'));
      return activeOriginalIds.has(iso);
    });
    for (const zone of rawAll) {
      if (silentZones.has(zone.key)) continue;
      const iso = zone.key.slice(0, zone.key.indexOf(':'));
      if (deferredDependencies.has(iso)) deferredDependencyZones.push(zone);
    }
    const subCountryOf = new Map<string, string>();
    for (const zone of zones) subCountryOf.set(zone.key, effectiveCountryOf.get(zone.key) ?? zone.key.slice(0, zone.key.indexOf(':')));
    continentCountries.push(...keptCountries);
    try {
      const outcome = buildRegionSubregion({
        id: sub.id,
        name: sub.name,
        continent: continent.name,
        countries: keptCountries,
        rawZones: zones,
        countryOf: subCountryOf,
        step,
        ...(context === undefined ? {} : { context }),
        ...(rotation === 0 ? {} : { rotation }),
        ...(provinceGroups === undefined ? {} : { provinceGroups }),
        ...(dependencyNames.size === 0 ? {} : { dependencyNames }),
      });
      const ms = Date.now() - started;
      if (!outcome.report.ok) {
        emit({ kind: 'region', report: outcome.report, ms });
        anyFailed = true;
        continue;
      }
      writeFileSync(join(regionsDir, `${sub.id}.json`), outcome.bytes);
      const gzipBytes = gzipSync(outcome.bytes).length;
      if (gzipBytes > MAX_COUNTRY_GZIP) {
        emit({ kind: 'region', ms, gzipBytes, report: { ...outcome.report, ok: false, bytes: 0, error: `gzip-too-big:${gzipBytes}` } });
        anyFailed = true;
        continue;
      }
      allWzones.push(...outcome.wzones);
      emit({ kind: 'region', report: outcome.report, gzipBytes, ms });
    } catch (error) {
      emit({
        kind: 'region',
        ms: Date.now() - started,
        report: {
          id: sub.id, name: sub.name, continent: continent.name, ok: false, countries: keptCountries.length,
          provinces: zones.length, countriesZones: 0, provincesZones: 0, omitted: 0, excludedCountries: 0,
          excludedProvinces: 0, leftOut: [], bytes: 0,
          error: `exception:${error instanceof Error ? error.message : String(error)}`,
        },
      });
      anyFailed = true;
    }
  }
  if (anyFailed) return 1;
  const started = Date.now();
  const effectiveExtraIds = new Set<string>();
  for (const { iso, name } of extraEntries) {
    if (excludedCountries.has(iso) || dependencies.has(iso)) continue;
    effectiveExtraIds.add(iso);
    const extra = extraPrepared.find((e) => e.id === `extra-${iso}`)!;
    const zones = rotatedById.get(extra.id)?.zones ?? extra.zones;
    for (const zone of zones) {
      if (silentZones.has(zone.key)) continue;
      const quantized = quantizeWZone(zone, step);
      allWzones.push(quantized);
      extraStoreKeys.add(quantized.key);
    }
    continentCountries.push({ id: iso, name });
  }
  for (const zone of deferredDependencyZones) {
    if (silentZones.has(zone.key)) continue;
    const quantized = quantizeWZone(zone, step);
    allWzones.push(quantized);
    extraStoreKeys.add(quantized.key);
  }
  const filteredOmit = new Set(
    [...continentOmit].filter((key) => {
      if (silentZones.has(key)) return false;
      const iso = key.slice(0, key.indexOf(':'));
      return !excludedCountries.has(iso) && !dependencies.has(iso);
    }),
  );
  const sourceNames = new Map(rotated.flatMap((sub) => sub.zones.map((zone) => [zone.key, zone.name] as const)));
  try {
    const outcome = buildRegionContinent({
      id: continent.id,
      name: continent.name,
      continent: continent.name,
      countries: continentCountries,
      parts: continent.subregions.map((s) => s.id),
      wzones: allWzones,
      countryOf: effectiveCountryOf,
      omitKeys: filteredOmit,
      extraCountryIds: effectiveExtraIds,
      extraZoneKeys: extraStoreKeys,
      grid: step,
      ...(context === undefined ? {} : { context }),
      ...(rotation === 0 ? {} : { rotation }),
      ...(provinceGroups === undefined ? {} : { provinceGroups }),
      sourceNames,
    });
    const ms = Date.now() - started;
    if (!outcome.report.ok) {
      emit({ kind: 'region', report: outcome.report, ms });
      return 1;
    }
    writeFileSync(join(regionsDir, `${continent.id}.json`), outcome.bytes);
    emit({ kind: 'region', report: outcome.report, gzipBytes: gzipSync(outcome.bytes).length, ms });
    return 0;
  } catch (error) {
    fail(continent.id, continent.name, `exception:${error instanceof Error ? error.message : String(error)}`, Date.now() - started);
    return 1;
  }
}

function spawnWorker(scriptPath: string, opts: Options, ids: readonly string[], root: string): Promise<WorkerLine[]> {
  return new Promise((resolvePromise) => {
    const args = [
      '--import',
      'tsx',
      scriptPath,
      '--worker',
      `--source=${opts.source}`,
      `--out=${opts.out}`,
      `--names=${opts.names}`,
      `--date=${opts.date}`,
      `--ids=${ids.join(',')}`,
    ];
    spawnWorkerProcess(scriptPath, args, opts, ids, root, resolvePromise);
  });
}

function spawnRegionWorker(scriptPath: string, opts: Options, continent: string, root: string): Promise<WorkerLine[]> {
  return new Promise((resolvePromise) => {
    const args = [
      '--import',
      'tsx',
      scriptPath,
      '--worker',
      `--source=${opts.source}`,
      `--out=${opts.out}`,
      `--names=${opts.names}`,
      `--date=${opts.date}`,
      `--continent=${continent}`,
    ];
    spawnWorkerProcess(scriptPath, args, opts, [], root, resolvePromise);
  });
}

function spawnWorkerProcess(
  _scriptPath: string,
  args: string[],
  _opts: Options,
  ids: readonly string[],
  root: string,
  resolvePromise: (lines: WorkerLine[]) => void,
): void {
  {
    const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    const lines: WorkerLine[] = [];
    let failed = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line !== '') {
          try {
            lines.push(JSON.parse(line) as WorkerLine);
          } catch {
            // ignore non-JSON output of the worker
          }
        }
        at = buffer.indexOf('\n');
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      process.stderr.write(chunk);
    });
    child.on('error', (error) => {
      failed = true;
      for (const id of ids) lines.push({ kind: 'country', ms: 0, report: { id, name: id, ok: false, zones: 0, playable: 0, regions: 0, insets: 0, excluded: [], droppedPieces: [], bytes: 0, params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false }, attempts: 0, error: `worker-error:${error.message}` } });
      resolvePromise(lines);
    });
    child.on('close', (code) => {
      if (code !== 0 && !failed) {
        for (const id of ids) {
          if (!lines.some((l) => l.kind === 'country' && l.report.id === id)) {
            lines.push({ kind: 'country', ms: 0, report: { id, name: id, ok: false, zones: 0, playable: 0, regions: 0, insets: 0, excluded: [], droppedPieces: [], bytes: 0, params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false }, attempts: 0, error: `worker-exit:${code}` } });
          }
        }
      }
      resolvePromise(lines);
    });
  }
}

/** Runs the generator command. Exit status: 0 success with every country included, 1 fatal or any country left out, 2 usage. */
export async function runLibrary(args: string[], deps: LibraryCliDeps): Promise<number> {
  const scriptPath = fileURLToPath(import.meta.url);
  if (args.includes('--worker')) return runWorkerSelf(args.slice(1).filter((a) => a !== '--worker'), deps.root);
  const opts = parseArgs(args, deps.root);
  if (typeof opts === 'string') {
    deps.stderr(`${opts}\n${USAGE}\n`);
    return 2;
  }
  if (!existsSync(opts.source)) {
    deps.stderr(`source file not found: ${opts.source}\n`);
    return 1;
  }
  if (!existsSync(opts.names)) {
    deps.stderr(`names file not found: ${opts.names}\n`);
    return 1;
  }
  const names = JSON.parse(readFileSync(opts.names, 'utf8')) as Record<string, string>;
  const ids = opts.ids ?? Object.keys(names).sort();
  const sourceBytes = readFileSync(opts.source);
  const sourceSha256 = createHash('sha256').update(sourceBytes).digest('hex');

  const countriesDir = join(opts.out, 'countries');
  if (existsSync(countriesDir)) rmSync(countriesDir, { recursive: true, force: true });
  mkdirSync(countriesDir, { recursive: true });
  const worldProvinces = join(deps.root, 'tools', 'build-map', 'data', 'world-countries', 'natural-earth', 'provinces.json');
  const worldOther = join(deps.root, 'tools', 'build-map', 'data', 'world-countries', 'natural-earth', 'other-land.json');
  if (existsSync(worldProvinces) && existsSync(worldOther)) {
    const built = buildLibraryContext(
      JSON.parse(readFileSync(worldProvinces, 'utf8')) as unknown,
      JSON.parse(readFileSync(worldOther, 'utf8')) as unknown,
    );
    writeFileSync(join(opts.out, LIBRARY_CONTEXT_FILE), built.bytes);
  }

  const workerCount = Math.max(1, Math.min(opts.workers, ids.length));
  const chunks: string[][] = Array.from({ length: workerCount }, () => []);
  ids.forEach((id, i) => chunks[i % workerCount]!.push(id));
  const started = Date.now();
  const results = (await Promise.all(chunks.filter((c) => c.length > 0).map((chunk) => spawnWorker(scriptPath, opts, chunk, deps.root)))).flat();
  const countryResults = results.filter((r): r is Extract<WorkerLine, { kind: 'country' }> => r.kind === 'country');
  const elapsed = Date.now() - started;

  const byId = new Map(countryResults.map((r) => [r.report.id, r]));
  const ordered = ids.map((id) => byId.get(id)).filter((r): r is Extract<WorkerLine, { kind: 'country' }> => r !== undefined);
  const okLines = ordered.filter((r) => r.report.ok);
  const failedLines = ordered.filter((r) => !r.report.ok);

  // Regions come from the same source: subregions first, then whole continents reusing them.
  const groups = opts.ids === undefined ? regionGroupsOf(opts.names) : null;
  let regionLines: Extract<WorkerLine, { kind: 'region' }>[] = [];
  let expectedRegionIds: string[] = [];
  if (groups !== null) {
    const regionsDir = join(opts.out, 'regions');
    if (existsSync(regionsDir)) rmSync(regionsDir, { recursive: true, force: true });
    mkdirSync(regionsDir, { recursive: true });
    expectedRegionIds = groups.continents.flatMap((c) => [...c.subregions.map((s) => s.id), c.id]);
    const regionChunks: string[][] = Array.from({ length: Math.max(1, Math.min(opts.workers, groups.continents.length)) }, () => []);
    groups.continents.forEach((c, i) => regionChunks[i % regionChunks.length]!.push(c.id));
    const regionBatches = await Promise.all(
      regionChunks
        .filter((c) => c.length > 0)
        .map(async (chunk) => (await Promise.all(chunk.map((c) => spawnRegionWorker(scriptPath, opts, c, deps.root)))).flat()),
    );
    const regionResults = regionBatches.flat();
    regionLines = regionResults.filter((r): r is Extract<WorkerLine, { kind: 'region' }> => r.kind === 'region');
  }
  const regionById = new Map(regionLines.map((r) => [r.report.id, r]));
  const regionOrdered = expectedRegionIds.map((id) => regionById.get(id)).filter((r): r is Extract<WorkerLine, { kind: 'region' }> => r !== undefined);
  const failedRegions = [...(groups?.continents.flatMap((c) => [...c.subregions.map((s) => s.id), c.id]) ?? [])].filter((id) => !regionById.get(id)?.report.ok);
  const regionEntries: RegionIndexEntry[] = [];
  if (groups !== null) {
    for (const continent of groups.continents) {
      let continentBytes = regionById.get(continent.id)?.report.bytes ?? 0;
      for (const sub of continent.subregions) {
        const line = regionById.get(sub.id);
        if (line === undefined || !line.report.ok) continue;
        continentBytes += line.report.bytes;
        regionEntries.push({
          id: sub.id,
          name: line.report.name,
          continent: continent.name,
          modes: { countries: line.report.countriesZones, provinces: line.report.provincesZones },
          bytes: line.report.bytes,
          ...(sub.aliases === undefined || sub.aliases.length === 0 ? {} : { aliases: sub.aliases }),
          countries: Object.entries(sub.countries)
            .filter(([iso]) => !groups.excludeCountries?.[iso] && !groups.dependencies?.[iso])
            .map(([, name]) => name),
        });
      }
      const continentLine = regionById.get(continent.id);
      if (continentLine !== undefined && continentLine.report.ok) {
        regionEntries.push({
          id: continent.id,
          name: continentLine.report.name,
          continent: continent.name,
          modes: { countries: continentLine.report.countriesZones },
          bytes: continentBytes,
          ...(continent.aliases === undefined || continent.aliases.length === 0 ? {} : { aliases: continent.aliases }),
          countries: [
            ...continent.subregions.flatMap((sub) =>
              Object.entries(sub.countries)
                .filter(([iso]) => !groups.excludeCountries?.[iso] && !groups.dependencies?.[iso])
                .map(([, name]) => name),
            ),
            ...Object.entries(continent.extraCountries ?? {})
              .filter(([iso]) => !groups.excludeCountries?.[iso] && !groups.dependencies?.[iso])
              .map(([, name]) => name),
          ],
        });
      }
    }
  }
  const indexBytes = new TextEncoder().encode(
    indexText(
      okLines.map((r) => ({
        id: r.report.id,
        name: r.report.name,
        zones: r.report.playable,
        regions: r.report.regions,
        bytes: r.report.bytes,
      })),
      regionEntries,
    ),
  );
  writeFileSync(join(opts.out, 'index.json'), indexBytes);
  writeFileSync(join(opts.out, 'PROVENANCE.md'), provenanceText(sourceSha256, opts.date));

  const totalBytes = okLines.reduce((n, r) => n + r.report.bytes, 0) + indexBytes.length + regionLines.reduce((n, r) => n + r.report.bytes, 0);
  const maxGzip = okLines.reduce((m, r) => Math.max(m, r.gzipBytes ?? 0), 0);

  const out: string[] = [];
  out.push(`library: ${okLines.length} countries included, ${failedLines.length} left out, ${(totalBytes / 1024).toFixed(1)} KiB uncompressed, largest gzip ${(maxGzip / 1024).toFixed(1)} KiB, ${(elapsed / 1000).toFixed(1)} s`);
  if (totalBytes > MAX_TOTAL_BYTES) out.push(`BUDGET EXCEEDED: total ${totalBytes} > ${MAX_TOTAL_BYTES}`);
  for (const line of failedLines) out.push(`left out: ${line.report.id} ${line.report.name}: ${line.report.error ?? 'unknown'}`);
  for (const line of okLines) {
    if (line.report.excluded.length > 0) {
      const names = line.report.excluded.map((e) => e.name).join(', ');
      out.push(`excluded zones: ${line.report.id} ${line.report.name}: ${names}`);
    }
    for (const dropped of line.report.droppedPieces) {
      for (const piece of dropped.pieces) {
        out.push(
          `dropped piece: ${line.report.id} ${line.report.name}: ${dropped.key} ${dropped.name}: piece ${piece.index} lon ${piece.bbox.west.toFixed(2)}..${piece.bbox.east.toFixed(2)} lat ${piece.bbox.south.toFixed(2)}..${piece.bbox.north.toFixed(2)} gap ${piece.gap.toFixed(1)} deg area ${piece.area.toFixed(4)}`,
        );
      }
    }
    if (line.report.insets > 0) {
      out.push(`insets: ${line.report.id} ${line.report.name}: ${line.report.insets}`);
    }
    if (line.report.fallback !== undefined) {
      out.push(`fallback: ${line.report.id} ${line.report.name}: ${line.report.fallback}`);
    }
  }
  out.push('per country:');
  for (const line of okLines) {
    const r = line.report;
    out.push(
      `  ${r.id} ${r.name}: zones=${r.playable} regions=${r.regions} insets=${r.insets} bytes=${r.bytes} gzip=${line.gzipBytes ?? 0} attempts=${r.attempts} ms=${line.ms}`,
    );
  }
  if (groups !== null) {
    out.push(`regions: ${regionOrdered.filter((r) => r.report.ok).length} included, ${failedRegions.length} left out`);
    for (const id of failedRegions) {
      const line = regionById.get(id);
      out.push(`region left out: ${id} ${line?.report.name ?? ''}: ${line?.report.error ?? 'worker-failed'}`);
    }
    for (const line of regionOrdered) {
      const r = line.report;
      if (!r.ok) continue;
      out.push(`region ${r.id} ${r.name}: countries=${r.countriesZones} provinces=${r.provincesZones} omitted=${r.omitted} excludedCountries=${r.excludedCountries} excludedProvinces=${r.excludedProvinces} bytes=${r.bytes} gzip=${line.gzipBytes ?? 0} ms=${line.ms}`);
      if (r.leftOut.length > 0) out.push(`  left out: ${r.leftOut.join(', ')}`);
    }
  }
  deps.stdout(out.join('\n') + '\n');
  return totalBytes > MAX_TOTAL_BYTES || failedLines.length > 0 || failedRegions.length > 0 ? 1 : 0;
}

async function main(): Promise<number> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  return runLibrary(process.argv.slice(2), {
    root,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}

// Run only as a script, never when a test imports runLibrary.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = await main();
}
