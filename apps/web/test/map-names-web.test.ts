import type { PresentationData } from '@mbrg/shared';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { regionalFlagCountries, regionalFlagCountryName } from '../src/core/flag-catalogue';
import { curationJson, emptyImportState, loadCurationText, type ImportState } from '../src/core/import-curation';
import { filterTerritories, prepareWarningText, resolveEditedName, territoryDisplayName } from '../src/core/import-prepare-view';
import { assignFactions, renameFaction, setFactionColor, setTerritoryName, updateSea } from '../src/core/import-prepare';
import { atlasPlates } from '../src/core/landing-atlas';
import { mapCatalogCard } from '../src/core/map-catalog';
import { searchLibraryCountries, searchLibraryRegions, type LibraryIndexEntry, type LibraryRegionIndexEntry } from '../src/core/map-library';
import { localizePresentation, presentationIn } from '../src/core/map-names';
import { setLanguage } from '../src/core/strings';
import { displayCatalogueName } from '../src/ui/import-flags';
import { changeLanguage, LANGUAGE_STORAGE_KEY } from '../src/ui/language';

describe('changing language during a live match', () => {
  it('keeps match, round and saved player token intact across reload', () => {
    const store = new Map<string, string>([['mbrg:player:abcdefghijklmnop', '{"token":"tok"}']]);
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const replaceState = vi.fn();
    const reload = vi.fn();
    vi.stubGlobal('window', {
      localStorage: storage,
      location: { href: 'https://mbrg.test/?match=abcdefghijklmnop&round=2&lang=es', reload },
      history: { replaceState },
    });
    try {
      changeLanguage('en');
      expect(store.get(LANGUAGE_STORAGE_KEY)).toBe('en');
      expect(store.get('mbrg:player:abcdefghijklmnop')).toBe('{"token":"tok"}');
      expect(replaceState).toHaveBeenCalledWith(null, '', 'https://mbrg.test/?match=abcdefghijklmnop&round=2');
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
import { continentsOf, regionsInContinent } from '../src/ui/import-library';
import { createLiveNet } from '../src/ui/live-net';
import { readDevEnglishNames } from '../src/ui/debug-names';
import { awaitEnglishNames, MAP_NAMES_WAIT_MS } from '../src/ui/map-names';

const SAMPLE_PRESENTATION: PresentationData = {
  factions: [
    { id: 1, name: 'Alemania', shortName: 'Alem.', nameEn: 'Germany', shortNameEn: 'Ger.' },
    { id: 2, name: 'España', nameEn: 'Spain' },
    { id: 3, name: 'Portugal' },
  ],
  territories: [
    { id: 10, name: 'Baviera', nameEn: 'Bavaria' },
    { id: 11, name: 'Murcia' },
  ],
};

const NAMES_FILE_VALID = {
  v: 1,
  factions: [
    { id: 1, name: 'Alemania', nameEn: 'Germany', shortNameEn: 'Ger.' },
    { id: 2, name: 'España', nameEn: 'Spain' },
    { id: 3, name: 'Portugal', nameEn: 'Portugal' },
  ],
  territories: [
    { id: 10, name: 'Baviera', nameEn: 'Bavaria' },
    { id: 11, name: 'Murcia', nameEn: 'Murcia' },
  ],
};

afterEach(() => {
  setLanguage('es');
  vi.restoreAllMocks();
});

describe('presentation localization', () => {
  it('returns the exact same object in Spanish', () => {
    expect(localizePresentation(SAMPLE_PRESENTATION, 'es')).toBe(SAMPLE_PRESENTATION);
    expect(presentationIn(SAMPLE_PRESENTATION, 'es', NAMES_FILE_VALID)).toBe(SAMPLE_PRESENTATION);
  });

  it('uses English names with fallback to original names', () => {
    const out = localizePresentation(SAMPLE_PRESENTATION, 'en');
    expect(out.factions.map((f) => [f.name, f.shortName])).toStrictEqual([
      ['Germany', 'Ger.'],
      ['Spain', undefined],
      ['Portugal', undefined],
    ]);
    expect(out.territories.map((t) => t.name)).toStrictEqual(['Bavaria', 'Murcia']);
  });

  it('merges a valid names-en.json file and ignores mismatched or corrupt ones', () => {
    const base: PresentationData = {
      factions: [
        { id: 1, name: 'Alemania' },
        { id: 2, name: 'España' },
        { id: 3, name: 'Portugal' },
      ],
      territories: [
        { id: 10, name: 'Baviera' },
        { id: 11, name: 'Murcia' },
      ],
    };
    const merged = presentationIn(base, 'en', NAMES_FILE_VALID);
    expect(merged.factions.map((f) => f.name)).toStrictEqual(['Germany', 'Spain', 'Portugal']);
    expect(merged.territories.map((t) => t.name)).toStrictEqual(['Bavaria', 'Murcia']);

    const mismatched = presentationIn(base, 'en', { ...NAMES_FILE_VALID, factions: [] });
    expect(mismatched.factions.map((f) => f.name)).toStrictEqual(['Alemania', 'España', 'Portugal']);

    const corrupt = presentationIn(base, 'en', 'not-an-object');
    expect(corrupt.factions.map((f) => f.name)).toStrictEqual(['Alemania', 'España', 'Portugal']);
  });
});

describe('readMapNames and loadDevEnglishNames', () => {
  it('skips fetching names-en.json for private matches', async () => {
    const fetchSpy = vi.fn();
    const net = createLiveNet({ base: 'https://mbrg.test/api', fetch: fetchSpy });
    const res = await net.readMapNames?.({ matchId: 'abcdefghijklmnop' });
    expect(res).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reads built-in names-en.json and falls back on missing or corrupt replies', async () => {
    const okNet = createLiveNet({
      base: 'https://mbrg.test/api',
      fetch: async (url) => {
        expect(url).toBe('https://mbrg.test/api/maps/dev/names-en.json');
        return new Response(JSON.stringify(NAMES_FILE_VALID), { status: 200 });
      },
    });
    expect(await okNet.readMapNames?.({ mapId: 'dev' })).toStrictEqual(NAMES_FILE_VALID);

    const missingNet = createLiveNet({
      base: 'https://mbrg.test/api',
      fetch: async () => new Response('missing', { status: 404 }),
    });
    expect(await missingNet.readMapNames?.({ mapId: 'dev' })).toBeUndefined();

    const corruptNet = createLiveNet({
      base: 'https://mbrg.test/api',
      fetch: async () => new Response('{broken', { status: 200 }),
    });
    expect(await corruptNet.readMapNames?.({ mapId: 'dev' })).toBeUndefined();
  });

  it('awaitEnglishNames lets an arrived reply win and bounds a hanging reply from when the map is ready', async () => {
    const arrived = Promise.resolve(NAMES_FILE_VALID);
    const neverTimer = vi.fn(() => () => undefined);
    expect(await awaitEnglishNames(arrived, MAP_NAMES_WAIT_MS, neverTimer)).toStrictEqual(NAMES_FILE_VALID);
    expect(neverTimer).not.toHaveBeenCalled();

    let fire: (() => void) | undefined;
    const cancel = vi.fn();
    const fakeSchedule = vi.fn((ms: number, fn: () => void) => {
      expect(ms).toBe(MAP_NAMES_WAIT_MS);
      fire = fn;
      return cancel;
    });
    const hanging = new Promise(() => undefined);
    const waitPromise = awaitEnglishNames(hanging, MAP_NAMES_WAIT_MS, fakeSchedule);
    await Promise.resolve();
    expect(fakeSchedule).toHaveBeenCalledTimes(1);
    fire?.();
    expect(await waitPromise).toBeUndefined();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('readDevEnglishNames loads the committed dev English names JSON', async () => {
    const data = await readDevEnglishNames();
    expect(data).toMatchObject({ v: 1 });
  });
});

describe('landing atlas and map catalog images', () => {
  it('uses Spanish images in es and English images in en', () => {
    setLanguage('es');
    expect(atlasPlates().every((p) => !p.assetUrl.endsWith('-en.webp'))).toBe(true);
    expect(mapCatalogCard('dev').thumbnailUrl).toBe('/atlas/dev-s101-r1.webp');

    setLanguage('en');
    expect(atlasPlates().every((p) => p.assetUrl.endsWith('-en.webp'))).toBe(true);
    expect(mapCatalogCard('dev').thumbnailUrl).toBe('/atlas/dev-s101-r1-en.webp');
  });
});

describe('library search and sorting in both languages', () => {
  const countries: LibraryIndexEntry[] = [
    { id: 'DE', name: 'Alemania', nameEn: 'Germany', zones: 16, regions: 0, bytes: 1 },
    { id: 'ES', name: 'España', nameEn: 'Spain', zones: 50, regions: 17, bytes: 1 },
  ];
  const regions: LibraryRegionIndexEntry[] = [
    {
      id: 'europe',
      name: 'Europa',
      nameEn: 'Europe',
      continent: 'Europa',
      continentEn: 'Europe',
      aliases: ['Viejo Mundo'],
      aliasesEn: ['Old World'],
      countries: ['España'],
      countriesEn: ['Spain'],
      modes: { countries: 44 },
      bytes: 1,
    },
    {
      id: 'iberia',
      name: 'Península ibérica',
      nameEn: 'Iberian Peninsula',
      continent: 'Europa',
      continentEn: 'Europe',
      modes: { countries: 2, provinces: 68 },
      bytes: 1,
    },
  ];

  it('searches countries by Spanish or English name in either language', () => {
    setLanguage('es');
    expect(searchLibraryCountries(countries, 'Germany').map((c) => c.id)).toStrictEqual(['DE']);
    expect(searchLibraryCountries(countries, 'España').map((c) => c.id)).toStrictEqual(['ES']);
    setLanguage('en');
    expect(searchLibraryCountries(countries, 'Alemania').map((c) => c.id)).toStrictEqual(['DE']);
    expect(searchLibraryCountries(countries, 'Spain').map((c) => c.id)).toStrictEqual(['ES']);
  });

  it('searches regions by name, alias and country in both languages', () => {
    expect(searchLibraryRegions(regions, 'Old World').map((r) => r.id)).toStrictEqual(['europe']);
    expect(searchLibraryRegions(regions, 'Spain').map((r) => r.id)).toStrictEqual(['europe']);
    expect(searchLibraryRegions(regions, 'Península').map((r) => r.id)).toStrictEqual(['iberia']);
  });

  it('groups continents and sorts regions by the active language', () => {
    setLanguage('en');
    expect(continentsOf(regions)).toStrictEqual(['Europe']);
    expect(regionsInContinent(regions, 'Europe').map((r) => r.id)).toStrictEqual(['europe', 'iberia']);
  });
});

describe('flag catalogue display names', () => {
  it('returns English regional country names and sorts by displayed name', () => {
    setLanguage('es');
    expect(regionalFlagCountryName('DEU')).toBe('Alemania');
    setLanguage('en');
    expect(regionalFlagCountryName('DEU')).toBe('Germany');
    const names = regionalFlagCountries().map((c) => c.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en'));
    expect(names).toStrictEqual(sorted);
  });

  it('displays English flag names in English and Spanish aliases in Spanish', () => {
    const flag = {
      id: 'region:ES:sev',
      group: 'region' as const,
      name: 'Sevilla',
      nameEn: 'Seville',
      licence: 'PD' as const,
      author: 'a',
      png: '',
    };
    setLanguage('es');
    expect(displayCatalogueName(flag)).toBe('Sevilla');
    setLanguage('en');
    expect(displayCatalogueName(flag)).toBe('Seville');
  });
});

describe('importer English names protection and search', () => {
  const baseState = (): ImportState => ({
    ...emptyImportState('p.geojson', 'Mapa'),
    columns: { key: 'key', name: ['name'] },
    factions: [
      { key: 'a', name: 'Sevilla', nameEn: 'Seville', color: '#111111' },
      { key: 'b', name: 'Murcia', color: '#222222' },
    ],
    territoryNames: { a: 'Sevilla', b: 'Murcia' },
    territoryNamesEn: { a: 'Seville' },
    seas: [{ name: 'Mar 1', nameEn: 'Sea 1', lon: 0, lat: 0 }],
  });

  it('displays and filters territories by both languages', () => {
    const state = baseState();
    const prepared = {
      extent: null,
      other: [],
      factions: [],
      errors: [],
      territories: [
        { key: 'a', name: 'Sevilla', type: 'land' as const, faction: 'a', units: ['a'], rings: [] },
        { key: 'b', name: 'Murcia', type: 'land' as const, faction: 'b', units: ['b'], rings: [] },
      ],
    };
    setLanguage('es');
    expect(territoryDisplayName(state, prepared.territories[0]!)).toBe('Sevilla');
    setLanguage('en');
    expect(territoryDisplayName(state, prepared.territories[0]!)).toBe('Seville');
    expect(territoryDisplayName(state, prepared.territories[1]!)).toBe('Murcia');
    expect(filterTerritories(state, prepared, 'Sevilla').map((t) => t.key)).toStrictEqual(['a']);
    expect(filterTerritories(state, prepared, 'Seville').map((t) => t.key)).toStrictEqual(['a']);
    expect(prepareWarningText({ kind: 'faction-without-territory', faction: 'a' }, state)).toContain('Seville');
  });

  it('changing unrelated fields leaves both languages intact; explicit rename replaces both', () => {
    const s = baseState();
    const recolored = setFactionColor(s, 'a', '#abcdef');
    expect(recolored.factions[0]).toMatchObject({ name: 'Sevilla', nameEn: 'Seville', color: '#abcdef' });

    const movedSea = updateSea(s, 0, { lon: 3 });
    expect(movedSea.seas[0]).toMatchObject({ name: 'Mar 1', nameEn: 'Sea 1', lon: 3 });

    const renamed = renameFaction(s, 'a', 'Hispalis');
    expect(renamed.factions[0]).toMatchObject({ name: 'Hispalis' });
    expect(renamed.factions[0]?.nameEn).toBeUndefined();

    const renamedTerr = setTerritoryName(s, 'a', 'Hispalis');
    expect(renamedTerr.territoryNames.a).toBe('Hispalis');
    expect(renamedTerr.territoryNamesEn?.a).toBeUndefined();
  });

  it('resolveEditedName handles round-trip edits in ES and intentional original-name typing in EN', () => {
    const entry = { name: 'Sevilla', nameEn: 'Seville' };
    // Unchanged field leaves both languages untouched.
    expect(resolveEditedName(entry, 'Seville', 'en')).toBeUndefined();
    expect(resolveEditedName(entry, '  Sevilla  ', 'es')).toBeUndefined();

    // Round-trip Sevilla -> X -> Sevilla in ES saves both transitions.
    const step1 = renameFaction(baseState(), 'a', resolveEditedName(entry, 'X', 'es')!.name, true);
    expect(step1.factions[0]).toStrictEqual({ key: 'a', name: 'X', color: '#111111' });
    const step2 = renameFaction(step1, 'a', resolveEditedName(step1.factions[0]!, 'Sevilla', 'es')!.name, true);
    expect(step2.factions[0]).toStrictEqual({ key: 'a', name: 'Sevilla', color: '#111111' });

    // Deliberately typing the Spanish original ("Sevilla") over "Seville" in EN replaces both languages.
    const typedOrigFac = resolveEditedName(entry, 'Sevilla', 'en');
    expect(typedOrigFac).toStrictEqual({ name: 'Sevilla' });
    const forcedFac = renameFaction(baseState(), 'a', typedOrigFac!.name, true);
    expect(forcedFac.factions[0]).toStrictEqual({ key: 'a', name: 'Sevilla', color: '#111111' });
    expect(forcedFac.factions[0]?.nameEn).toBeUndefined();

    const forcedTerr = setTerritoryName(baseState(), 'a', 'Sevilla', true);
    expect(forcedTerr.territoryNames.a).toBe('Sevilla');
    expect(forcedTerr.territoryNamesEn?.a).toBeUndefined();

    const forcedSea = updateSea(baseState(), 0, { name: 'Mar 1' }, true);
    expect(forcedSea.seas[0]).toStrictEqual({ name: 'Mar 1', lon: 0, lat: 0 });
  });

  it('merge/regroup, exclude, save in English and reopen in Spanish preserve both languages', () => {
    const start = baseState();
    const merged = assignFactions(start, [{ type: 'land', units: ['b'] }], 'a');
    expect(merged.units.b?.faction).toBe('a');
    expect(merged.factions.map((f) => [f.name, f.nameEn])).toStrictEqual([
      ['Sevilla', 'Seville'],
      ['Murcia', undefined],
    ]);
    const excluded: ImportState = { ...merged, exclude: [...merged.exclude, 'b'] };
    expect(excluded.exclude).toContain('b');
    expect(excluded.territoryNamesEn).toStrictEqual({ a: 'Seville' });
    setLanguage('en');
    const saved = curationJson(excluded);
    setLanguage('es');
    const reopened = loadCurationText(saved);
    if (!reopened.ok) throw new Error(JSON.stringify(reopened));
    expect(reopened.value.factions[0]).toMatchObject({ name: 'Sevilla', nameEn: 'Seville' });
    expect(reopened.value.territoryNames.a).toBe('Sevilla');
    expect(reopened.value.territoryNamesEn?.a).toBe('Seville');
    expect(reopened.value.seas[0]).toMatchObject({ name: 'Mar 1', nameEn: 'Sea 1' });
  });
});

describe('credits page English support', () => {
  it('contains data-en labels and script to swap and sort them in English', () => {
    const html = readFileSync(resolve('apps/web/public/credits.html'), 'utf8');
    expect(html).toContain('data-en="Germany"');
    expect(html).toContain('data-en="Bavaria"');
    expect(html).toContain("querySelectorAll('[data-en]')");
    expect(html).toContain("localeCompare");
  });
});
