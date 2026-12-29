import { encodeError, encodeOwnMap, encodeUpload, errorReply } from '@mbrg/protocol';
import type { OwnMap, UploadFile } from '@mbrg/protocol';
import type { PresentationData } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { encodeRing } from '../../../tools/build-map/src/library/encoding';
import { curationJson, emptyImportState, loadCurationText, type ImportState } from '../src/core/import-curation';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import { addFaction, removeSea, renameFaction, setTerritoryName, updateSea } from '../src/core/import-prepare';
import { parseHistoricalIndex, parseHistoricalMap } from '../src/core/historical-library';
import {
  libraryFactions,
  libraryRequest,
  parseLibraryCountry,
  parseLibraryIndex,
  regionLibraryMap,
  type LibraryMap,
  type LibraryRegion,
  type LibraryZone,
} from '../src/core/map-library';
import { createPlayNet, type FetchLike } from '../src/ui/live-net';

const square = (west: number): LibraryZone['polygons'] => [
  { outer: [[west, 40], [west + 5, 40], [west + 5, 45], [west, 45], [west, 40]], holes: [] },
];
const zone = (key: string, name: string, west: number, extra: Partial<LibraryZone> = {}): LibraryZone => ({ key, name, ...extra, polygons: square(west) });
const libraryMap = (zones: LibraryZone[], extra: Partial<LibraryMap> = {}): LibraryMap => ({
  id: 'ZZ',
  name: 'Ejemplo',
  zones,
  exclude: [],
  regions: [],
  params: { side: 128, margin: 0.02, minPieceSize: 4, projection: 'laea', tiling: false },
  insets: [],
  ...extra,
});
const THREE = [
  zone('sev', 'Sevilla', 0, { nameEn: 'Seville', region: 'Andalucía', regionEn: 'Andalusia' }),
  zone('viz', 'Vizcaya', 5, { nameEn: 'Biscay', region: 'País Vasco', regionEn: 'Basque Country' }),
  zone('mur', 'Murcia', 10, { region: 'Andalucía', regionEn: 'Andalusia' }),
];
const regions = { regions: ['Andalucía', 'País Vasco'], regionsEn: ['Andalusia', 'Basque Country'] };

type ConvertRequest = Extract<JobRequest, { job: 'convert' }>;

async function presentationOf(request: ConvertRequest): Promise<PresentationData> {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined || !done.ok) throw new Error(JSON.stringify(done));
  return JSON.parse(new TextDecoder().decode(done.package.files['presentation.json'])) as PresentationData;
}

describe('English names from the library to the package', () => {
  it('a new map stores both names of factions and territories; without one the entry has none', async () => {
    const data = await presentationOf(libraryRequest(libraryMap(THREE), { name: 'Ejemplo', grouping: 'zones' }));
    const names = (list: readonly { name: string; nameEn?: string }[]) => list.map((e) => [e.name, e.nameEn]).sort();
    const expected = [['Murcia', undefined], ['Sevilla', 'Seville'], ['Vizcaya', 'Biscay']];
    expect(names(data.factions)).toStrictEqual(expected);
    expect(names(data.territories)).toStrictEqual(expected);
  }, 30_000);

  it('grouped by region: the factions take the region names, the territories their zone names', async () => {
    const data = await presentationOf(libraryRequest(libraryMap(THREE, regions), { name: 'Ejemplo', grouping: 'regions' }));
    expect(data.factions.map((f) => [f.name, f.nameEn]).sort()).toStrictEqual([['Andalucía', 'Andalusia'], ['País Vasco', 'Basque Country']]);
    expect(data.territories.map((t) => t.nameEn).filter((n) => n !== undefined).sort()).toStrictEqual(['Biscay', 'Seville']);
  }, 30_000);

  it('an excluded zone brings no name, and repeated English names are numbered like the Spanish ones', async () => {
    const zones = [
      zone('a', 'Norte', 0, { nameEn: 'North' }),
      zone('b', 'Septentrión', 5, { nameEn: 'North' }),
      zone('c', 'North', 10, { nameEn: 'Nord' }),
      zone('d', 'Fuera', 15, { nameEn: 'Outside' }),
    ];
    const data = await presentationOf(libraryRequest(libraryMap(zones, { exclude: ['d'] }), { name: 'Ejemplo', grouping: 'zones' }));
    expect(data.factions.map((f) => [f.name, f.nameEn]).sort()).toStrictEqual([['Norte', 'North (2)'], ['North', 'Nord'], ['Septentrión', 'North (3)']]);
    expect(data.territories.some((t) => t.name === 'Fuera' || t.nameEn === 'Outside')).toBe(false);
  }, 30_000);

  it('repeated Spanish names keep their English ones apart', () => {
    const zones = [zone('a', 'Kiev', 0, { nameEn: 'Kyiv' }), zone('b', 'Kiev', 5, { nameEn: 'Kyiv' })];
    expect(libraryFactions(libraryMap(zones), 'zones').map((f) => [f.name, f.nameEn])).toStrictEqual([['Kiev', 'Kyiv'], ['Kiev (2)', 'Kyiv (2)']]);
  });

  it('short labels are stored in both languages; one that cannot be drawn is left out', () => {
    const zones = [
      zone('a', 'Sacro Imperio Romano', 0, { shortName: 'Sacro Imperio', nameEn: 'Holy Roman Empire', shortNameEn: 'Holy Empire' }),
      zone('b', 'Imperio bizantino', 5, { shortName: 'Bizancio', nameEn: 'Byzantine Empire', shortNameEn: 'Holy Empire' }),
      zone('c', 'Reino de Francia', 10, { shortName: 'Francia', nameEn: 'Kingdom of France', shortNameEn: ' France' }),
    ];
    const factions = libraryFactions(libraryMap(zones), 'zones');
    expect(factions.map((f) => [f.shortName, f.shortNameEn])).toStrictEqual([['Sacro Imperio', undefined], ['Bizancio', undefined], ['Francia', undefined]]);
    const good = libraryFactions(libraryMap([zones[0]!, zone('c', 'Reino de Francia', 10, { shortName: 'Francia', shortNameEn: 'France', nameEn: 'Kingdom of France' })]), 'zones');
    expect(good.map((f) => f.shortNameEn)).toStrictEqual(['Holy Empire', 'France']);
  });

  it('the names of the seas reach the tiles of the sea', async () => {
    const map = libraryMap([zone('a', 'Sevilla', 0, { nameEn: 'Seville' }), zone('b', 'Murcia', 5)], {
      seas: [{ name: 'Mar 1', nameEn: 'Sea 1', lon: 5, lat: 39 }],
      params: { side: 128, margin: 0.2, minPieceSize: 4, projection: 'laea', tiling: { zones: {}, targetTiles: 6 } },
    });
    const data = await presentationOf(libraryRequest(map, { name: 'Ejemplo', grouping: 'zones' }));
    const sea = data.territories.filter((t) => t.name.startsWith('Mar 1'));
    expect(sea.length).toBeGreaterThan(1);
    expect(sea.map((t) => t.nameEn)).toStrictEqual(sea.map((t) => t.name.replace('Mar 1', 'Sea 1')));
  }, 30_000);

  it('a region in countries mode takes the English country names', () => {
    const params = libraryMap([]).params;
    const region: LibraryRegion = {
      id: 'ejemplo',
      name: 'Europa del Sur',
      nameEn: 'Southern Europe',
      continent: 'Europa',
      countries: [{ id: 'ES', name: 'España', nameEn: 'Spain' }],
      parts: [],
      zones: THREE.map((z) => ({ ...z, country: 'ES' })),
      modes: { countries: { params, insets: [], exclude: [], omit: [], leftOut: [] }, provinces: { params, insets: [], exclude: [], omit: [], leftOut: [] } },
    };
    const countries = regionLibraryMap([region], 'ejemplo', 'countries');
    expect([countries.nameEn, countries.zones[0]!.nameEn]).toStrictEqual(['Southern Europe', 'Spain']);
    expect(regionLibraryMap([region], 'ejemplo', 'provinces').zones.map((z) => z.nameEn)).toStrictEqual(['Seville', 'Biscay', undefined]);
  });
});

describe('the library files with English names', () => {
  const ring = encodeRing([[0, 0], [100, 0], [100, 100], [0, 100]]);
  const country = (zoneExtra: object, extra: object = {}) => ({
    v: 1,
    id: 'ZZ',
    name: 'Ejemplo',
    zones: [{ k: 'a', n: 'Sevilla', ...zoneExtra }, { k: 'b', n: 'Murcia' }],
    grid: 0.01,
    geometry: [[0, [[ring]]], [1, [[ring]]]],
    params: { side: 128, margin: 0.02, minPieceSize: 4, projection: 'laea', tiling: false },
    insets: [],
    exclude: [],
    ...extra,
  });

  it('reads them, and files without them as before', () => {
    const read = parseLibraryCountry(country({ ne: 'Seville' }, { nameEn: 'Example' }));
    if (!read.ok) throw new Error(read.error);
    expect([read.value.nameEn, read.value.zones[0]!.nameEn, read.value.zones[1]!.nameEn]).toStrictEqual(['Example', 'Seville', undefined]);
    const old = parseLibraryCountry(country({}));
    expect(old.ok && Object.hasOwn(old.value, 'nameEn')).toBe(false);
    expect(parseLibraryCountry(country({ ne: ' padded' }))).toStrictEqual({ ok: false, error: 'country.zones[0].ne' });
  });

  it('reads the index entries and the historical files', () => {
    const index = parseLibraryIndex({
      v: 1,
      countries: [{ id: 'ES', name: 'España', nameEn: 'Spain', zones: 50, regions: 0, bytes: 1 }],
      regions: [{ id: 'europe', name: 'Europa', continent: 'Europa', nameEn: 'Europe', continentEn: 'Europe', aliasesEn: ['Old World'], countriesEn: ['Spain'], modes: { countries: 1 }, bytes: 1 }],
    });
    if (!index.ok) throw new Error(index.error);
    expect(index.value.countries[0]!.nameEn).toBe('Spain');
    expect(index.value.regions[0]).toMatchObject({ nameEn: 'Europe', continentEn: 'Europe', aliasesEn: ['Old World'], countriesEn: ['Spain'] });
    const maps = parseHistoricalIndex({ v: 1, maps: [{ id: '1200-europe', name: 'Europa 1200', nameEn: 'Europe 1200', year: 1200, zone: 'Europa', zoneEn: 'Europe', zones: 2, bytes: 1 }] });
    expect(maps.ok && maps.value.maps[0]!.zoneEn).toBe('Europe');
    const { regionColors: _, ...file } = country({ ne: 'Seville', sn: 'Sev.', sne: 'Sev' }, { id: '1200-europe', nameEn: 'Europe 1200' }) as Record<string, unknown>;
    const map = parseHistoricalMap(file);
    if (!map.ok) throw new Error(map.error);
    expect([map.value.nameEn, map.value.zones[0]!.nameEn, map.value.zones[0]!.shortNameEn]).toStrictEqual(['Europe 1200', 'Seville', 'Sev']);
  });
});

describe('a name written by hand is shown in both languages', () => {
  const state = (): ImportState => ({
    ...emptyImportState('p.geojson', 'Mapa'),
    columns: { key: 'key', name: ['name'] },
    factions: [
      { key: 'a', name: 'Sevilla', nameEn: 'Seville', shortName: 'Sev.', shortNameEn: 'Sev', color: '#111111' },
      { key: 'b', name: 'Vizcaya', nameEn: 'Biscay', shortNameEn: 'Bisc', color: '#222222' },
    ],
    territoryNames: { a: 'Sevilla', b: 'Vizcaya' },
    territoryNamesEn: { a: 'Seville', b: 'Biscay' },
    seas: [{ name: 'Mar 1', nameEn: 'Sea 1', lon: 0, lat: 0 }],
  });

  it('a renamed faction, territory or sea loses its English name; the others keep theirs', () => {
    expect(renameFaction(state(), 'a', 'Hispalis').factions[0]).toStrictEqual({ key: 'a', name: 'Hispalis', color: '#111111' });
    expect(renameFaction(state(), 'a', 'Hispalis').factions[1]!.nameEn).toBe('Biscay');
    expect(renameFaction(state(), 'a', 'Sevilla').factions[0]!.nameEn).toBe('Seville');
    expect(setTerritoryName(state(), 'a', 'Hispalis').territoryNamesEn).toStrictEqual({ b: 'Biscay' });
    expect(setTerritoryName(state(), 'a', 'Sevilla').territoryNamesEn).toStrictEqual({ a: 'Seville', b: 'Biscay' });
    expect(updateSea(state(), 0, { name: 'Mar Menor' }).seas[0]).toStrictEqual({ name: 'Mar Menor', lon: 0, lat: 0 });
    expect(updateSea(state(), 0, { lon: 1 }).seas[0]!.nameEn).toBe('Sea 1');
    expect(removeSea(state(), 0).seas).toStrictEqual([]);
  });

  it('it wins over another faction English name equal to it', () => {
    expect(renameFaction(state(), 'a', 'Biscay').factions[1]).toStrictEqual({ key: 'b', name: 'Vizcaya', color: '#222222' });
    expect(addFaction(state(), 'Seville').state.factions[0]!.nameEn).toBeUndefined();
  });

  it('a saved curation file keeps the English names that remain', () => {
    const read = loadCurationText(curationJson(renameFaction(state(), 'a', 'Hispalis')));
    if (!read.ok) throw new Error(JSON.stringify(read));
    expect(read.value.factions.map((f) => f.nameEn)).toStrictEqual([undefined, 'Biscay']);
    expect(read.value.territoryNamesEn).toStrictEqual({ a: 'Seville', b: 'Biscay' });
    expect(read.value.seas[0]!.nameEn).toBe('Sea 1');
  });
});

describe('an upload to a server that predates the English names', () => {
  const bytes = (value: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
  const files = (english: boolean): UploadFile[] => [
    { name: 'map.json', bytes: bytes({}) },
    { name: 'ids.png', bytes: Uint8Array.from([1, 2, 3]) },
    {
      name: 'presentation.json',
      bytes: bytes({
        factions: [{ id: 1, name: 'Sevilla', shortName: 'Sev.', ...(english ? { nameEn: 'Seville', shortNameEn: 'Sev' } : {}), color: '#111111' }],
        territories: [{ id: 1, name: 'Sevilla', ...(english ? { nameEn: 'Seville' } : {}) }],
      }),
    },
  ];
  const MAP: OwnMap = { id: `u-${'a'.repeat(26)}`, name: 'Mi mapa', version: 1, digest: 'a'.repeat(64), territories: 2, factions: 2, bytes: 10, flags: false, updatedAt: 1 };
  const reply = (body: string, status: number): Response => new Response(body, { status, headers: { 'content-type': 'application/json' } });
  const frame = (upload: UploadFile[]): string => Buffer.from(encodeUpload('Mi mapa', upload)).toString('base64');

  it('is sent again without them, keeping the short names', async () => {
    const answers = [reply(encodeError(errorReply('invalid-package', ['presentation-unknown-field'])), 422), reply(encodeOwnMap(MAP), 201)];
    const sent: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      sent.push(Buffer.from(init?.body as Uint8Array).toString('base64'));
      return answers.shift()!;
    };
    const result = await createPlayNet({ base: 'https://mbrg.test/api', fetch }).uploadOwnMap('Mi mapa', files(true));
    expect(result).toStrictEqual({ ok: true, value: MAP });
    expect(sent).toStrictEqual([frame(files(true)), frame(files(false))]);
  });
});
