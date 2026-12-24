import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { checkPackage, isValidName } from '@mbrg/shared';
import { convertMap, parseCuration, rotateContextBytes } from '@mbrg/build-map/importer';
import { rasterize } from '../../../tools/build-map/src/core/rasterize';
import { polygonsOf } from '../../../tools/build-map/src/importer/pixels';
import { renderRegionThumb } from '../../../tools/build-map/src/library/thumb';
import { okLabDistance } from '../../../tools/build-map/src/library/colors';
import { regionThumbnailOutcome } from '../scripts/library-thumb-raster';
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
const rotateContext = (bytes: Uint8Array, shift: number): Uint8Array => {
  const rotated = rotateContextBytes(bytes, shift);
  if (!rotated.ok) throw new Error(JSON.stringify(rotated.errors));
  return rotated.value;
};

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
    expect(west.modes.countries).toBe(10);
    expect(west.modes.provinces).toBe(187);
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
          expect(mode.params.crop, `${entry.id} crop`).toBeDefined();
          const crop = mode.params.crop!;
          expect(crop.x, `${entry.id} crop x`).toBeGreaterThanOrEqual(0);
          expect(crop.y, `${entry.id} crop y`).toBeGreaterThanOrEqual(0);
          expect(crop.width, `${entry.id} crop width`).toBeGreaterThan(0);
          expect(crop.height, `${entry.id} crop height`).toBeGreaterThan(0);
          expect(crop.x + crop.width, `${entry.id} crop right`).toBeLessThanOrEqual(mode.params.side);
          expect(crop.y + crop.height, `${entry.id} crop bottom`).toBeLessThanOrEqual(mode.params.side);
          expect(crop.width, `${entry.id} crop within frame`).toBeLessThanOrEqual(mode.params.side);
          expect(crop.height, `${entry.id} crop within frame`).toBeLessThanOrEqual(mode.params.side);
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

  it('leaves out whole countries only in provinces mode and fills every selected country with reviewed groups, names and counts', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    for (const entry of index.value.regions) {
      const region = readRegion(entry.id);
      const provinces = region.modes.provinces;
      if (provinces === undefined) continue;
      const excluded = new Set(provinces.exclude);
      const playable = region.zones.filter((z) => !excluded.has(z.key));
      const playableCountries = new Set(playable.map((z) => z.country));
      const excludedCountries = new Set(provinces.exclude.map((key) => key.split(':')[0]!));
      for (const iso of excludedCountries) {
        expect(playableCountries.has(iso), `${entry.id}: ${iso} excluded only in part`).toBe(false);
      }
      for (const zone of playable) expect(isValidName(zone.name), `${entry.id}: ${zone.name}`).toBe(true);
      for (const name of provinces.leftOut) expect(/^[A-Z]{2}[-:]/.test(name), `${entry.id} leftOut code ${name}`).toBe(false);
    }
    const zoneNames = (regionId: string, iso: string): string[] => {
      const region = readRegion(regionId);
      const excluded = new Set(region.modes.provinces!.exclude);
      return region.zones.filter((z) => z.country === iso && !excluded.has(z.key)).map((z) => z.name);
    };
    const checks: [string, string, number][] = [
      ['europe-south', 'SI', 12],
      ['europe-south', 'MK', 9],
      ['europe-north', 'LV', 5],
      ['europe-north', 'GB', 18],
      ['europe-north', 'FI', 19],
      ['asia-east', 'KR', 14],
      ['europe-south', 'MT', 3],
      ['asia-east', 'HK', 3],
      ['asia-east', 'TW', 3],
      ['asia-south', 'MV', 8],
    ];
    for (const [regionId, iso, count] of checks) {
      expect(zoneNames(regionId, iso).length, `${regionId}:${iso}`).toBe(count);
    }
    expect(zoneNames('europe-south', 'SI')).toEqual(expect.arrayContaining(['Litoral-Cárstico', 'Alta Carniola', 'Eslovenia Central', 'Sava Central']));
    expect(zoneNames('europe-south', 'MK')).toEqual(expect.arrayContaining(['Suroeste', 'Polog', 'Gran Skopje', 'Noreste']));
    expect(zoneNames('europe-north', 'LV')).toEqual(expect.arrayContaining(['Curlandia', 'Semigalia', 'Latgale', 'Riga', 'Vidzeme']));
    expect(zoneNames('europe-north', 'GB')).toEqual(expect.arrayContaining(['Irlanda del Norte', 'Noroeste de Inglaterra', 'Gran Londres']));
    expect(zoneNames('asia-east', 'KR')).toEqual(expect.arrayContaining(['Seúl', 'Jeju-do']));
    expect(zoneNames('europe-south', 'MT')).toEqual(expect.arrayContaining(['Noroeste de Malta', 'Sudeste de Malta', 'Gozo']));
    expect(zoneNames('asia-east', 'HK')).toEqual(expect.arrayContaining(['Nuevos Territorios', 'Isla de Hong Kong', 'Kowloon']));
    expect(zoneNames('asia-east', 'TW')).toEqual(expect.arrayContaining(['Provincia de Taiwán', 'Municipios especiales', 'Provincia de Fujian']));
    const mv = zoneNames('asia-south', 'MV');
    expect(mv).toEqual(expect.arrayContaining(['Sur', 'Norte', 'Malé']));
    expect(mv.join(' ')).not.toMatch(/South|Upper|Central/);
  });

  it(
    'has no grey holes inside selected countries in provinces mode (Slovenia, North Macedonia, Latvia, UK, South Korea, Malta)',
    async () => {
      const cache = new Map<string, { map: ReturnType<typeof regionLibraryMap>; outcome: Extract<ReturnType<typeof convertMap>, { ok: true }> }>();
      const convert = async (regionId: string) => {
        const cached = cache.get(regionId);
        if (cached !== undefined) return cached;
        const regions = regionWithParts(regionId);
        const target = readRegion(regionId);
        const request = libraryRegionRequest(regions, regionId, { name: target.name, mode: 'provinces', context: contextBlob() });
        const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
        if (!curation.ok) throw new Error(`${regionId}: ${JSON.stringify(curation.errors)}`);
        const source = new TextEncoder().encode(await request.file.text());
        const outcome = convertMap({
          curation: curation.value,
          primary: { file: curation.value.primary, bytes: source },
          context: [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }],
        });
        if (!outcome.ok) throw new Error(`${regionId}: conversion failed ${outcome.stage}`);
        const value = { map: regionLibraryMap(regions, regionId, 'provinces'), outcome };
        cache.set(regionId, value);
        return value;
      };
      const cases: [string, string][] = [
        ['europe-south', 'SI'],
        ['europe-south', 'MK'],
        ['europe-north', 'LV'],
        ['europe-north', 'GB'],
        ['asia-east', 'KR'],
        ['europe-south', 'MT'],
      ];
      for (const [regionId, iso] of cases) {
        const { map, outcome } = await convert(regionId);
        const excluded = new Set(map.exclude);
        const zones = map.zones.filter((z) => z.key.startsWith(`${iso}:`) && !excluded.has(z.key));
        expect(zones.length, `${regionId}:${iso} playable zones`).toBeGreaterThan(0);
        const polygons = zones.flatMap((z) =>
          z.polygons.map((p) => ({ outer: { coords: p.outer }, holes: p.holes.map((h) => ({ coords: h })) })),
        );
        const view = outcome.details.views.main;
        const side = map.params.side;
        const crop = map.params.crop ?? { x: 0, y: 0, width: side, height: side };
        const raster = rasterize(side, [{ value: 1, polygons: polygons.flatMap((p) => polygonsOf(view, [p])) }]);
        const zeros: number[] = [];
        for (let cy = 0; cy < outcome.height; cy++) {
          for (let cx = 0; cx < outcome.width; cx++) {
            const full = (cy + crop.y) * side + cx + crop.x;
            const cropped = cy * outcome.width + cx;
            if (raster[full] === 1 && outcome.pixels[cropped] === 0) zeros.push(cropped);
          }
        }
        // Missing provinces would leave territory-sized grey areas; only tiny lake/shore pixels may stay other land.
        expect(zeros.length, `${regionId}:${iso} grey pixels inside country`).toBeLessThanOrEqual(10);
        const pending = new Set(zeros);
        let largest = 0;
        while (pending.size > 0) {
          const start = pending.values().next().value as number;
          pending.delete(start);
          const queue = [start];
          let size = 0;
          while (queue.length > 0) {
            const p = queue.pop()!;
            size++;
            const x = p % outcome.width;
            const y = (p - x) / outcome.width;
            for (const q of [
              x > 0 ? p - 1 : -1,
              x + 1 < outcome.width ? p + 1 : -1,
              y > 0 ? p - outcome.width : -1,
              y + 1 < outcome.height ? p + outcome.width : -1,
            ]) {
              if (q >= 0 && pending.has(q)) {
                pending.delete(q);
                queue.push(q);
              }
            }
          }
          if (size > largest) largest = size;
        }
        expect(largest, `${regionId}:${iso} largest grey component inside country`).toBeLessThanOrEqual(4);
      }
    },
    240_000,
  );

  it(
    'draws no grey context land inside region inset rectangles',
    async () => {
      const cases: [string, 'countries' | 'provinces'][] = [
        ['africa', 'countries'],
        ['europe-south', 'provinces'],
      ];
      for (const [id, mode] of cases) {
        const regions = regionWithParts(id);
        const target = readRegion(id);
        const convert = async (withContext: boolean) => {
          const request = libraryRegionRequest(regions, id, { name: target.name, mode, ...(withContext ? { context: contextBlob() } : {}) });
          const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
          if (!curation.ok) throw new Error(`${id}-${mode}: ${JSON.stringify(curation.errors)}`);
          const source = new TextEncoder().encode(await request.file.text());
          const outcome = convertMap({
            curation: curation.value,
            primary: { file: curation.value.primary, bytes: source },
            context:
              withContext && request.context !== undefined
                ? [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }]
                : [],
          });
          if (!outcome.ok) throw new Error(`${id}-${mode}: conversion failed ${outcome.stage}`);
          return outcome;
        };
        const withContext = await convert(true);
        const withoutContext = await convert(false);
        expect(withContext.details.views.insets.length, `${id}-${mode} insets`).toBe(target.modes[mode]!.insets.length);
        let differences = 0;
        const params = target.modes[mode]!.params;
        const crop = params.crop ?? { x: 0, y: 0, width: withContext.width, height: withContext.height };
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
        let contextPixels = 0;
        for (let i = 0; i < withContext.pixels.length; i++) {
          if (inInset[i] === 0 && withContext.pixels[i] === 0 && withoutContext.pixels[i] !== 0) contextPixels++;
        }
        expect(differences, `${id}-${mode} context inside an inset`).toBe(0);
        expect(contextPixels, `${id}-${mode} grey context outside insets`).toBeGreaterThan(100);
      }
    },
    240_000,
  );

  it('lists leftOut entries by player-facing name only, never as raw zone keys', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    for (const entry of index.value.regions) {
      const region = readRegion(entry.id);
      for (const mode of ['countries', 'provinces'] as const) {
        const plan = region.modes[mode];
        if (plan === undefined) continue;
        for (const name of plan.leftOut) {
          expect(name, `${entry.id}-${mode}: ${name}`).not.toMatch(/[A-Z]{2}:[A-Z0-9+?_=-]+/);
        }
      }
    }
    const europeLeftOut = readRegion('europe').modes.countries.leftOut;
    expect(europeLeftOut).toEqual(expect.arrayContaining(['Saba (Pa\u00edses Bajos)', 'San Eustaquio (Pa\u00edses Bajos)']));
    expect(europeLeftOut.join(' | ')).not.toMatch(/Bouvet|Vaticano|Liechtenstein|M\u00f3naco|San Marino|Guernsey|Jersey|Gibraltar|Aland/);
    expect(europeLeftOut).not.toContain('Isla Bouvet (Noruega)');
    expect(readRegion('oceania').modes.countries.leftOut).toContain('Isla Macquarie (Australia)');
  });

  it('stores unique colours and keeps Spain and Portugal (touching by land) clearly different by name', () => {
    const regions = regionWithParts('europe');
    const map = regionLibraryMap(regions, 'europe', 'countries');
    const excluded = new Set(map.exclude);
    const playable = map.zones.filter((z) => !excluded.has(z.key));
    expect(playable.every((z) => typeof z.color === 'string')).toBe(true);
    expect(new Set(playable.map((z) => z.color)).size).toBe(playable.length);
    const spain = playable.find((z) => z.name === 'España')!;
    const portugal = playable.find((z) => z.name === 'Portugal')!;
    expect(spain.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(portugal.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(okLabDistance(spain.color!, portugal.color!)).toBeGreaterThanOrEqual(0.15);
  });

  it('keeps reading old region files without stored colours and rejects malformed colour entries', () => {
    const raw = JSON.parse(new TextDecoder().decode(readLibrary('regions/europe-west.json'))) as {
      modes: Record<string, Record<string, unknown>>;
    };
    delete raw.modes.countries!.colors;
    delete raw.modes.provinces!.colors;
    const old = parseLibraryRegion(raw);
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    const regions = [old.value];
    const map = regionLibraryMap(regions, 'europe-west', 'countries');
    expect(map.zones.every((z) => z.color === undefined)).toBe(true);
    const request = libraryRegionRequest(regions, 'europe-west', { name: 'Viejo', mode: 'countries' });
    const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
    expect(curation.ok).toBe(true);
    expect(curation.ok ? curation.value.factions.every((f) => typeof f.color === 'string' && /^#[0-9a-f]{6}$/i.test(f.color)) : false).toBe(true);

    const bad = JSON.parse(new TextDecoder().decode(readLibrary('regions/europe-west.json'))) as typeof raw;
    bad.modes.countries!.colors = ['not-a-colour'];
    expect(parseLibraryRegion(bad).ok).toBe(false);
    expect(parseLibraryRegion(bad)).toMatchObject({ ok: false, error: 'region.modes.countries.colors[0]' });
  });

  it('has one PNG thumbnail per region (countries only, <= 10 KB, 480x300, real colours and land share)', () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    const dir = new URL('../public/library/thumbs/', import.meta.url);
    const files = readdirSync(dir);
    expect(files.filter((f) => f.endsWith('.svg'))).toStrictEqual([]);
    const expected = index.value.regions.flatMap((r) =>
      r.modes.provinces === undefined ? [`${r.id}-countries.png`] : [`${r.id}-countries.png`, `${r.id}-provinces.png`],
    );
    expect(files.sort()).toStrictEqual(expected.sort());
    for (const entry of index.value.regions) {
      for (const mode of entry.modes.provinces === undefined ? (['countries'] as const) : (['countries', 'provinces'] as const)) {
        const file = new URL(`../public/library/thumbs/${entry.id}-${mode}.png`, import.meta.url);
        const bytes = new Uint8Array(readFileSync(file));
        if (mode === 'countries') expect(bytes.length, `${entry.id} bytes`).toBeLessThanOrEqual(10 * 1024);
        expect([...bytes.subarray(0, 8)]).toStrictEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const png = decodeThumb(bytes);
        expect(png.width, `${entry.id}-${mode} width`).toBe(480);
        expect(png.height, `${entry.id}-${mode} height`).toBe(300);
        expect(png.distinct, `${entry.id}-${mode} distinct colours`).toBeGreaterThanOrEqual(5);
        expect(png.hasSea, `${entry.id}-${mode} dark sea`).toBe(true);
        expect(png.landShare, `${entry.id}-${mode} land share`).toBeGreaterThan(0.01);
        if (entry.id === 'europe' && mode === 'countries') expect(png.distinct).toBeGreaterThanOrEqual(20);
      }
    }
    // Two-country region still keeps its fills: two country colours plus sea, grey and the dark border.
    expect(decodeThumb(new Uint8Array(readFileSync(new URL('../public/library/thumbs/oceania-australia-countries.png', import.meta.url)))).distinct).toBeGreaterThanOrEqual(5);
  });

  it('fills the 16:10 thumbnail edges with grey neighbours in a landlocked region instead of straight sea cuts', () => {
    const png = decodeThumb(new Uint8Array(readFileSync(new URL('../public/library/thumbs/africa-central-countries.png', import.meta.url))));
    const edges = [0, png.width - 1].map((x) => {
      let nonSea = 0;
      let grey = 0;
      for (let y = 0; y < png.height; y++) {
        const i = y * png.width + x;
        if (!sameRgb(png.data, i, SEA_RGB)) nonSea++;
        if (sameRgb(png.data, i, GREY_RGB)) grey++;
      }
      return { x, nonSea, grey };
    });
    // africa-central's selected land reaches no coast on its eastern side: context neighbours must fill that
    // edge column in the thumbnail (the old crop filled it with fake sea from beyond the source raster).
    for (const edge of edges) {
      expect(edge.nonSea, `africa-central x=${edge.x} grey edge pixels`).toBe(edge.grey);
    }
    expect(edges.some((edge) => edge.grey > 0), 'africa-central edge grey context').toBe(true);
    expect(edges[1]!.grey, 'africa-central right edge grey context').toBeGreaterThan(20);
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
    expect(africaEast.modes.countries.exclude).toStrictEqual([]);
    expect(africaEast.modes.countries.leftOut.join(' | ')).not.toMatch(/Territorios Australes|Territorio Brit\u00e1nico|Seychelles/);
    const africaWest = readRegion('africa-west');
    expect(africaWest.modes.countries.leftOut.join(' | ')).not.toContain('Santa Elena');
    expect(africaWest.modes.countries.exclude).toStrictEqual([]);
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
    expect(readRegion('europe-west').modes.countries.exclude).not.toContain('MC');
    // Pacific countries are only in the whole continent map; tiny dots stay left out and listed while readable Samoa stays.
    const oceania = readRegion('oceania');
    expect(oceania.countries.some((c) => c.id === 'KI')).toBe(true);
    expect(oceania.modes.countries.exclude).toStrictEqual([]);
    expect(oceania.modes.countries.leftOut.join(' | ')).not.toMatch(/Kiribati|Polinesia Francesa|Isla Norfolk|Samoa/);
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
      expect(countriesCuration.value.factions).toHaveLength(10);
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
      // The committed thumbnail is rendered from a wider-margin conversion of this same map (neighbours fill the
      // 16:10 crop without straight cuts), and its land share matches the source crop.
      const thumbOutcome = regionThumbnailOutcome(regions, 'europe', target.name, readLibrary('context.geojson'));
      const thumb = renderRegionThumb({
        width: thumbOutcome.width,
        pixels: thumbOutcome.pixels,
        territories: thumbOutcome.map.territories,
        factions: thumbOutcome.presentation.factions,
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

  it('keeps no excluded zones in European maps after tiny territories grow', () => {
    const south = readRegion('europe-south');
    expect(south.modes.provinces!.exclude).toStrictEqual([]);
    expect(south.modes.countries.exclude).toStrictEqual([]);
    const map = regionLibraryMap(regionWithParts('europe-south'), 'europe-south', 'provinces');
    expect(map.exclude).toStrictEqual([]);
    expect(excludedZoneNames(map)).toStrictEqual([]);
  });
});
