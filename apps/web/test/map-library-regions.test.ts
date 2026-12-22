import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkPackage } from '@mbrg/shared';
import { parseCuration } from '@mbrg/build-map/importer';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import {
  excludedZoneNames,
  libraryRegionRequest,
  libraryRegionThumbUrl,
  libraryRegionUrl,
  parseLibraryIndex,
  parseLibraryRegion,
  readLibraryIndex,
  readLibraryRegion,
  regionLibraryMap,
  searchLibraryRegions,
  type LibraryRegion,
} from '../src/core/map-library';
import { parsePackage } from '../src/core/package';
import { inflateStream } from '../src/ui/load';

const LIBRARY = new URL('../public/library/', import.meta.url);
const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));

function readRegion(id: string): LibraryRegion {
  const parsed = readLibraryRegion(readLibrary(`regions/${id}.json`));
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  return parsed.value;
}

function regionWithParts(id: string): LibraryRegion[] {
  const target = readRegion(id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map(readRegion)];
}

async function convertRequest(request: Extract<JobRequest, { job: 'convert' }>) {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined) throw new Error('the convert job produced no result');
  if (!done.ok) throw new Error(`convert failed: ${JSON.stringify(done).slice(0, 1000)}`);
  const files = done.package.files;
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
  const map = JSON.parse(new TextDecoder().decode(files['map.json'])) as {
    territories: { id: number; owner: number; neighbors: number[] }[];
  };
  const presentation = JSON.parse(new TextDecoder().decode(files['presentation.json'])) as { factions: { id: number; name: string }[] };
  return { result: done.package, map, presentation, values: decoded.value.values };
}

function expectReachable(map: { territories: { id: number; neighbors: number[] }[] }): void {
  const byId = new Map(map.territories.map((t) => [t.id, t]));
  const seen = new Set<number>([map.territories[0]!.id]);
  const queue = [map.territories[0]!.id];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const neighbor of byId.get(id)!.neighbors) {
      if (!seen.has(neighbor)) {
        seen.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  expect(seen.size).toBe(map.territories.length);
}

describe('spec 052 map library regions: index, search and files', () => {
  it('indexes whole continents and subregions with Spanish names, continent, mode counts and bytes', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    expect(index.ok).toBe(true);
    if (!index.ok) return;
    expect(index.value.regions.length).toBeGreaterThanOrEqual(20);
    const europe = index.value.regions.find((entry) => entry.id === 'europe')!;
    expect(europe).toMatchObject({ id: 'europe', name: 'Europa', continent: 'Europa' });
    const europeFile = readRegion('europe');
    expect(europe.modes.countries).toBe(europeFile.countries.length - europeFile.modes.countries.exclude.length);
    expect(europe.modes.provinces).toBeUndefined();
    expect(europe.bytes).toBeGreaterThan(readLibrary('regions/europe.json').length);
    const west = index.value.regions.find((entry) => entry.id === 'europe-west')!;
    expect(west).toMatchObject({ id: 'europe-west', name: 'Europa Occidental', continent: 'Europa' });
    expect(west.modes.countries).toBe(10);
    expect(west.modes.provinces).toBeGreaterThan(west.modes.countries);
    expect(west.modes.provinces).toBe(200);
    expect(west.bytes).toBe(readLibrary('regions/europe-west.json').length);
    expect(libraryRegionUrl('europe-east')).toBe('/library/regions/europe-east.json');
    expect(libraryRegionThumbUrl('europe-east', 'provinces')).toBe('/library/thumbs/europe-east-provinces.svg');
    for (const entry of index.value.regions) {
      const modes: ('countries' | 'provinces')[] = entry.modes.provinces === undefined ? ['countries'] : ['countries', 'provinces'];
      for (const mode of modes) {
        const svg = readFileSync(new URL(`../public/library/thumbs/${entry.id}-${mode}.svg`, import.meta.url), 'utf8');
        expect(svg.startsWith('<svg '), `${entry.id}-${mode}`).toBe(true);
        expect(svg.length, `${entry.id}-${mode}`).toBeLessThan(7000);
        expect(svg, `${entry.id}-${mode}`).toContain('<path ');
      }
    }
    expect(searchLibraryRegions(index.value.regions, 'EUROPA').map((r) => r.id)).toContain('europe-west');
    expect(searchLibraryRegions(index.value.regions, 'asia del sur').map((r) => r.id)).toContain('asia-south');
    expect(searchLibraryRegions(index.value.regions, '  ').length).toBe(index.value.regions.length);
    expect(searchLibraryRegions(index.value.regions, 'zzzz')).toStrictEqual([]);
  });

  it('keeps reading nine index without regions and rejects malformed region entries', () => {
    const entry = { id: 'ES', name: 'España', zones: 4, regions: 2, bytes: 10 };
    expect(parseLibraryIndex({ v: 1, countries: [entry] })).toMatchObject({ ok: true, value: { regions: [] } });
    const region = { id: 'europe', name: 'Europa', continent: 'Europa', modes: { countries: 42 }, bytes: 10 };
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [region] }).ok).toBe(true);
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [region, region] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [{ ...region, id: 'Europe' }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [{ ...region, modes: { countries: 0 } }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [{ ...region, modes: { countries: 2, provinces: 0 } }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [{ ...region, bytes: -1 }] }).ok).toBe(false);
  });

  it('parses every region file, with unique province names and valid inset scales', () => {
    const dir = new URL('../public/library/regions/', import.meta.url);
    expect(existsSync(dir)).toBe(true);
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    for (const entry of index.value.regions) {
      const parsed = readLibraryRegion(readLibrary(`regions/${entry.id}.json`));
      expect(parsed.ok, entry.id).toBe(true);
      if (!parsed.ok) continue;
      const region = parsed.value;
      expect(region.id).toBe(entry.id);
      expect(region.name).toBe(entry.name);
      expect(region.continent).toBe(entry.continent);
      if (region.zones.length > 0) {
        const names = region.zones.map((z) => z.name);
        expect(new Set(names).size, `${entry.id} repeated names`).toBe(names.length);
      }
      if (region.parts.length === 0) {
        expect(region.modes.provinces).toBeDefined();
        for (const mode of [region.modes.countries, region.modes.provinces!]) {
          for (const inset of mode.insets) {
            if (inset.scale !== undefined) {
              expect(inset.scale).toBeGreaterThan(0);
              expect(inset.scale).toBeLessThanOrEqual(1);
            }
          }
        }
      } else {
        expect(region.modes.provinces).toBeUndefined();
      }
    }
  });

  it('lists far territories left out of countries mode (Guiana, Canaries, Hawaii...) and keeps them out of the merged shape', () => {
    const europe = readRegion('europe');
    expect(europe.modes.countries.leftOut.join(' | ')).toContain('Guayana Francesa (Francia)');
    expect(europe.modes.countries.leftOut.join(' | ')).toContain('Las Palmas (España)');
    expect(europe.modes.countries.omit.length).toBeGreaterThan(0);
    const americaNorth = readRegion('america-north');
    expect(americaNorth.modes.countries.leftOut.join(' | ')).toContain('Hawái (Estados Unidos)');
    expect(americaNorth.modes.countries.omit.some((key) => key.startsWith('US:'))).toBe(true);
    // Countries with fewer than four provinces (not in the single-country library) are in the region files when readable.
    for (const [regionId, countryId] of [
      ['europe-west', 'LU'],
      ['europe-west', 'MC'],
      ['asia-west', 'CY'],
      ['africa-south', 'LS'],
      ['africa-south', 'SZ'],
      ['asia-west', 'QA'],
      ['africa-west', 'GM'],
      ['oceania-pacific', 'KI'],
    ] as const) {
      const region = readRegion(regionId);
      expect(region.zones.some((z) => z.country === countryId), `${regionId}:${countryId}`).toBe(true);
      expect(region.countries.some((c) => c.id === countryId), `${regionId}:${countryId}`).toBe(true);
      expect(region.modes.countries.exclude, `${regionId}:${countryId} countries excluded`).not.toContain(countryId);
      const ownKeys = new Set(region.zones.filter((z) => z.country === countryId).map((z) => z.key));
      expect(region.modes.provinces!.exclude.filter((key) => ownKeys.has(key)), `${regionId}:${countryId} provinces excluded`).toStrictEqual([]);
    }
    const map = regionLibraryMap(regionWithParts('europe'), 'europe', 'countries');
    expect(map.zones.every((z) => !z.key.includes(':'))).toBe(true);
    const fr = map.zones.find((z) => z.name === 'Francia')!;
    expect(fr.polygons.every((p) => p.outer.every(([lon]) => lon > -15 && lon < 20))).toBe(true);
  });
});

describe('spec 052 map library regions: conversion requests', () => {
  it('builds countries and provinces requests, refuses provinces on a whole continent, and uses neutral curation', async () => {
    const regions = regionWithParts('europe-west');
    const countriesReq = libraryRegionRequest(regions, 'europe-west', { name: 'Europa Occidental', mode: 'countries' });
    const countriesCuration = parseCuration(new TextEncoder().encode(countriesReq.curation), 'curation.json');
    expect(countriesCuration.ok).toBe(true);
    if (countriesCuration.ok) expect(countriesCuration.value.factions).toHaveLength(10);
    const provincesReq = libraryRegionRequest(regions, 'europe-west', { name: 'Europa Occidental', mode: 'provinces' });
    const west = readRegion('europe-west');
    const provincesCuration = parseCuration(new TextEncoder().encode(provincesReq.curation), 'curation.json');
    expect(provincesCuration.ok).toBe(true);
    if (provincesCuration.ok) {
      expect(provincesCuration.value.factions).toHaveLength(west.zones.length - west.modes.provinces!.exclude.length);
      expect(new Set(provincesCuration.value.factions.map((f) => f.name)).size).toBe(provincesCuration.value.factions.length);
    }
    const wholeRegions = regionWithParts('europe');
    expect(() => libraryRegionRequest(wholeRegions, 'europe', { name: 'Europa', mode: 'provinces' })).toThrow(RangeError);
    expect(() => regionLibraryMap(wholeRegions, 'unknown', 'countries')).toThrow(RangeError);
    expect(() => regionLibraryMap(regions, 'europe-west', 'countries')).not.toThrow();
  });

  it(
    'converts Europe by countries: one zone per country, merged shapes, full package and every zone reachable',
    async () => {
      const regions = regionWithParts('europe');
      const target = readRegion('europe');
      const request = libraryRegionRequest(regions, 'europe', { name: 'Europa', mode: 'countries' });
      const converted = await convertRequest(request);
      expect(converted.result.territories).toBe(target.modes.countries.exclude.length === 0 ? target.countries.length : target.countries.length - target.modes.countries.exclude.length);
      expect(converted.result.factions).toBe(converted.result.territories);
      const names = converted.presentation.factions.map((f) => f.name);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toEqual(expect.arrayContaining(['España', 'Francia', 'Reino Unido', 'Irlanda', 'Islandia', 'Portugal', 'Luxemburgo']));
      expectReachable(converted.map);
      // Countries mode never exposes province factions: each faction owns exactly one territory.
      const owners = new Set(converted.map.territories.map((t) => t.owner));
      expect(owners.size).toBe(converted.map.territories.length);
      const leftOut = target.modes.countries.leftOut.join(' | ');
      expect(leftOut).toContain('Guayana Francesa (Francia)');
      expect(leftOut).toContain('Las Palmas (España)');
      // Russia in Europe is the European part only; in whole Asia it is the whole country.
      const europeEast = regionLibraryMap(regionWithParts('europe-east'), 'europe-east', 'provinces');
      const ruEast = europeEast.zones.filter((z) => z.key.startsWith('RU:'));
      expect(ruEast.length).toBeGreaterThan(40);
      expect(ruEast.length).toBeLessThan(85);
      expect(ruEast.some((z) => z.name.includes('Chukotka'))).toBe(false);
      const asiaTarget = readRegion('asia');
      expect(asiaTarget.zones.filter((z) => z.country === 'RU')).toHaveLength(85);
      const asia = regionLibraryMap(regionWithParts('asia'), 'asia', 'countries');
      const russia = asia.zones.find((z) => z.key === 'RU')!;
      expect(russia).toBeDefined();
      expect(russia.polygons.length).toBeGreaterThan(ruEast.flatMap((z) => z.polygons).length / 2);
      expect(asia.zones).toHaveLength(52);
    },
    180_000,
  );

  it(
    'converts Eastern Europe by provinces: one faction per province, unique names and every zone reachable',
    async () => {
      const regions = regionWithParts('europe-east');
      const target = readRegion('europe-east');
      const request = libraryRegionRequest(regions, 'europe-east', { name: 'Europa Oriental', mode: 'provinces' });
      const converted = await convertRequest(request);
      const expected = target.zones.length - target.modes.provinces!.exclude.length;
      expect(converted.result.territories).toBe(expected);
      expect(converted.result.factions).toBe(expected);
      const names = converted.presentation.factions.map((f) => f.name);
      expect(new Set(names).size).toBe(names.length);
      expect(names.length).toBeGreaterThan(150);
      expectReachable(converted.map);
    },
    180_000,
  );

  it('keeps excluded zones in the region map exclude list and reports their names', () => {
    const south = readRegion('europe-south');
    expect(south.modes.provinces!.exclude.length).toBeGreaterThan(0);
    const map = regionLibraryMap(regionWithParts('europe-south'), 'europe-south', 'provinces');
    expect(map.exclude).toStrictEqual(south.modes.provinces!.exclude);
    expect(excludedZoneNames(map).length).toBeGreaterThan(0);
  });
});
