import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { checkPackage } from '@mbrg/shared';
import { parseCuration } from '@mbrg/build-map/importer';
import { renderRegionThumb } from '../../../tools/build-map/src/library/thumb';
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
const blobOf = (bytes: Uint8Array): Blob => {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};
const contextBlob = (): Blob => blobOf(readLibrary('context.geojson'));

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
    territories: { id: number; owner?: number; neighbors: number[] }[];
  };
  const presentation = JSON.parse(new TextDecoder().decode(files['presentation.json'])) as {
    factions: { id: number; name: string; color?: string }[];
  };
  return {
    result: done.package,
    map,
    presentation,
    values: decoded.value.values,
    width: decoded.value.width,
    height: decoded.value.height,
  };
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

const SEA_RGB = [0x24, 0x41, 0x4d];
const GREY_RGB = [0xbd, 0xb8, 0xaa];
const BORDER_RGB = [0x1e, 0x27, 0x2b];

function sameRgb(data: Buffer, i: number, rgb: readonly number[]): boolean {
  return data[4 * i] === rgb[0] && data[4 * i + 1] === rgb[1] && data[4 * i + 2] === rgb[2];
}

function decodeThumb(bytes: Uint8Array): { width: number; height: number; data: Buffer; distinct: number; landShare: number; hasSea: boolean } {
  const png = PNG.sync.read(Buffer.from(bytes));
  const distinct = new Set<number>();
  let land = 0;
  let hasSea = false;
  for (let i = 0; i < png.width * png.height; i++) {
    const r = png.data[4 * i]!;
    const g = png.data[4 * i + 1]!;
    const b = png.data[4 * i + 2]!;
    distinct.add((r << 16) | (g << 8) | b);
    if (sameRgb(png.data, i, SEA_RGB)) hasSea = true;
    // Borders are drawn on country pixels only, so they count as land for the land-share comparison.
    else if (!sameRgb(png.data, i, GREY_RGB)) land++;
  }
  return { width: png.width, height: png.height, data: png.data, distinct: distinct.size, landShare: land / (png.width * png.height), hasSea };
}

describe('spec 052 map library regions: index, search and files', () => {
  it('indexes whole continents and subregions with player names, aliases and country search', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    expect(index.ok).toBe(true);
    if (!index.ok) return;
    expect(index.value.regions).toHaveLength(25);
    const europe = index.value.regions.find((entry) => entry.id === 'europe')!;
    expect(europe).toMatchObject({ id: 'europe', name: 'Europa', continent: 'Europa' });
    const europeFile = readRegion('europe');
    expect(europe.modes.countries).toBe(europeFile.countries.length - europeFile.modes.countries.exclude.length);
    expect(europe.modes.provinces).toBeUndefined();
    expect(europe.bytes).toBeGreaterThan(readLibrary('regions/europe.json').length);
    const west = index.value.regions.find((entry) => entry.id === 'europe-west')!;
    expect(west).toMatchObject({ id: 'europe-west', name: 'Europa Occidental', continent: 'Europa' });
    expect(west.modes.countries).toBe(9);
    expect(west.modes.provinces).toBe(185);
    expect(west.bytes).toBe(readLibrary('regions/europe-west.json').length);
    expect(libraryRegionUrl('europe-east')).toBe('/library/regions/europe-east.json');
    expect(libraryRegionThumbUrl('europe-east', 'countries')).toBe('/library/thumbs/europe-east-countries.png');
    expect(libraryRegionThumbUrl('europe-east', 'provinces')).toBe('/library/thumbs/europe-east-provinces.png');
    const byId = new Map(index.value.regions.map((entry) => [entry.id, entry]));
    for (const [id, name] of [
      ['europe-east', 'Europa del Este'],
      ['africa-east', 'África del Este'],
      ['asia-east', 'Asia del Este'],
      ['asia-south-east', 'Sudeste Asiático'],
      ['america-south', 'Sudamérica'],
      ['america-north', 'Norteamérica'],
      ['america-central', 'Centroamérica'],
      ['europe-west', 'Europa Occidental'],
      ['africa-west', 'África Occidental'],
    ] as const) {
      expect(byId.get(id)!.name, id).toBe(name);
    }
    expect(byId.get('oceania')!.aliases).toBeUndefined();
    // Aliases and accent/case-insensitive search.
    for (const [query, id] of [
      ['america del sur', 'america-south'],
      ['sudamerica', 'america-south'],
      ['suramerica', 'america-south'],
      ['america del norte', 'america-north'],
      ['norteamerica', 'america-north'],
      ['america central', 'america-central'],
      ['centroamerica', 'america-central'],
      ['europa oriental', 'europe-east'],
      ['europa del este', 'europe-east'],
      ['sudeste asiatico', 'asia-south-east'],
      ['asia sudoriental', 'asia-south-east'],
      ['oriente medio', 'asia-west'],
      ['oriente proximo', 'asia-west'],
      ['antillas', 'america-caribbean'],
      ['magreb', 'africa-north'],
      ['balcanes', 'europe-south'],
      ['escandinavia', 'europe-north'],
      ['EUROPA DEL ESTE', 'europe-east'],
    ] as const) {
      expect(searchLibraryRegions(index.value.regions, query).map((r) => r.id), query).toContain(id);
    }
    expect(searchLibraryRegions(index.value.regions, 'Polonia').map((r) => r.id)).toEqual(expect.arrayContaining(['europe-east', 'europe']));
    expect(searchLibraryRegions(index.value.regions, 'polonia').every((r) => r.id === 'europe' || r.id === 'europe-east')).toBe(true);
    expect(searchLibraryRegions(index.value.regions, '  ').length).toBe(index.value.regions.length);
    expect(searchLibraryRegions(index.value.regions, 'zzzz')).toStrictEqual([]);
    // A country match ranks after name matches and alias matches.
    const ranked = [
      { id: 'a', name: 'Polonia del Sur', continent: 'X', modes: { countries: 1 }, bytes: 1 },
      { id: 'b', name: 'Otra', continent: 'X', modes: { countries: 1 }, bytes: 1, aliases: ['Polonia'] },
      { id: 'c', name: 'Tercera', continent: 'X', modes: { countries: 1 }, bytes: 1, countries: ['Polonia'] },
    ];
    expect(searchLibraryRegions(ranked, 'polonia').map((r) => r.id)).toStrictEqual(['a', 'b', 'c']);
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
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [{ ...region, aliases: [3] }] }).ok).toBe(false);
    expect(parseLibraryIndex({ v: 1, countries: [entry], regions: [{ ...region, countries: [''] }] }).ok).toBe(false);
  });

  it('parses every region file, with unique province names, valid inset scales and rotation', () => {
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
      if (region.rotation !== undefined) expect(Number.isFinite(region.rotation)).toBe(true);
      if (region.zones.length > 0) {
        const names = region.zones.map((z) => z.name);
        expect(new Set(names).size, `${entry.id} repeated names`).toBe(names.length);
      }
      if (region.parts.length === 0) {
        expect(region.modes.provinces).toBeDefined();
        for (const mode of [region.modes.countries, region.modes.provinces!]) {
          expect(mode.leftOut.length, `${entry.id} readability list`).toBeGreaterThanOrEqual(0);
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

  it('has one PNG thumbnail per region (countries only, <= 10 KB, 480x300, real colours and land share)', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    const dir = new URL('../public/library/thumbs/', import.meta.url);
    const files = readdirSync(dir);
    expect(files.filter((f) => f.endsWith('.svg'))).toStrictEqual([]);
    expect(files.filter((f) => f.includes('-provinces.'))).toStrictEqual([]);
    expect(files.sort()).toStrictEqual(index.value.regions.map((r) => `${r.id}-countries.png`).sort());
    for (const entry of index.value.regions) {
      const file = new URL(`../public/library/thumbs/${entry.id}-countries.png`, import.meta.url);
      const bytes = new Uint8Array(readFileSync(file));
      expect(bytes.length, `${entry.id} bytes`).toBeLessThanOrEqual(10 * 1024);
      expect([...bytes.subarray(0, 8)]).toStrictEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const png = decodeThumb(bytes);
      expect(png.width, `${entry.id} width`).toBe(480);
      expect(png.height, `${entry.id} height`).toBe(300);
      expect(png.distinct, `${entry.id} distinct colours`).toBeGreaterThanOrEqual(5);
      expect(png.hasSea, `${entry.id} dark sea`).toBe(true);
      expect(png.landShare, `${entry.id} land share`).toBeGreaterThan(0.01);
      if (entry.id === 'europe') expect(png.distinct).toBeGreaterThanOrEqual(20);
    }
    // Two-country region still keeps its fills: two country colours plus sea, grey and the dark border.
    expect(decodeThumb(new Uint8Array(readFileSync(new URL('../public/library/thumbs/oceania-australia-countries.png', import.meta.url)))).distinct).toBeGreaterThanOrEqual(5);
  });

  it('lists far territories and reviewed exclusions left out of countries mode, and keeps them out of the merged shape', () => {
    const europe = readRegion('europe');
    expect(europe.modes.countries.leftOut.join(' | ')).toContain('Guayana Francesa (Francia)');
    expect(europe.modes.countries.leftOut.join(' | ')).toContain('Las Palmas (España)');
    expect(europe.modes.countries.omit.length).toBeGreaterThan(0);
    const americaNorth = readRegion('america-north');
    expect(americaNorth.modes.countries.leftOut.join(' | ')).toContain('Hawái (Estados Unidos)');
    expect(americaNorth.modes.countries.omit.some((key) => key.startsWith('US:'))).toBe(true);
    // Readability removes remote dots/territories and lists them; readable Caribbean countries stay.
    const africaEast = readRegion('africa-east');
    expect(africaEast.modes.countries.leftOut).toEqual(expect.arrayContaining(['Territorios Australes Franceses', 'Territorio Británico del Océano Índico', 'Seychelles']));
    const africaWest = readRegion('africa-west');
    expect(africaWest.modes.countries.leftOut).toContain('Santa Elena');
    const caribbean = readRegion('america-caribbean');
    for (const id of ['CU', 'HT', 'DO', 'JM', 'BS', 'TT', 'BB', 'LC']) {
      expect(caribbean.modes.countries.exclude, id).not.toContain(id);
    }
    // Countries with fewer than four provinces are in the region files when readable; Monaco is now a readability exclusion.
    for (const [regionId, countryId] of [
      ['europe-west', 'LU'],
      ['asia-west', 'CY'],
      ['africa-south', 'LS'],
      ['africa-south', 'SZ'],
      ['asia-west', 'QA'],
      ['africa-west', 'GM'],
    ] as const) {
      const region = readRegion(regionId);
      expect(region.zones.some((z) => z.country === countryId), `${regionId}:${countryId}`).toBe(true);
      expect(region.countries.some((c) => c.id === countryId), `${regionId}:${countryId}`).toBe(true);
      expect(region.modes.countries.exclude, `${regionId}:${countryId} countries excluded`).not.toContain(countryId);
    }
    expect(readRegion('europe-west').modes.countries.exclude).toContain('MC');
    // Pacific countries are only in the whole continent map and are left out of it as unreadable dots.
    const oceania = readRegion('oceania');
    expect(oceania.countries.some((c) => c.id === 'KI')).toBe(true);
    expect(oceania.modes.countries.leftOut).toEqual(expect.arrayContaining(['Kiribati', 'Polinesia Francesa', 'Samoa']));
    expect(oceania.countries.some((c) => c.id === 'AU')).toBe(true);
    // No bridges is checked by the shapes test; the countries mode has sea zones from the automatic sea.
    expect(europe.modes.countries.seas?.length).toBeGreaterThan(0);
    const map = regionLibraryMap(regionWithParts('europe'), 'europe', 'countries');
    expect(map.zones.every((z) => !z.key.includes(':'))).toBe(true);
    const fr = map.zones.find((z) => z.name === 'Francia')!;
    expect(fr.polygons.every((p) => p.outer.every(([lon]) => lon > -15 && lon < 20))).toBe(true);
  });
});

describe('spec 052 map library regions: conversion requests', () => {
  it('builds countries and provinces requests, refuses provinces on a whole continent, and uses neutral curation', async () => {
    const regions = regionWithParts('europe-west');
    const countriesReq = libraryRegionRequest(regions, 'europe-west', { name: 'Europa Occidental', mode: 'countries', context: contextBlob() });
    const countriesCuration = parseCuration(new TextEncoder().encode(countriesReq.curation), 'curation.json');
    expect(countriesCuration.ok).toBe(true);
    if (countriesCuration.ok) {
      expect(countriesCuration.value.factions).toHaveLength(9);
      expect(countriesCuration.value.context).toStrictEqual(['context.geojson']);
      expect(countriesCuration.value.seas.length).toBeGreaterThan(0);
    }
    expect(countriesReq.context).toBeDefined();
    const provincesReq = libraryRegionRequest(regions, 'europe-west', { name: 'Europa Occidental', mode: 'provinces', context: contextBlob() });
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
    // A rotated continent carries its rotation so the shared context is rotated by the same amount.
    const asiaReq = libraryRegionRequest(regionWithParts('asia-east'), 'asia-east', { name: 'Asia del Este', mode: 'countries', context: contextBlob() });
    expect(asiaReq.contextRotation).toBeDefined();
    expect(regionWithParts('asia-east')[0]!.rotation).toBeDefined();
  });

  it(
    'converts Europe by countries with sea and grey neighbours: merged shapes, full package, every zone reachable, thumbnails match the real raster',
    async () => {
      const regions = regionWithParts('europe');
      const target = readRegion('europe');
      const request = libraryRegionRequest(regions, 'europe', { name: 'Europa', mode: 'countries', context: contextBlob() });
      const converted = await convertRequest(request);
      const expectedFactions = target.countries.length - target.modes.countries.exclude.length;
      expect(converted.result.factions).toBe(expectedFactions);
      const land = converted.map.territories.filter((t) => t.owner !== undefined);
      expect(land).toHaveLength(expectedFactions);
      // Automatic sea zones add unowned sea territories; there are no bridges.
      expect(converted.result.territories).toBeGreaterThan(expectedFactions);
      const names = converted.presentation.factions.map((f) => f.name);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toEqual(expect.arrayContaining(['España', 'Francia', 'Reino Unido', 'Irlanda', 'Islandia', 'Portugal', 'Luxemburgo']));
      expectReachable(converted.map);
      // Countries mode never exposes province factions: each faction owns exactly one territory.
      const owners = new Set(converted.map.territories.map((t) => t.owner).filter((owner) => owner !== undefined));
      expect(owners.size).toBe(land.length);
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
      // The committed thumbnail is rendered from this same converted raster and land share matches the source crop.
      const thumb = renderRegionThumb({
        width: converted.width,
        pixels: converted.values,
        territories: converted.map.territories,
        factions: converted.presentation.factions,
      });
      expect(Math.abs(thumb.landShare - thumb.sourceLandShare)).toBeLessThan(0.01);
      expect(thumb.distinctColors).toBeGreaterThanOrEqual(20);
      const committed = decodeThumb(new Uint8Array(readFileSync(new URL('../public/library/thumbs/europe-countries.png', import.meta.url))));
      expect(committed.width).toBe(thumb.width);
      expect(committed.height).toBe(thumb.height);
      let differences = 0;
      for (let i = 0; i < thumb.width * thumb.height; i++) {
        if (committed.data[4 * i] !== thumb.rgb[3 * i] || committed.data[4 * i + 1] !== thumb.rgb[3 * i + 1] || committed.data[4 * i + 2] !== thumb.rgb[3 * i + 2]) differences++;
      }
      expect(differences).toBe(0);
      expect(Math.abs(committed.landShare - thumb.sourceLandShare)).toBeLessThan(0.01);
    },
    180_000,
  );

  it(
    'converts Eastern Europe by provinces with sea: one faction per province, unique names and every zone reachable',
    async () => {
      const regions = regionWithParts('europe-east');
      const target = readRegion('europe-east');
      const request = libraryRegionRequest(regions, 'europe-east', { name: 'Europa del Este', mode: 'provinces', context: contextBlob() });
      const converted = await convertRequest(request);
      const expected = target.zones.length - target.modes.provinces!.exclude.length;
      expect(converted.result.factions).toBe(expected);
      const land = converted.map.territories.filter((t) => t.owner !== undefined);
      expect(land).toHaveLength(expected);
      expect(converted.result.territories).toBeGreaterThan(expected);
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
