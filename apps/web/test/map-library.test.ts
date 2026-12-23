import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isValidColor, isValidName, checkPackage } from '@mbrg/shared';
import { convertMap, parseCuration, rotateContextBytes, type Curation } from '@mbrg/build-map/importer';
import { buildMainView } from '../../../tools/build-map/src/importer/views';
import { convertedTouching, okLabDistance, touchingAdjacency, type ColorFaction } from '../../../tools/build-map/src/library/colors';
import { distinctFactionColors } from '../src/core/colors';
import { checkBrowserCuration } from '../src/core/import-curation';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import {
  excludedZoneNames,
  libraryCountryUrl,
  libraryRequest,
  parseLibraryCountry,
  parseLibraryIndex,
  readLibraryCountry,
  readLibraryIndex,
  readLibraryRegion,
  regionLibraryMap,
  searchLibraryCountries,
  type LibraryMap,
} from '../src/core/map-library';
import { inventedMap } from '../src/core/invented-map';
import { parsePackage } from '../src/core/package';
import { inflateStream } from '../src/ui/load';

const LIBRARY = new URL('../public/library/', import.meta.url);
const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));
const contextBlob = (): Blob => {
  const bytes = readLibrary('context.geojson');
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};
const rotateContext = (bytes: Uint8Array, shift: number): Uint8Array => {
  const rotated = rotateContextBytes(bytes, shift);
  if (!rotated.ok) throw new Error(JSON.stringify(rotated.errors));
  return rotated.value;
};

async function convertToPackage(request: Extract<JobRequest, { job: 'convert' }>): Promise<Extract<JobResults['convert'], { ok: true }>> {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined) throw new Error('the convert job produced no result');
  if (!done.ok) throw new Error(`convert failed: ${JSON.stringify(done)}`);
  return done;
}

async function expectValidPackage(request: Extract<JobRequest, { job: 'convert' }>): Promise<{ territories: number; land: number; factions: number; width: number; height: number }> {
  const result = await convertToPackage(request);
  const files = result.package.files;
  const decoded = await parsePackage(
    {
      map: new TextDecoder().decode(files['map.json']),
      presentation: new TextDecoder().decode(files['presentation.json']),
      image: files['ids.png'],
    },
    inflateStream,
  );
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) throw new Error(JSON.stringify(decoded));
  const errors = checkPackage(decoded.value.map, decoded.value.presentation, decoded.value.width, decoded.value.height, decoded.value.values);
  expect(errors).toStrictEqual([]);
  const map = JSON.parse(new TextDecoder().decode(files['map.json'])) as { territories: { owner?: number }[] };
  const land = map.territories.filter((t) => t.owner !== undefined).length;
  return {
    territories: result.package.territories,
    land,
    factions: result.package.factions,
    width: result.package.width,
    height: result.package.height,
  };
}

function validMap(): LibraryMap {
  const bytes = readLibrary('countries/ES.json');
  const parsed = readLibraryCountry(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function rawEs(): Record<string, any> {
  return JSON.parse(new TextDecoder().decode(readLibrary('countries/ES.json'))) as Record<string, any>;
}

function insetKeysOf(map: LibraryMap): Set<string> {
  const keys = new Set<string>();
  for (const inset of map.insets) {
    for (const filter of inset.select) {
      if ('in' in filter) for (const value of filter.in) keys.add(String(value));
      else if ('eq' in filter) keys.add(String(filter.eq));
    }
  }
  return keys;
}

/** True when a projected ring has positive-area overlap with the frame [0, side]^2. */
function ringTouchesFrame(pts: readonly (readonly [number, number])[], side: number): boolean {
  const segment = (x1: number, y1: number, x2: number, y2: number): boolean => {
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
  const pointIn = (x: number, y: number): boolean => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]!;
      const [xj, yj] = pts[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    if (x1 > 0 && x1 < side && y1 > 0 && y1 < side) return true;
    const [x2, y2] = pts[(i + 1) % pts.length]!;
    if (segment(x1, y1, x2, y2)) return true;
  }
  for (const [cx, cy] of [[0, 0], [side, 0], [side, side], [0, side]] as const) if (pointIn(cx, cy)) return true;
  return false;
}

/** Names of selected zones shown in an inset whose real position still overlaps the main frame. */
function insetZonesInsideMainFrame(map: LibraryMap): string[] {
  if (map.insets.length === 0) return [];
  const excluded = new Set(map.exclude);
  const insetKeys = insetKeysOf(map);
  const mainZones = map.zones.filter((z) => !excluded.has(z.key) && !insetKeys.has(z.key));
  const units = mainZones.map((z) => ({
    key: z.key,
    kind: 'land' as const,
    polygons: z.polygons.map((p) => ({
      outer: { coords: p.outer as [number, number][] },
      holes: p.holes.map((h) => ({ coords: h as [number, number][] })),
    })),
  }));
  const built = buildMainView({ units: units as never, params: map.params as never });
  if (!built.ok) return [`main-view:${built.errors[0]?.kind ?? 'error'}`];
  const view = built.value;
  const bad: string[] = [];
  for (const zone of map.zones) {
    if (excluded.has(zone.key) || !insetKeys.has(zone.key)) continue;
    for (const polygon of zone.polygons) {
      const pts = view.ringToUV ? view.ringToUV(polygon.outer) : polygon.outer.map(([lon, lat]) => view.toUV(lon, lat));
      if (ringTouchesFrame(pts, map.params.side)) {
        bad.push(`${zone.key}=${zone.name}`);
        break;
      }
    }
  }
  return bad;
}

describe('spec 052 map library readers and search', () => {
  it('reads and validates the generated index and searches without accents or case', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    expect(index.ok).toBe(true);
    if (!index.ok) return;
    expect(index.value.countries.length).toBeGreaterThanOrEqual(150);
    const es = index.value.countries.find((c) => c.id === 'ES');
    expect(es).toMatchObject({ id: 'ES', name: 'España', zones: 52, regions: 19 });
    expect(es!.bytes).toBe(readLibrary('countries/ES.json').length);
    expect(searchLibraryCountries(index.value.countries, 'ESPANA').map((c) => c.id)).toContain('ES');
    expect(searchLibraryCountries(index.value.countries, 'mexico').map((c) => c.id)).toContain('MX');
    expect(searchLibraryCountries(index.value.countries, '  francia ').map((c) => c.id)).toContain('FR');
    expect(searchLibraryCountries(index.value.countries, 'zzzz')).toStrictEqual([]);
    expect(searchLibraryCountries(index.value.countries, '  ').length).toBe(index.value.countries.length);
    expect(libraryCountryUrl('ES')).toBe('/library/countries/ES.json');
  });

  it('rejects a malformed index', () => {
    expect(parseLibraryIndex(null).ok).toBe(false);
    expect(parseLibraryIndex({ v: 2, countries: [] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: 'x' }).ok).toBe(false);
    const entry = { id: 'ES', name: 'España', zones: 4, regions: 2, bytes: 10 };
    expect(parseLibraryIndex({ v: 1, countries: [entry] }).ok).toBe(true);
    expect(parseLibraryIndex({ v: 1, countries: [entry, entry] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [{ ...entry, id: 'esp' }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [{ ...entry, name: ' España' }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [{ ...entry, zones: 1 }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [{ ...entry, regions: 4 }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [{ ...entry, bytes: -1 }] }).ok).toBe(false);
    expect(readLibraryIndex(new TextEncoder().encode('{')).ok).toBe(false);
    expect(readLibraryIndex(Uint8Array.of(0xff)).ok).toBe(false);
  });

  it('decodes the Spain file with its zones, regions, inset and closed rings', () => {
    const map = validMap();
    expect(map.id).toBe('ES');
    expect(map.name).toBe('España');
    expect(map.zones).toHaveLength(52);
    expect(map.exclude).toStrictEqual([]);
    expect(map.regions).toHaveLength(19);
    expect(map.insets).toHaveLength(1);
    expect(map.params).toMatchObject({ projection: 'laea' });
    expect(map.params.side).toBeGreaterThanOrEqual(2048);
    expect(map.params.tiling).not.toBe(false);
    expect(map.params.tiling).toMatchObject({ targetTiles: 78 });
    expect(map.seas).toHaveLength(2);
    expect(map.rotation).toBeUndefined();
    expect(map.params.margin).toBeGreaterThanOrEqual(0.02);
    expect(map.params.minPieceSize).toBeGreaterThanOrEqual(1);
    expect(map.params.minPieceSize).toBeLessThanOrEqual(40);
    expect(map.zones.some((z) => z.name === 'Madrid')).toBe(true);
    const madrid = map.zones.find((z) => z.name === 'Madrid')!;
    expect(madrid.region).toBe('Madrid');
    expect(madrid.polygons.length).toBeGreaterThan(0);
    for (const polygon of madrid.polygons) {
      expect(polygon.outer.length).toBeGreaterThanOrEqual(4);
      expect(polygon.outer[0]).toStrictEqual(polygon.outer.at(-1));
    }
  });

  it('reports excluded zones by name and reads countries without regions', () => {
    const sc = readLibraryCountry(readLibrary('countries/SC.json'));
    expect(sc.ok).toBe(true);
    if (!sc.ok) return;
    // Sea and context let every single-country zone fit now (no excluded zones in the library).
    expect(sc.value.exclude).toStrictEqual([]);
    expect(excludedZoneNames(sc.value)).toStrictEqual([]);
    const first = sc.value.zones[0]!;
    expect(excludedZoneNames({ ...sc.value, exclude: [first.key] })).toStrictEqual([first.name]);
    const id = readLibraryCountry(readLibrary('countries/ID.json'));
    expect(id.ok).toBe(true);
    if (!id.ok) return;
    expect(id.value.regions).toStrictEqual([]);
    expect(id.value.zones.every((z) => z.region === undefined)).toBe(true);
  });

  it('uses Spanish region names and keeps US, PT, EC, FR and MY complete with readable insets, widening maps when needed', () => {
    const regionOf = (id: string): string[] => {
      const read = readLibraryCountry(readLibrary(`countries/${id}.json`));
      if (!read.ok) throw new Error(`${id}: ${read.error}`);
      return [...read.value.regions];
    };
    expect(regionOf('ES')).toEqual(expect.arrayContaining(['Canarias', 'Navarra', 'Comunidad Valenciana']));
    expect(regionOf('ES')).not.toContain('Canary Is.');
    expect(regionOf('IT')).toEqual(expect.arrayContaining(['Sicilia', 'Apulia', 'Piamonte', 'Cerdeña']));
    expect(regionOf('US')).toEqual(expect.arrayContaining(['Oeste', 'Medio Oeste', 'Nordeste', 'Sur']));
    expect(regionOf('FR')).toEqual(expect.arrayContaining(['Guayana Francesa', 'Altos de Francia', 'Isla de Francia']));
    for (const id of ['US', 'PT', 'EC', 'FR']) {
      const read = readLibraryCountry(readLibrary(`countries/${id}.json`));
      if (!read.ok) throw new Error(`${id}: ${read.error}`);
      expect(read.value.exclude, id).toStrictEqual([]);
      expect(read.value.insets.length, id).toBeGreaterThan(0);
      expect(read.value.params.margin, id).toBeGreaterThanOrEqual(0.02);
      // Widening the canvas keeps the base main pixel scale (and the 2048 base side parity).
      expect((1 + 2 * read.value.params.margin) / read.value.params.side, id).toBeCloseTo(1.04 / 2048, 12);
      expect(read.value.params.side, id).toBeGreaterThanOrEqual(2048);
    }
    for (const id of ['ES', 'PT', 'EC', 'FR']) {
      const read = readLibraryCountry(readLibrary(`countries/${id}.json`));
      if (!read.ok) throw new Error(`${id}: ${read.error}`);
      expect(read.value.insets.some((inset) => inset.scale !== undefined && inset.scale < 1), id).toBe(true);
    }
    for (const id of ['MU', 'SB']) {
      const read = readLibraryCountry(readLibrary(`countries/${id}.json`));
      if (!read.ok) throw new Error(`${id}: ${read.error}`);
      expect(read.value.exclude, id).toStrictEqual([]);
      expect(read.value.params.margin, id).toBeGreaterThanOrEqual(0.02);
      expect(read.value.insets.some((inset) => inset.scale !== undefined && inset.scale < 1), id).toBe(true);
    }
    const my = readLibraryCountry(readLibrary('countries/MY.json'));
    if (!my.ok) throw new Error(my.error);
    expect(my.value.exclude).toStrictEqual([]);
    expect(my.value.insets.length).toBe(0);
    const insetOf = (id: string, key: string): [number, number] => {
      const read = readLibraryCountry(readLibrary(`countries/${id}.json`));
      if (!read.ok) throw new Error(`${id}: ${read.error}`);
      const inset = read.value.insets.find((entry) => entry.select.some((filter) => 'in' in filter && filter.in.map(String).includes(key)));
      if (inset === undefined) throw new Error(`${id}: no inset for ${key}`);
      return inset.at;
    };
    const esInset = insetOf('ES', 'ESP-5842');
    expect(esInset[0]).toBeLessThan(512);
    expect(esInset[1]).toBeGreaterThan(1024);
    const hawaii = insetOf('US', 'USA-3517');
    expect(hawaii[0]).toBeLessThan(1024);
    expect(hawaii[1]).toBeGreaterThan(512);
    // Alaska's real position overlaps the main frame, so it is drawn in the main body (never duplicated in an inset).
    const us = readLibraryCountry(readLibrary('countries/US.json'));
    if (!us.ok) throw new Error(us.error);
    const usInsetKeys = us.value.insets.flatMap((inset) =>
      inset.select.flatMap((filter) => ('in' in filter ? filter.in.map(String) : [])),
    );
    expect(usInsetKeys).not.toContain('USA-3563');
    expect(usInsetKeys).toContain('USA-3517');
    const azores = insetOf('PT', 'PRT-735');
    expect(azores[0]).toBeLessThan(512);
    expect(insetOf('EC', 'ECU-1270')[0]).toBeLessThan(512);
  });

  it('has no repeated zone names in any country, keeps the base pixel scale with valid margins and only shrinks insets within (0, 1]', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    const raised: string[] = [];
    for (const entry of index.value.countries) {
      const parsed = readLibraryCountry(readLibrary(`countries/${entry.id}.json`));
      expect(parsed.ok, entry.id).toBe(true);
      if (!parsed.ok) continue;
      const names = parsed.value.zones.map((zone) => zone.name);
      expect(new Set(names).size, `${entry.id} repeated zone names`).toBe(names.length);
      for (const name of names) expect(isValidName(name), `${entry.id}: ${name}`).toBe(true);
      if (parsed.value.params.margin > 0.05) raised.push(entry.id);
      expect(parsed.value.params.margin, entry.id).toBeGreaterThanOrEqual(0.02);
      expect(parsed.value.params.margin, entry.id).toBeLessThanOrEqual(0.5);
      expect(parsed.value.params.side, entry.id).toBeGreaterThanOrEqual(2048);
      expect(parsed.value.params.side, entry.id).toBeLessThanOrEqual(4096);
      expect((1 + 2 * parsed.value.params.margin) / parsed.value.params.side, entry.id).toBeCloseTo(1.04 / 2048, 12);
      expect(parsed.value.params.crop, `${entry.id} crop`).toBeDefined();
      const crop = parsed.value.params.crop!;
      expect(crop.x, `${entry.id} crop x`).toBeGreaterThanOrEqual(0);
      expect(crop.y, `${entry.id} crop y`).toBeGreaterThanOrEqual(0);
      expect(crop.width, `${entry.id} crop width`).toBeGreaterThan(0);
      expect(crop.height, `${entry.id} crop height`).toBeGreaterThan(0);
      expect(crop.x + crop.width, `${entry.id} crop right`).toBeLessThanOrEqual(parsed.value.params.side);
      expect(crop.y + crop.height, `${entry.id} crop bottom`).toBeLessThanOrEqual(parsed.value.params.side);
      expect(crop.width, `${entry.id} crop within frame`).toBeLessThanOrEqual(parsed.value.params.side);
      expect(crop.height, `${entry.id} crop within frame`).toBeLessThanOrEqual(parsed.value.params.side);
      for (const inset of parsed.value.insets) {
        if (inset.scale !== undefined) {
          expect(inset.scale, entry.id).toBeGreaterThan(0);
          expect(inset.scale, entry.id).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(raised).toEqual(expect.arrayContaining(['EC', 'ES', 'FR', 'MU']));
    const es = readLibraryCountry(readLibrary('countries/ES.json'));
    if (!es.ok) throw new Error(es.error);
    expect(es.value.params.margin).toBeGreaterThan(0.02);
    expect(es.value.params.side).toBeGreaterThan(2048);
    expect(es.value.insets).toHaveLength(1);
    expect(es.value.insets[0]!.scale).toBeGreaterThan(0);
    expect(es.value.insets[0]!.scale).toBeLessThanOrEqual(1);
    const lv = readLibraryCountry(readLibrary('countries/LV.json'));
    if (!lv.ok) throw new Error(lv.error);
    expect(lv.value.zones.filter((zone) => zone.name === 'Valmiera')).toHaveLength(1);
    const ar = readLibraryCountry(readLibrary('countries/AR.json'));
    if (!ar.ok) throw new Error(ar.error);
    expect(ar.value.zones.map((zone) => zone.name)).toContain('Buenos Aires (ciudad)');
  });

  it('never shows a selected zone in an inset while its real position overlaps the main frame (all 200 countries and every region map)', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    expect(index.value.countries).toHaveLength(200);
    const problems: string[] = [];
    const check = (label: string, map: LibraryMap): void => {
      for (const bad of insetZonesInsideMainFrame(map)) problems.push(`${label}: ${bad}`);
    };
    for (const entry of index.value.countries) {
      const parsed = readLibraryCountry(readLibrary(`countries/${entry.id}.json`));
      if (!parsed.ok) throw new Error(`${entry.id}: ${parsed.error}`);
      check(entry.id, parsed.value);
    }
    for (const entry of index.value.regions) {
      const target = (() => {
        const parsed = readLibraryRegion(readLibrary(`regions/${entry.id}.json`));
        if (!parsed.ok) throw new Error(`${entry.id}: ${parsed.error}`);
        return parsed.value;
      })();
      const regions =
        target.parts.length === 0
          ? [target]
          : [target, ...target.parts.map((part) => {
              const parsed = readLibraryRegion(readLibrary(`regions/${part}.json`));
              if (!parsed.ok) throw new Error(`${part}: ${parsed.error}`);
              return parsed.value;
            })];
      check(`${entry.id}-countries`, regionLibraryMap(regions, entry.id, 'countries'));
      if (target.modes.provinces !== undefined) check(`${entry.id}-provinces`, regionLibraryMap(regions, entry.id, 'provinces'));
    }
    expect(problems).toStrictEqual([]);
  });

  it('rejects malformed country files with a path-like error', () => {
    const expectFail = (change: (raw: Record<string, any>) => void): string => {
      const raw = rawEs();
      change(raw);
      const parsed = parseLibraryCountry(raw);
      expect(parsed.ok).toBe(false);
      return parsed.ok ? '' : parsed.error;
    };
    expect(expectFail((raw) => (raw.v = 2))).toBe('country.v');
    expect(expectFail((raw) => (raw.zones[1].k = raw.zones[0].k))).toContain('country.zones[1].k');
    expect(expectFail((raw) => (raw.zones[0].n = ' Nombre'))).toContain('country.zones[0].n');
    expect(expectFail((raw) => (raw.zones[0].col = 'azul'))).toContain('country.zones[0].col');
    expect(expectFail((raw) => (raw.zones[0].extra = 1))).toContain('country.zones[0].extra');
    expect(expectFail((raw) => (raw.regionColors[0] = 'azul'))).toContain('country.regionColors[0]');
    expect(expectFail((raw) => raw.regionColors.pop())).toBe('country.regionColors');
    expect(expectFail((raw) => (raw.geometry[0][1][0][0] = '!!!!'))).toContain('country.geometry[0][1][0][0]');
    expect(expectFail((raw) => raw.geometry.push([0, []]))).toContain('country.geometry');
    expect(expectFail((raw) => raw.exclude.push('NO-EXISTE'))).toContain('country.exclude');
    expect(expectFail((raw) => (raw.params.side = 1))).toBe('country.params.side');
    expect(expectFail((raw) => (raw.params.tiling = 5))).toBe('country.params.tiling');
    expect(expectFail((raw) => (raw.params.crop.x = -1))).toBe('country.params.crop');
    expect(expectFail((raw) => (raw.params.crop.width = 0))).toBe('country.params.crop');
    expect(expectFail((raw) => (raw.params.crop.x = raw.params.side - raw.params.crop.width + 1))).toBe('country.params.crop');
    expect(expectFail((raw) => (raw.params.crop.extra = 1))).toBe('country.params.crop.extra');
    expect(expectFail((raw) => (raw.params.crop = 'crop'))).toBe('country.params.crop');
    // Region plans store tiling as a plain object after JSON serialisation (`{ zones: {} }`), which is valid.
    const tiled = rawEs();
    tiled.params.tiling = { zones: {} };
    expect(parseLibraryCountry(tiled).ok).toBe(true);
    expect(expectFail((raw) => (raw.insets[0].at = [1.5, 2]))).toContain('country.insets[0].at');
    for (const bad of [0, -0.1, 1.01, '0.5']) {
      expect(expectFail((raw) => (raw.insets[0].scale = bad)), String(bad)).toBe('country.insets[0].scale');
    }
    expect(expectFail((raw) => raw.geometry.shift())).toContain('country.geometry[zone:');
    expect(expectFail((raw) => (raw.extra = 1))).toContain('country');
  });

  it('keeps checkBrowserCuration rejecting context, flags and tiling names while allowing insets', () => {
    const base = {
      primary: 'p.geojson',
      context: [],
      columns: { key: 'code', name: ['name'] },
      select: [],
      exclude: [],
      params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea' },
      units: {},
      territoryNames: {},
      factions: [],
      seas: [],
      insets: [],
    };
    const check = (change: (value: Record<string, any>) => void): string[] => {
      const value = JSON.parse(JSON.stringify(base)) as Record<string, any>;
      change(value);
      const parsed = parseCuration(new TextEncoder().encode(JSON.stringify(value)), 'c.json');
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
      return checkBrowserCuration(parsed.value as Curation).errors.map((e) => e.path);
    };
    expect(check((v) => (v.context = ['other.geojson']))).toContain('context');
    expect(check((v) => (v.flags = { catalogue: 'flags', mapping: {} }))).toContain('flags');
    expect(check((v) => (v.params.tiling = { zones: {}, names: { file: 'n.json', nameProperty: ['name'] } }))).toContain('params.tiling.names');
    expect(check((v) => (v.insets = [{ select: [{ property: 'key', in: ['A'] }], at: [0, 0] }]))).not.toContain('insets');
    expect(check((v) => (v.insets = [{ select: [{ property: 'key', in: ['A'] }], at: [0, 0], scale: 0.5 }]))).not.toContain('insets');
    const parsedBase = parseCuration(new TextEncoder().encode(JSON.stringify(base)), 'c.json');
    if (!parsedBase.ok) throw new Error(JSON.stringify(parsedBase.errors));
    for (const scale of [0, -0.5, 1.5]) {
      const bad: Curation = { ...parsedBase.value, insets: [{ select: [], at: [0, 0], scale }] };
      expect(checkBrowserCuration(bad).errors.map((e) => e.path)).toContain('insets[0].scale');
    }
  });
});

describe('spec 052 libraryRequest', () => {
  it('builds the convert request for zones and regions with unique faction names and colours', async () => {
    const map = validMap();
    const zones = libraryRequest(map, { name: 'Mi España', grouping: 'zones' });
    expect(zones.job).toBe('convert');
    expect(zones.name).toBe('Mi España');
    expect(zones.file).toBeInstanceOf(Blob);
    expect(zones.file.size).toBeGreaterThan(1000);
    const parsedZones = parseCuration(new TextEncoder().encode(zones.curation), 'curation.json');
    expect(parsedZones.ok).toBe(true);
    if (!parsedZones.ok) return;
    expect(parsedZones.value.params.tiling).not.toBe(false);
    expect(parsedZones.value.params.tiling).toMatchObject({ targetTiles: 78 });
    expect(parsedZones.value.context).toStrictEqual([]);
    expect(parsedZones.value.insets).toStrictEqual(map.insets);
    expect(parsedZones.value.exclude).toStrictEqual(map.exclude);
    expect(parsedZones.value.seas).toHaveLength(2);
    expect(zones.context).toBeUndefined();
    // With the shared context Blob, the curation names it (and carries the captured map's rotation if any).
    const withContext = libraryRequest(map, { name: 'España', grouping: 'zones', context: contextBlob() });
    const parsedWith = parseCuration(new TextEncoder().encode(withContext.curation), 'curation.json');
    expect(parsedWith.ok).toBe(true);
    if (parsedWith.ok) expect(parsedWith.value.context).toStrictEqual(['context.geojson']);
    expect(withContext.context).toBeDefined();
    expect(parsedZones.value.factions).toHaveLength(52);
    expect(new Set(parsedZones.value.factions.map((f) => f.name)).size).toBe(52);
    expect(new Set(parsedZones.value.factions.map((f) => f.color)).size).toBe(52);
    for (const faction of parsedZones.value.factions) {
      expect(isValidName(faction.name)).toBe(true);
      expect(isValidColor(faction.color)).toBe(true);
      expect(faction.color).toBe(map.zones.find((z) => z.key === faction.key)?.color);
    }
    expect(parsedZones.value.factionBy).toStrictEqual({ property: 'key' });
    const geojson = JSON.parse(await zones.file.text()) as { type: string; features: { properties: Record<string, unknown> }[] };
    expect(geojson.type).toBe('FeatureCollection');
    expect(geojson.features).toHaveLength(52);
    expect(geojson.features[0]!.properties.key).toBe(map.zones[0]!.key);

    const regions = libraryRequest(map, { name: 'España por regiones', grouping: 'regions' });
    const parsedRegions = parseCuration(new TextEncoder().encode(regions.curation), 'curation.json');
    expect(parsedRegions.ok).toBe(true);
    if (!parsedRegions.ok) return;
    expect(parsedRegions.value.factions).toHaveLength(19);
    expect(parsedRegions.value.factions.map((f) => f.name)).toStrictEqual(map.regions);
    expect(parsedRegions.value.factions.map((f) => f.color)).toStrictEqual(map.regionColors);
    expect(new Set(parsedRegions.value.factions.map((f) => f.color)).size).toBe(19);
    expect(parsedRegions.value.factionBy).toStrictEqual({ property: 'region' });
  });

  it('keeps reading older library files without stored colours and falls back to the distinct palette', () => {
    const raw = rawEs();
    delete raw.regionColors;
    for (const zone of raw.zones as Record<string, unknown>[]) delete zone.col;
    const parsed = parseLibraryCountry(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.zones.every((z) => z.color === undefined)).toBe(true);
    expect(parsed.value.regionColors).toBeUndefined();
    const zones = parseCuration(new TextEncoder().encode(libraryRequest(parsed.value, { name: 'ES', grouping: 'zones' }).curation), 'curation.json');
    expect(zones.ok).toBe(true);
    if (!zones.ok) return;
    expect(zones.value.factions.map((f) => f.color)).toStrictEqual(distinctFactionColors(52));
    const regions = parseCuration(new TextEncoder().encode(libraryRequest(parsed.value, { name: 'ES', grouping: 'regions' }).curation), 'curation.json');
    expect(regions.ok).toBe(true);
    if (regions.ok) expect(regions.value.factions.map((f) => f.color)).toStrictEqual(distinctFactionColors(19));
  });

  it(
    'keeps touching factions clearly different in stored colours across several countries',
    async () => {
      for (const id of ['ES', 'PT', 'FR', 'DE', 'US']) {
        const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
        if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
        const map = parsed.value;
        const request = libraryRequest(map, { name: id, grouping: 'zones', context: contextBlob() });
        const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
        if (!curation.ok) throw new Error(`${id}: ${JSON.stringify(curation.errors)}`);
        const source = new TextEncoder().encode(await request.file.text());
        const outcome = convertMap({
          curation: curation.value,
          primary: { file: curation.value.primary, bytes: source },
          context: [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }],
        });
        if (!outcome.ok) throw new Error(`${id}: conversion failed ${outcome.stage}`);
        const excluded = new Set(map.exclude);
        const playable = map.zones.filter((z) => !excluded.has(z.key));
        expect(playable.every((z) => typeof z.color === 'string'), `${id} stored colours`).toBe(true);
        expect(new Set(playable.map((z) => z.color)).size, `${id} unique colours`).toBe(playable.length);
        const factions: ColorFaction[] = playable.map((z) => ({
          key: z.key,
          polygons: z.polygons.map((p) => ({ outer: p.outer })),
        }));
        const adjacency = touchingAdjacency(factions, convertedTouching(outcome));
        let min = Infinity;
        for (let i = 0; i < factions.length; i++) {
          for (const j of adjacency[i]!) {
            if (j > i) min = Math.min(min, okLabDistance(playable[i]!.color!, playable[j]!.color!));
          }
        }
        expect(min, `${id} minimum OKLab distance between touching factions`).toBeGreaterThanOrEqual(0.11);
      }
    },
    240_000,
  );

  it('keeps excluded zones in the source and curation exclude, and refuses regions on a map without them', async () => {
    const sc = readLibraryCountry(readLibrary('countries/SC.json'));
    if (!sc.ok) throw new Error(sc.error);
    const request = libraryRequest(sc.value, { name: 'Seychelles', grouping: 'zones' });
    const parsed = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.exclude).toStrictEqual(sc.value.exclude);
    expect(parsed.value.factions).toHaveLength(sc.value.zones.length - sc.value.exclude.length);
    const geojson = JSON.parse(await request.file.text()) as { features: { properties: { key: string } }[] };
    expect(geojson.features).toHaveLength(sc.value.zones.length);
    for (const key of sc.value.exclude) expect(geojson.features.filter((f) => f.properties.key === key)).toHaveLength(1);
    const id = readLibraryCountry(readLibrary('countries/ID.json'));
    if (!id.ok) throw new Error(id.error);
    expect(() => libraryRequest(id.value, { name: 'Indonesia', grouping: 'regions' })).toThrow(RangeError);
  });

  it('suffixes duplicate faction names and sanitises image-like request names', () => {
    const map = validMap();
    const zones = map.zones.map((zone, index) => (index < 2 ? { ...zone, name: 'Mismo' } : zone));
    const dup: LibraryMap = { ...map, zones };
    const request = libraryRequest(dup, { name: 'Mapa.png', grouping: 'zones' });
    expect(request.name).toBe('Mapa.png.geojson');
    const parsed = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const names = parsed.value.factions.map((f) => f.name);
    expect(names[0]).toBe('Mismo');
    expect(names[1]).toBe('Mismo (2)');
    expect(new Set(names).size).toBe(names.length);
    const unnamed = libraryRequest(dup, { name: '  ', grouping: 'zones' });
    expect(unnamed.name).toBe('ES.geojson');
  });
});

describe('spec 052 real conversions through runJob', () => {
  it(
    'converts Spain (zones and regions) and checks the package',
    async () => {
      const es = validMap();
      const zones = await expectValidPackage(libraryRequest(es, { name: 'España', grouping: 'zones', context: contextBlob() }));
      expect(zones.factions).toBe(52);
      expect(zones.land).toBe(52);
      expect(zones.territories).toBeGreaterThan(52);
      expect(zones.width).toBe(es.params.crop!.width);
      expect(zones.height).toBe(es.params.crop!.height);
      const regions = await expectValidPackage(libraryRequest(es, { name: 'España regiones', grouping: 'regions', context: contextBlob() }));
      expect(regions.factions).toBe(19);
      expect(regions.land).toBe(52);
      expect(regions.territories).toBeGreaterThan(52);
      expect(regions.width).toBe(es.params.crop!.width);
      expect(regions.height).toBe(es.params.crop!.height);
    },
    120_000,
  );

  it(
    'converts an island country with an inset (Indonesia) and checks the package',
    async () => {
      const id = readLibraryCountry(readLibrary('countries/ID.json'));
      if (!id.ok) throw new Error(id.error);
      const result = await expectValidPackage(libraryRequest(id.value, { name: 'Indonesia', grouping: 'zones', context: contextBlob() }));
      expect(result.factions).toBe(33);
      expect(result.land).toBe(33);
      expect(result.territories).toBeGreaterThan(33);
      expect(result.width).toBe(id.value.params.crop!.width);
      expect(result.height).toBe(id.value.params.crop!.height);
    },
    120_000,
  );

  it(
    'gives coastal single-country maps sea, grey context, scaled insets and rotation-safe neighbours; AZ and MW fall back',
    async () => {
      for (const id of ['ES', 'US', 'AR', 'ID', 'FR']) {
        const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
        expect(parsed.ok, id).toBe(true);
        if (!parsed.ok) continue;
        const map = parsed.value;
        expect(map.seas?.length ?? 0, `${id} seas`).toBeGreaterThan(0);
        expect(map.params.tiling, `${id} tiling`).not.toBe(false);
        expect(map.params.enclosedReach, `${id} enclosed reach`).toBe(1);
        const playable = map.zones.filter((zone) => !map.exclude.includes(zone.key));
        const request = libraryRequest(map, { name: id, grouping: 'zones', context: contextBlob() });
        expect(request.context, `${id} context blob`).toBeDefined();
        if (map.rotation !== undefined) expect(request.contextRotation, `${id} rotation`).toBe(map.rotation);
        const result = await expectValidPackage(request);
        expect(result.factions, id).toBe(playable.length);
        expect(result.land, id).toBe(playable.length);
        expect(result.territories, id).toBeGreaterThan(playable.length);
        expect(result.width, id).toBe(map.params.crop!.width);
        expect(result.height, id).toBe(map.params.crop!.height);
      }
      const us = readLibraryCountry(readLibrary('countries/US.json'));
      if (!us.ok) throw new Error(us.error);
      expect(us.value.rotation).toBeDefined();
      expect(us.value.insets.length).toBeGreaterThan(0);
      const es = readLibraryCountry(readLibrary('countries/ES.json'));
      if (!es.ok) throw new Error(es.error);
      expect(es.value.insets.some((inset) => inset.scale !== undefined && inset.scale < 1)).toBe(true);
      // Unsafe sea candidates (they needed bridge lines) keep their old land-only map and are reported by the CLI.
      for (const id of ['AZ', 'MW']) {
        const fallback = readLibraryCountry(readLibrary(`countries/${id}.json`));
        expect(fallback.ok, id).toBe(true);
        if (!fallback.ok) continue;
        expect(fallback.value.seas, `${id} fallback seas`).toBeUndefined();
        expect(fallback.value.params.tiling, `${id} fallback tiling`).toBe(false);
      }
    },
    180_000,
  );

  it(
    'draws no grey context land inside inset rectangles (single countries, with rotation)',
    async () => {
      for (const id of ['ES', 'FR', 'US']) {
        const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
        if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
        const map = parsed.value;
        expect(map.insets.length, `${id} insets`).toBeGreaterThan(0);
        const convert = async (withContext: boolean) => {
          const request = libraryRequest(map, { name: id, grouping: 'zones', ...(withContext ? { context: contextBlob() } : {}) });
          const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
          if (!curation.ok) throw new Error(`${id}: ${JSON.stringify(curation.errors)}`);
          const source = new TextEncoder().encode(await request.file.text());
          const outcome = convertMap({
            curation: curation.value,
            primary: { file: curation.value.primary, bytes: source },
            context:
              withContext && request.context !== undefined
                ? [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }]
                : [],
          });
          if (!outcome.ok) throw new Error(`${id}: conversion failed ${outcome.stage}`);
          return outcome;
        };
        const withContext = await convert(true);
        const withoutContext = await convert(false);
        expect(withContext.details.views.insets).toHaveLength(map.insets.length);
        let differences = 0;
        let contextPixels = 0;
        const crop = map.params.crop ?? { x: 0, y: 0, width: withContext.width, height: withContext.height };
        const inInset = new Uint8Array(withContext.pixels.length);
        for (const inset of withContext.details.views.insets) {
          const { x, y, w, h } = inset.rect;
          for (let row = 0; row < h; row++) {
            const cy = y + row - crop.y;
            if (cy < 0 || cy >= withContext.height) continue;
            for (let col = 0; col < w; col++) {
              const cx = x + col - crop.x;
              if (cx < 0 || cx >= withContext.width) continue;
              const i = cy * withContext.width + cx;
              inInset[i] = 1;
              if ((withContext.pixels[i] === 0) !== (withoutContext.pixels[i] === 0)) differences++;
            }
          }
        }
        for (let i = 0; i < withContext.pixels.length; i++) {
          if (inInset[i] === 0 && withContext.pixels[i] === 0 && withoutContext.pixels[i] !== 0) contextPixels++;
        }
        expect(differences, `${id} context drawn inside an inset`).toBe(0);
        expect(contextPixels, `${id} grey context outside insets`).toBeGreaterThan(100);
      }
    },
    240_000,
  );

  it(
    'converts an invented map and checks the package',
    async () => {
      const invented = inventedMap(4821, 36);
      const result = await expectValidPackage(libraryRequest(invented, { name: 'Inventado 4821', grouping: 'zones' }));
      expect(result).toStrictEqual({ territories: 36, land: 36, factions: 36, width: 2048, height: 2048 });
    },
    120_000,
  );
});
