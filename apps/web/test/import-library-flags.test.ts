import { readFileSync, readdirSync } from 'node:fs';
import { encodeUpload } from '@mbrg/protocol';
import { validatePackage, type ValidationLimits } from '../../server/src/service/package-validation';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnMap } from '@mbrg/protocol';
import {
  loadFlagCatalogue,
  loadRegionalFlagCatalogue,
  type CatalogueFlag,
  type RegionalCatalogueFlag,
  type RegionalCatalogueOutcome,
} from '../src/core/flag-catalogue';
import { isHistoricalFlagYear } from '../src/core/flag-auto';
import { libraryFlagMatches, libraryFlagsAllowed, libraryNeedsRegionalCatalogue } from '../src/core/library-flags';
import { readHistoricalIndex, readHistoricalMap } from '../src/core/historical-library';
import { inventedMap } from '../src/core/invented-map';
import { runJob } from '../src/core/import-engine';
import type { ConvertedPackage } from '../src/core/import-messages';
import { createImportSession, type ImportSession, type JobPort } from '../src/core/import-session';
import { libraryFactions, readLibraryCountry, readLibraryIndex, regionLibraryMap, type LibraryMap } from '../src/core/map-library';
import { STRINGS, fillTemplate } from '../src/core/strings';
import { packFlagAtlas, runFlagAtlasJob } from '../src/ui/flag-atlas-pack';
import { mountImportLibrary } from '../src/ui/import-library';
import type { PlayNet } from '../src/ui/live-net';
import { regionWithParts } from './helpers/library-files';

// Spec 052 FR-990: optional catalogue flags for library maps in the review step ("Con banderas").
// Pure matching against the same factions as the conversion request, and the real review/create flow.

const publicFile = (url: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../public${url}`, import.meta.url)));
const loadBytes = (url: string): Promise<Uint8Array | null> => {
  try {
    return Promise.resolve(publicFile(url));
  } catch {
    return Promise.resolve(null);
  }
};
const encodeJson = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const rawJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`../public/library/${path}`, import.meta.url), 'utf8')) as Record<string, unknown>;

let catalogue: readonly CatalogueFlag[];
let regionalCatalogue: readonly RegionalCatalogueFlag[];

beforeAll(async () => {
  catalogue = await loadFlagCatalogue();
  regionalCatalogue = await loadRegionalFlagCatalogue();
});

describe('spec 052 FR-990 library flag matching (real library data)', () => {
  it('exports the era rule from flag-auto and never allows modern flags on a far historical map or an invented one', () => {
    for (const [year, ok] of [
      [1815, true],
      [1840, true],
      [1790, true],
      [1841, false],
      [1850, false],
      [1500, false],
      [1900, false],
      [undefined, false],
    ] as const) {
      expect(isHistoricalFlagYear(year), String(year)).toBe(ok);
    }
    expect(libraryFlagsAllowed({ source: 'historical', year: 1815 })).toBe(true);
    expect(libraryFlagsAllowed({ source: 'historical', year: 1500 })).toBe(false);
    expect(libraryFlagsAllowed({ source: 'invented' })).toBe(false);
    expect(libraryFlagsAllowed({ source: 'country' })).toBe(true);
    expect(libraryFlagsAllowed({ source: 'region' })).toBe(true);
  });

  it('assigns every country of Europe by countries that has a world flag (45 of 47; only Feroe and Man need regional flags) and only single-zone San Marino and Vaticano in provinces', () => {
    const parts = regionWithParts('europe');
    const countries = regionLibraryMap(parts, 'europe', 'countries');
    const factions = libraryFactions(countries, 'zones');
    const matches = libraryFlagMatches(countries, { source: 'region', grouping: 'zones' }, catalogue);
    const byName = new Map(factions.map((f) => [f.key, f.name]));
    const matched = new Set(matches.map((m) => m.factionId));
    expect(matches).toHaveLength(45);
    expect(factions.filter((f) => !matched.has(f.key)).map((f) => f.name)).toStrictEqual(['Islas Feroe', 'Isla de Man']);
    expect(matches.find((m) => byName.get(m.factionId) === 'España')?.flagId).toBe('world:esp');
    expect(matches.find((m) => byName.get(m.factionId) === 'Mónaco')?.flagId).toBe('world:mco');
    expect(matches.find((m) => byName.get(m.factionId) === 'Vaticano')?.flagId).toBe('world:vat');
    expect(matches.every((m) => m.flagId.startsWith('world:'))).toBe(true);

    const south = regionWithParts('europe-south');
    const southMap = regionLibraryMap(south, 'europe-south', 'provinces');
    const southFactions = libraryFactions(southMap, 'zones');
    const southNames = new Map(southFactions.map((f) => [f.key, f.name]));
    expect(
      libraryFlagMatches(southMap, { source: 'region', grouping: 'zones' }, catalogue).map((m) => [southNames.get(m.factionId), m.flagId]),
    ).toStrictEqual([
      ['San Marino', 'world:smr'],
      ['Vaticano', 'world:vat'],
    ]);
    const southCountries = regionLibraryMap(south, 'europe-south', 'countries');
    expect(libraryFlagMatches(southCountries, { source: 'region', grouping: 'zones' }, catalogue)).toHaveLength(15);
  });

  it('assigns the 1815 catalogue only near 1815 using full and short names, and none on every real historical map', () => {
    const raw = rawJson('historical/1900-europe.json');
    raw.id = '1815-europe';
    raw.name = 'Europa 1815';
    const eraMap = readHistoricalMap(encodeJson(raw));
    if (!eraMap.ok) throw new Error(eraMap.error);
    const matches = libraryFlagMatches(eraMap.value, { source: 'historical', grouping: 'zones', year: 1815 }, catalogue);
    const names = new Map(libraryFactions(eraMap.value, 'zones').map((f) => [f.key, f.name]));
    const matchedPairs = matches.map((m) => [names.get(m.factionId), m.flagId]).sort();
    expect(matches).toHaveLength(8);
    expect(matches.every((m) => m.flagId.startsWith('1815:'))).toBe(true);
    expect(matchedPairs).toStrictEqual(
      [
        ['Dinamarca', '1815:dnk'],
        ['Francia', '1815:fra'],
        ['Imperio ruso', '1815:rus'],
        ['Marruecos', '1815:mar'],
        ['Países Bajos', '1815:nld'],
        ['Reino Unido', '1815:gbr'],
        ['Reino de España', '1815:esp'],
        ['Reino de Portugal', '1815:prt'],
      ].sort(),
    );
    // The same map of 1900 must never receive the current catalogue (or any flag).
    expect(libraryFlagMatches(eraMap.value, { source: 'historical', grouping: 'zones', year: 1900 }, catalogue)).toStrictEqual([]);
    expect(libraryFlagMatches(eraMap.value, { source: 'historical', grouping: 'zones' }, catalogue)).toStrictEqual([]);

    const index = readLibraryIndex(publicFile('/library/index.json'));
    if (!index.ok) throw new Error(index.error);
    const hIndex = readHistoricalIndex(publicFile('/library/historical/index.json'));
    if (!hIndex.ok) throw new Error(hIndex.error);
    for (const entry of hIndex.value.maps) {
      const parsed = readHistoricalMap(publicFile(`/library/historical/${entry.id}.json`));
      if (!parsed.ok) throw new Error(parsed.error);
      expect(
        libraryFlagMatches(parsed.value, { source: 'historical', grouping: 'zones', year: entry.year }, catalogue),
        entry.id,
      ).toStrictEqual([]);
    }
  });

  it('gives country flags only to whole countries using zone data; both Congos match by ISO code in Africa', () => {
    // Country maps by provinces or regions: never a country flag, even for a zone named after its country.
    for (const id of ['MX', 'GT', 'PA', 'BZ']) {
      const parsed = readLibraryCountry(publicFile(`/library/countries/${id}.json`));
      if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
      expect(libraryFlagMatches(parsed.value, { source: 'country', grouping: 'zones' }, catalogue), id).toStrictEqual([]);
      if (parsed.value.regions.length > 0) {
        expect(libraryFlagMatches(parsed.value, { source: 'country', grouping: 'regions' }, catalogue), id).toStrictEqual([]);
      }
    }
    // Region maps by provinces: Bermuda is its whole country (one zone), while Mexico/Canada/US provinces and Central America have no flag.
    const north = regionLibraryMap(regionWithParts('america-north'), 'america-north', 'provinces');
    const northNames = new Map(libraryFactions(north, 'zones').map((f) => [f.key, f.name]));
    expect(
      libraryFlagMatches(north, { source: 'region', grouping: 'zones' }, catalogue).map((m) => [northNames.get(m.factionId), m.flagId]),
    ).toStrictEqual([['Bermudas', 'world:bmu']]);
    const central = regionLibraryMap(regionWithParts('america-central'), 'america-central', 'provinces');
    expect(libraryFlagMatches(central, { source: 'region', grouping: 'zones' }, catalogue)).toStrictEqual([]);
    // A single-zone country in provinces mode is the whole country: Singapore is the only match in Southeast Asia by provinces.
    const seAsia = regionLibraryMap(regionWithParts('asia-south-east'), 'asia-south-east', 'provinces');
    const seFactions = libraryFactions(seAsia, 'zones');
    const seNames = new Map(seFactions.map((f) => [f.key, f.name]));
    const seZonesOfCountry = new Map<string, number>();
    for (const zone of seAsia.zones) {
      if (zone.country !== undefined) seZonesOfCountry.set(zone.country, (seZonesOfCountry.get(zone.country) ?? 0) + 1);
    }
    expect(seFactions.filter((f) => f.name === 'Singapur')).toHaveLength(1);
    expect(seZonesOfCountry.get('SG')).toBe(1);
    const seMatches = libraryFlagMatches(seAsia, { source: 'region', grouping: 'zones' }, catalogue);
    expect(seMatches.map((m) => [seNames.get(m.factionId), m.flagId])).toStrictEqual([['Singapur', 'world:sgp']]);
    // Africa by countries: both Congos resolve by their ISO alpha-3 zone code.
    const africa = regionLibraryMap(regionWithParts('africa'), 'africa', 'countries');
    const afFactions = libraryFactions(africa, 'zones');
    const afNames = new Map(afFactions.map((f) => [f.key, f.name]));
    const afMatches = libraryFlagMatches(africa, { source: 'region', grouping: 'zones' }, catalogue);
    const byName = new Map(afMatches.map((m) => [afNames.get(m.factionId), m.flagId]));
    expect(byName.get('Congo')).toBe('world:cog');
    expect(byName.get('República Democrática del Congo')).toBe('world:cod');
    expect(afMatches).toHaveLength(55);
    expect(afFactions.filter((f) => !afMatches.some((m) => m.factionId === f.key)).map((f) => f.name)).toStrictEqual([
      'Sahara Occidental',
    ]);
    expect(byName.get('Santa Elena')).toBe('world:shn');
  });

  it('matches a whole country by its ISO zone code before its name', () => {
    const map: LibraryMap = {
      id: 'zt',
      name: 'Prueba',
      zones: [{ key: 'CG', name: 'Congo', country: 'CG', iso3: 'COG', polygons: [] }],
      exclude: [],
      regions: [],
      params: { side: 64, margin: 0.02, minPieceSize: 1, projection: 'laea', tiling: false },
      insets: [],
    };
    const fake = [
      { id: 'world:cog', group: 'world' as const, name: 'Otro nombre' },
      { id: 'world:cod', group: 'world' as const, name: 'Congo' },
    ];
    expect(libraryFlagMatches(map, { source: 'region', grouping: 'zones' }, fake)).toStrictEqual([
      { factionId: 'CG', flagId: 'world:cog' },
    ]);
    // Without a catalogue entry for the ISO code, the name fallback still applies to the whole country.
    const fallback: LibraryMap = {
      ...map,
      zones: [{ key: 'ZZ', name: 'Narnia', country: 'ZZ', iso3: 'ZZZ', polygons: [] }],
    };
    const narnia = [{ id: 'world:nar', group: 'world' as const, name: 'Narnia' }];
    expect(libraryFlagMatches(fallback, { source: 'region', grouping: 'zones' }, narnia)).toStrictEqual([
      { factionId: 'ZZ', flagId: 'world:nar' },
    ]);
  });

  it('never assigns flags to an invented map or to Spanish provinces', () => {
    const invented = inventedMap(123456, 36);
    expect(libraryFlagMatches(invented, { source: 'invented', grouping: 'zones' }, catalogue)).toStrictEqual([]);

    const spain = readLibraryCountry(publicFile('/library/countries/ES.json'));
    if (!spain.ok) throw new Error(spain.error);
    expect(libraryFlagMatches(spain.value, { source: 'country', grouping: 'zones' }, catalogue)).toStrictEqual([]);
    expect(libraryFlagMatches(spain.value, { source: 'country', grouping: 'regions' }, catalogue)).toStrictEqual([]);
  });
});

describe('spec 052 T4.9 regional flags in library maps (real data)', () => {
  const pairs = (
    map: LibraryMap,
    grouping: 'zones' | 'regions',
    matches: readonly { factionId: string; flagId: string }[],
  ): [string, string][] => {
    const names = new Map(libraryFactions(map, grouping).map((f) => [f.key, f.name]));
    return matches.map((m) => [names.get(m.factionId)!, m.flagId]);
  };

  it('assigns Spanish provinces by zone code and communities by Spanish name, never crossing countries', () => {
    const spain = readLibraryCountry(publicFile('/library/countries/ES.json'));
    if (!spain.ok) throw new Error(spain.error);
    const zones = libraryFlagMatches(spain.value, { source: 'country', grouping: 'zones' }, catalogue, regionalCatalogue);
    expect(zones).toHaveLength(52);
    expect(zones.every((m) => m.flagId.startsWith('region:esp:'))).toBe(true);
    const zonePairs = new Map(pairs(spain.value, 'zones', zones));
    expect(zonePairs.get('Álava')).toBe('region:esp:alava');
    expect(zonePairs.get('Albacete')).toBe('region:esp:albacete');
    expect(zonePairs.get('Barcelona')).toBe('region:esp:barcelona');
    expect(zonePairs.get('La Rioja')).toBe('region:esp:la-rioja');
    expect(zonePairs.get('Navarra')).toBe('region:esp:navarra');
    expect(zonePairs.get('Ceuta')).toBe('region:esp:ceuta');
    expect(zonePairs.get('Madrid')).toBe('region:esp:madrid');
    expect(zonePairs.get('Vizcaya')).toBe('region:esp:vizcaya');
    expect(zonePairs.get('Zaragoza')).toBe('region:esp:zaragoza');
    expect(libraryFactions(spain.value, 'zones').filter((f) => !zonePairs.has(f.name)).map((f) => f.name)).toStrictEqual([]);

    const regions = libraryFlagMatches(spain.value, { source: 'country', grouping: 'regions' }, catalogue, regionalCatalogue);
    expect(regions).toHaveLength(19);
    const regionPairs = new Map(pairs(spain.value, 'regions', regions));
    expect(regionPairs.get('Andalucía')).toBe('region:esp:andalucia');
    expect(regionPairs.get('Aragón')).toBe('region:esp:aragon');
    expect(regionPairs.get('Extremadura')).toBe('region:esp:extremadura');
    expect(regionPairs.get('Asturias')).toBe('region:esp:asturias');
    expect(regionPairs.get('Cantabria')).toBe('region:esp:cantabria');
    expect(regionPairs.get('Castilla y León')).toBe('region:esp:castilla-y-leon');
    expect(regionPairs.get('Cataluña')).toBe('region:esp:cataluna');
    expect(regionPairs.get('Galicia')).toBe('region:esp:galicia');
    expect(regionPairs.get('La Rioja')).toBe('region:esp:la-rioja');
    expect(regionPairs.get('Ceuta')).toBe('region:esp:ceuta');
    expect(regionPairs.has('Melilla')).toBe(true);
    expect(regionPairs.has('País Vasco')).toBe(true);
    expect([...new Set(libraryFactions(spain.value, 'regions').map((f) => f.name))].filter((name) => !regionPairs.has(name))).toStrictEqual([]);

    // Same names on both sides of the Atlantic resolve within their own country only: Argentina and Spain both have La Rioja.
    const argentina = readLibraryCountry(publicFile('/library/countries/AR.json'));
    if (!argentina.ok) throw new Error(argentina.error);
    const argZones = libraryFlagMatches(argentina.value, { source: 'country', grouping: 'zones' }, catalogue, regionalCatalogue);
    expect(new Map(pairs(argentina.value, 'zones', argZones)).get('La Rioja')).toBe('region:arg:la-rioja');
    const laRiojas: LibraryMap = {
      id: 'la-rioja',
      name: 'Dos La Riojas',
      zones: [
        { key: 'AR:ARG-9999', name: 'La Rioja', country: 'AR', iso3: 'ARG', polygons: [] },
        { key: 'ES:ESP-9999', name: 'La Rioja', country: 'ES', iso3: 'ESP', polygons: [] },
      ],
      exclude: [],
      regions: [],
      params: { side: 64, margin: 0.02, minPieceSize: 1, projection: 'laea', tiling: false },
      insets: [],
    };
    expect(libraryFlagMatches(laRiojas, { source: 'country', grouping: 'zones' }, catalogue, regionalCatalogue)).toStrictEqual([
      { factionId: 'AR:ARG-9999', flagId: 'region:arg:la-rioja' },
      { factionId: 'ES:ESP-9999', flagId: 'region:esp:la-rioja' },
    ]);
    // Argentina with a Spanish-only region name never receives the Spanish flag.
    const wrongName: LibraryMap = {
      ...laRiojas,
      zones: [{ key: 'AR:ARG-9998', name: 'Andalucía', country: 'AR', iso3: 'ARG', polygons: [] }],
    };
    expect(libraryFlagMatches(wrongName, { source: 'country', grouping: 'zones' }, catalogue, regionalCatalogue)).toStrictEqual([]);
  });

  it('matches all US states (51 of 51) and Europe South provinces from real data', () => {
    const us = readLibraryCountry(publicFile('/library/countries/US.json'));
    if (!us.ok) throw new Error(us.error);
    const usMatches = libraryFlagMatches(us.value, { source: 'country', grouping: 'zones' }, catalogue, regionalCatalogue);
    expect(usMatches).toHaveLength(51);
    expect(usMatches.every((m) => m.flagId.startsWith('region:usa:'))).toBe(true);
    const usPairs = new Map(pairs(us.value, 'zones', usMatches));
    expect(usPairs.get('Texas')).toBe('region:usa:texas');
    expect(usPairs.get('Washington D. C.')).toBe('region:usa:washington-d-c');
    expect(usPairs.get('Misisipi')).toBe('region:usa:misisipi');
    expect(libraryFactions(us.value, 'zones').filter((f) => !usPairs.has(f.name)).map((f) => f.name)).toStrictEqual([]);
    // US regions (Census divisions) get no regional flags: regional matching is by zone code or subnational name, not group.
    expect(libraryFlagMatches(us.value, { source: 'country', grouping: 'regions' }, catalogue, regionalCatalogue)).toStrictEqual([]);

    const south = regionLibraryMap(regionWithParts('europe-south'), 'europe-south', 'provinces');
    const southMatches = libraryFlagMatches(south, { source: 'region', grouping: 'zones' }, catalogue, regionalCatalogue);
    expect(southMatches).toHaveLength(116);
    const southPairs = new Map(pairs(south, 'zones', southMatches));
    expect(southPairs.get('Barcelona')).toBe('region:esp:barcelona');
    expect(southPairs.get('Pontevedra')).toBe('region:esp:pontevedra');
    expect(southPairs.get('Sevilla')).toBe('region:esp:sevilla');
    expect(southPairs.get('Liguria')).toBe('region:ita:liguria');
  });

  it('fills Europe and Caribbean countries with regional flags where no world flag exists', () => {
    const europe = regionLibraryMap(regionWithParts('europe'), 'europe', 'countries');
    const euMatches = libraryFlagMatches(europe, { source: 'region', grouping: 'zones' }, catalogue, regionalCatalogue);
    expect(euMatches).toHaveLength(47);
    const euPairs = new Map(pairs(europe, 'zones', euMatches));
    expect(euPairs.get('España')).toBe('world:esp');
    expect(euPairs.get('Mónaco')).toBe('world:mco');
    expect(euPairs.get('Vaticano')).toBe('world:vat');
    expect(euPairs.get('Islas Feroe')).toMatch(/^region:fro:/);
    expect(euPairs.get('Isla de Man')).toMatch(/^region:imn:/);

    const caribbean = regionLibraryMap(regionWithParts('america-caribbean'), 'america-caribbean', 'countries');
    const carMatches = libraryFlagMatches(caribbean, { source: 'region', grouping: 'zones' }, catalogue, regionalCatalogue);
    expect(carMatches).toHaveLength(23);
    const carPairs = new Map(pairs(caribbean, 'zones', carMatches));
    expect(carPairs.get('Aruba')).toBe('region:abw:aruba');
    expect(carPairs.get('Curazao')).toBe('region:cuw:curazao');
    expect(carPairs.get('Sint Maarten')).toBe('world:sxm');
    expect(carPairs.get('Islas Vírgenes Británicas')).toBe('world:vgb');
  });

  it('flags every country of every region map with a flag except the disputed one and the dependencies without an official flag of their own', () => {
    const unmatched = new Set<string>();
    for (const id of readdirSync(new URL('../public/library/regions/', import.meta.url))
      .filter((file) => file.endsWith('.json') && file !== 'index.json')
      .map((file) => file.slice(0, -5))) {
      let map: LibraryMap;
      try {
        map = regionLibraryMap(regionWithParts(id), id, 'countries');
      } catch {
        continue;
      }
      const factions = libraryFactions(map, 'zones');
      const matched = new Set(
        libraryFlagMatches(map, { source: 'region', grouping: 'zones' }, catalogue, regionalCatalogue).map((m) => m.factionId),
      );
      for (const faction of factions) if (!matched.has(faction.key)) unmatched.add(faction.name);
    }
    expect([...unmatched].sort()).toStrictEqual([
      'Sahara Occidental',
      'San Bartolomé',
      'San Martín',
      'San Pedro y Miquelón',
      'Wallis y Futuna',
    ]);
  });

  it('never assigns regional flags on Germany 1850, far historical maps or invented maps, and skips countries without any', () => {
    const raw = rawJson('historical/1850-germany.json');
    const bytes = encodeJson(raw);
    const parsed = readHistoricalMap(bytes);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(libraryFlagMatches(parsed.value, { source: 'historical', grouping: 'zones', year: 1850 }, catalogue, regionalCatalogue)).toStrictEqual([]);
    expect(libraryFlagMatches(parsed.value, { source: 'historical', grouping: 'zones' }, catalogue, regionalCatalogue)).toStrictEqual([]);
    expect(libraryNeedsRegionalCatalogue(parsed.value, { source: 'historical', grouping: 'zones', year: 1850 }, (code) => code === 'ESP')).toBe(false);

    const invented = inventedMap(123456, 36);
    expect(libraryFlagMatches(invented, { source: 'invented', grouping: 'zones' }, catalogue, regionalCatalogue)).toStrictEqual([]);
    expect(libraryNeedsRegionalCatalogue(invented, { source: 'invented', grouping: 'zones' }, (code) => code === 'ESP')).toBe(false);

    const mali = readLibraryCountry(publicFile('/library/countries/ML.json'));
    if (!mali.ok) throw new Error(mali.error);
    expect(libraryFlagMatches(mali.value, { source: 'country', grouping: 'zones' }, catalogue, regionalCatalogue)).toStrictEqual([]);
    expect(libraryNeedsRegionalCatalogue(mali.value, { source: 'country', grouping: 'zones' }, (code) => code === 'ESP')).toBe(false);

    const spain = readLibraryCountry(publicFile('/library/countries/ES.json'));
    if (!spain.ok) throw new Error(spain.error);
    expect(libraryNeedsRegionalCatalogue(spain.value, { source: 'country', grouping: 'zones' }, (code) => code === 'ESP')).toBe(true);
    expect(libraryNeedsRegionalCatalogue(spain.value, { source: 'country', grouping: 'zones' }, () => false)).toBe(false);
  });
});

// ------------------------------- UI harness -------------------------------

type Listener = (ev: Record<string, unknown>) => void;
const focusedEls: FakeEl[] = [];

class FakeEl {
  tagName: string;
  className = '';
  id = '';
  textContent = '';
  type = '';
  value = '';
  placeholder = '';
  autocomplete = '';
  htmlFor = '';
  maxLength = 0;
  accept = '';
  hidden = false;
  disabled = false;
  checked = false;
  tabIndex = 0;
  width = 800;
  height = 520;
  files: unknown[] | null = null;
  src = '';
  alt = '';
  loading = '';
  decoding = '';
  scrollCalls: unknown[] = [];
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  listeners = new Map<string, Listener[]>();

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  append(...nodes: (FakeEl | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const t = new FakeEl('#text');
        t.textContent = node;
        this.children.push(t);
      } else {
        this.children.push(node);
      }
    }
  }

  replaceChildren(...nodes: (FakeEl | string)[]): void {
    this.children = [];
    this.append(...nodes);
  }

  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
    if (name === 'id') this.id = val;
    if (name === 'class') this.className = val;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((l) => l !== fn),
    );
  }

  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const event = { preventDefault: () => {}, target: this, ...ev };
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }

  click(): void {
    if (this.disabled) return;
    this.dispatch('click');
  }

  scrollIntoView(opts?: unknown): void {
    this.scrollCalls.push(opts);
  }

  focus(): void {
    focusedEls.push(this);
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.width, height: this.height };
  }

  getContext(): Record<string, unknown> {
    return {
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      rect() {},
      clip() {},
      save() {},
      restore() {},
      setLineDash() {},
      putImageData() {},
      drawImage() {},
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    };
  }
}

function findAll(root: FakeEl, pred: (el: FakeEl) => boolean, out: FakeEl[] = []): FakeEl[] {
  if (pred(root)) out.push(root);
  for (const child of root.children) findAll(child, pred, out);
  return out;
}
function findOne(root: FakeEl, pred: (el: FakeEl) => boolean): FakeEl | undefined {
  return findAll(root, pred)[0];
}
function allText(root: FakeEl): string {
  const parts: string[] = [];
  if (root.textContent !== '') parts.push(root.textContent);
  for (const child of root.children) parts.push(allText(child));
  return parts.join(' ');
}
const click = (parent: FakeEl, pred: (el: FakeEl) => boolean): void => findOne(parent, pred)!.click();
const byClass = (root: FakeEl, name: string): FakeEl[] => findAll(root, (el) => el.className.split(/\s+/).includes(name));

async function waitFor(condition: () => boolean, label = 'condition', timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function fakeOwnMap(name: string): OwnMap {
  return {
    id: 'u-abc1234567890def',
    name,
    version: 1,
    digest: '0'.repeat(64),
    territories: 3,
    factions: 2,
    bytes: 1234,
    flags: false,
    updatedAt: 1700000000000,
  };
}

function fakePkgForCuration(curation: string): ConvertedPackage {
  const parsed = JSON.parse(curation) as { factions: { name: string; color?: string }[] };
  const presentation = {
    factions: parsed.factions.map((f, i) => ({ id: i + 1, name: f.name, ...(f.color === undefined ? {} : { color: f.color }) })),
  };
  return {
    files: {
      'map.json': encodeJson({ territories: [] }),
      'ids.png': new Uint8Array([137, 80, 78, 71, 1]),
      'presentation.json': encodeJson(presentation),
    },
    width: 64,
    height: 64,
    territories: 3,
    factions: parsed.factions.length,
    warnings: [],
  };
}

interface UploadCapture {
  readonly name: string;
  readonly files: readonly { name: string; bytes: Uint8Array }[];
}

interface HarnessOptions {
  readonly loadBytes?: (url: string) => Promise<Uint8Array | null>;
  readonly catalogueLoader?: () => Promise<readonly CatalogueFlag[]>;
  readonly regionalCatalogueLoader?: (
    countries: readonly string[],
  ) => Promise<RegionalCatalogueOutcome | readonly RegionalCatalogueFlag[]>;
  readonly sessionRun?: (request: any, onStage?: any) => Promise<any>;
  readonly sessionCancel?: () => void;
}

function mount(options: HarnessOptions = {}) {
  const parent = new FakeEl('div');
  const ownFileSlot = new FakeEl('div');
  const runCalls: any[] = [];
  const uploads: UploadCapture[] = [];
  const cancel = vi.fn(options.sessionCancel ?? (() => {}));
  let lastPkg: ConvertedPackage | undefined;
  const session: ImportSession = {
    run: vi.fn((request: any, onStage?: any) => {
      runCalls.push(request);
      const result =
        options.sessionRun !== undefined
          ? options.sessionRun(request, onStage)
          : request.job === 'flag-atlas'
            ? packFlagAtlas(request.flags)
            : Promise.resolve({ ok: true, package: fakePkgForCuration(request.curation) });
      return result.then((res: any) => {
        if (request.job === 'convert' && res?.ok === true) lastPkg = res.package;
        return res;
      });
    }) as ImportSession['run'],
    cancel,
    running: () => false,
  };
  const uploadOwnMap = vi.fn((name: string, files: readonly { name: string; bytes: Uint8Array }[]) => {
    uploads.push({ name, files });
    return Promise.resolve({ ok: true as const, value: fakeOwnMap(name) });
  });
  const net = { uploadOwnMap } as unknown as PlayNet;
  let back: (() => void) | undefined;
  const dispose = mountImportLibrary(parent as unknown as HTMLElement, {
    session,
    net,
    loadBytes: options.loadBytes ?? loadBytes,
    catalogueLoader: options.catalogueLoader ?? (() => Promise.resolve(catalogue)),
    regionalCatalogueLoader: options.regionalCatalogueLoader ?? (() => Promise.resolve([])),
    ownFileSlot: ownFileSlot as unknown as HTMLElement,
    onOpenAdvanced: vi.fn(),
    setBackAction: (action) => {
      back = action;
    },
  });
  return {
    parent,
    runCalls,
    uploads,
    uploadOwnMap,
    session,
    cancel,
    dispose,
    lastPkg: () => lastPkg,
    back: () => back,
  };
}

async function openRegionReview(
  parent: FakeEl,
  continent: string,
  regionId: string,
  mode: 'countries' | 'provinces' = 'countries',
): Promise<void> {
  await waitFor(() => findOne(parent, (el) => el.id === 'lib-tab-regions') !== undefined, 'tabs');
  click(parent, (el) => el.id === 'lib-tab-regions');
  await waitFor(() => findAll(parent, (el) => el.className === 'reg-cont-btn').length > 0, 'continents');
  click(parent, (el) => el.className === 'reg-cont-btn' && el.dataset.continent === continent);
  await waitFor(() => findOne(parent, (el) => el.dataset.regionId === regionId) !== undefined, 'region card');
  click(parent, (el) => el.dataset.regionId === regionId);
  if (mode === 'provinces') click(parent, (el) => el.id === 'lib-reg-mode-provinces');
  click(parent, (el) => el.id === 'lib-reg-continue');
  await waitFor(() => findOne(parent, (el) => el.id === 'lib-map-name') !== undefined, 'review');
}

async function openHistoricalReview(parent: FakeEl, id: string): Promise<void> {
  await waitFor(() => findOne(parent, (el) => el.id === 'lib-tab-historical') !== undefined, 'tabs');
  click(parent, (el) => el.id === 'lib-tab-historical');
  await waitFor(() => findAll(parent, (el) => el.dataset.historicalId !== undefined).length > 0, 'historical cards');
  click(parent, (el) => el.dataset.historicalId === id);
  click(parent, (el) => el.id === 'lib-hist-continue');
  await waitFor(() => findOne(parent, (el) => el.id === 'lib-map-name') !== undefined, 'review');
}

async function openCountryReview(parent: FakeEl, id: string): Promise<void> {
  await waitFor(() => findOne(parent, (el) => el.id === 'lib-tab-countries') !== undefined, 'tabs');
  click(parent, (el) => el.id === 'lib-tab-countries');
  await waitFor(() => findOne(parent, (el) => el.dataset.countryId === id) !== undefined, `country ${id}`);
  click(parent, (el) => el.dataset.countryId === id);
  await waitFor(() => findOne(parent, (el) => el.id === 'lib-map-name') !== undefined, 'review');
}

const flagsCheckbox = (root: FakeEl): FakeEl | undefined => byClass(root, 'lib-flags-check')[0];
const checkboxInput = (root: FakeEl): FakeEl | undefined => {
  const row = flagsCheckbox(root);
  return row === undefined ? undefined : findOne(row, (el) => el.tagName === 'INPUT');
};

describe('spec 052 FR-990 library review "Con banderas"', () => {
  const prevDoc = globalThis.document;
  const prevWin = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    focusedEls.length = 0;
    (globalThis as unknown as { document: unknown }).document = { createElement: (tag: string) => new FakeEl(tag) };
    (globalThis as unknown as { window: unknown }).window = { innerWidth: 1280, matchMedia: () => ({ matches: false }) };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevDoc === undefined) delete (globalThis as unknown as { document?: unknown }).document;
    else (globalThis as unknown as { document: unknown }).document = prevDoc;
    if (prevWin === undefined) delete (globalThis as unknown as { window?: unknown }).window;
    else (globalThis as unknown as { window: unknown }).window = prevWin;
  });

  it('shows "Con banderas · 45 de 47" checked for Europe by countries and packages every matched country flag', async () => {
    const loader = vi.fn(() => Promise.resolve(catalogue));
    const h = mount({ catalogueLoader: loader });
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-countries') !== undefined);
    expect(loader).not.toHaveBeenCalled();
    await openRegionReview(h.parent, 'Europa', 'europe');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox');
    expect(loader).toHaveBeenCalledTimes(1);
    const box = checkboxInput(h.parent)!;
    expect(box.checked).toBe(true);
    expect(allText(flagsCheckbox(h.parent)!)).toContain(
      fillTemplate(STRINGS.libFlagsOption, { count: 45, total: 47 }),
    );

    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1, 'upload', 15_000);
    const jobs = h.runCalls.map((r) => r.job);
    expect(jobs).toStrictEqual(['convert', 'flag-atlas']);
    const atlasReq = h.runCalls[1] as { flags: { key: string }[] };
    expect(atlasReq.flags).toHaveLength(45);
    const uploaded = h.uploads[0]!;
    expect(uploaded.files.map((f) => f.name)).toStrictEqual([
      'map.json',
      'ids.png',
      'presentation.json',
      'flags.png',
      'provenance.json',
    ]);
    const pres = JSON.parse(new TextDecoder().decode(uploaded.files.find((f) => f.name === 'presentation.json')!.bytes)) as {
      flags: { count: number; file: string };
      factions: { name: string; flag?: number }[];
    };
    expect(pres.flags.file).toBe('flags.png');
    expect(pres.flags.count).toBe(45);
    const flagged = pres.factions.filter((f) => f.flag !== undefined);
    expect(flagged).toHaveLength(45);
    expect(new Set(flagged.map((f) => f.flag)).size).toBe(45);
    expect(pres.factions.find((f) => f.name === 'Mónaco')?.flag).toBeDefined();
    expect(pres.factions.find((f) => f.name === 'Vaticano')?.flag).toBeDefined();
    for (const name of ['Islas Feroe', 'Isla de Man']) {
      expect(pres.factions.find((f) => f.name === name)?.flag).toBeUndefined();
    }
    const manifest = JSON.parse(new TextDecoder().decode(uploaded.files.find((f) => f.name === 'provenance.json')!.bytes)) as {
      atlasSha256: string;
      flags: { origin: string; slot: number }[];
    };
    expect(manifest.flags).toHaveLength(45);
    expect(manifest.flags.every((f) => f.origin === 'catalogue')).toBe(true);
    expect(manifest.atlasSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('shows no checkbox for provinces mode without single-zone countries and uploads the three core files without flags', async () => {
    const loader = vi.fn(() => Promise.resolve(catalogue));
    const h = mount({ catalogueLoader: loader });
    await openRegionReview(h.parent, 'África', 'africa-north', 'provinces');
    await waitFor(() => loader.mock.calls.length > 0, 'catalogue request');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert']);
    expect(h.uploads[0]!.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
  });

  it('shows no checkbox for Mexico, Guatemala, Panama and Belize provinces, and shows Singapore only in Southeast Asia by provinces', async () => {
    const loader = vi.fn(() => Promise.resolve(catalogue));
    const h = mount({ catalogueLoader: loader });
    await openRegionReview(h.parent, 'América', 'america-central', 'provinces');
    await waitFor(() => loader.mock.calls.length > 0, 'catalogue request');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    // Back to the picker and choose North America by provinces: only single-zone Bermuda is a whole country; Mexico state has no flag.
    click(h.parent, (el) => el.textContent === STRINGS.libBackChooseBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-regions') !== undefined, 'back at pick');
    click(h.parent, (el) => el.className === 'reg-cont-btn' && el.dataset.continent === 'América');
    click(h.parent, (el) => el.dataset.regionId === 'america-north');
    click(h.parent, (el) => el.id === 'lib-reg-mode-provinces');
    click(h.parent, (el) => el.id === 'lib-reg-continue');
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined, 'review');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'Bermuda flag checkbox');
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 1, total: 102 }));
    expect(allText(flagsCheckbox(h.parent)!)).not.toContain('México');

    // Southeast Asia by provinces: only Singapore (a single-zone country) gets a flag.
    const h2 = mount({ catalogueLoader: () => Promise.resolve(catalogue) });
    await openRegionReview(h2.parent, 'Asia', 'asia-south-east', 'provinces');
    await waitFor(() => flagsCheckbox(h2.parent) !== undefined, 'Singapore checkbox');
    expect(allText(flagsCheckbox(h2.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 1, total: 274 }));
  });

  it('shows no checkbox and asks no catalogue for an invented map', async () => {
    const loader = vi.fn(() => Promise.resolve(catalogue));
    const h = mount({ catalogueLoader: loader });
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-invented') !== undefined);
    click(h.parent, (el) => el.id === 'lib-tab-invented');
    await waitFor(() => findOne(h.parent, (el) => el.textContent === STRINGS.libInvUseBtn) !== undefined);
    click(h.parent, (el) => el.textContent === STRINGS.libInvUseBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    expect(loader).not.toHaveBeenCalled();
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert']);
    expect(h.uploads[0]!.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
  });

  it('shows no checkbox and asks no catalogue for a far historical map (1500)', async () => {
    const historicalIndex = {
      v: 1,
      maps: [{ id: '1500-europe', name: 'Europa 1500', year: 1500, zone: 'Europa', zones: 59, bytes: 123 }],
    };
    const loader = vi.fn(() => Promise.resolve(catalogue));
    const h = mount({
      catalogueLoader: loader,
      loadBytes: (url) =>
        url === '/library/historical/index.json' ? Promise.resolve(encodeJson(historicalIndex)) : loadBytes(url),
    });
    await openHistoricalReview(h.parent, '1500-europe');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    expect(loader).not.toHaveBeenCalled();
  });

  it('assigns the 1815 catalogue on a historical map of that era (8 of 26) and packages the flags', async () => {
    const raw = rawJson('historical/1900-europe.json');
    raw.id = '1815-europe';
    raw.name = 'Europa 1815';
    const mapBytes = encodeJson(raw);
    const historicalIndex = {
      v: 1,
      maps: [{ id: '1815-europe', name: 'Europa 1815', year: 1815, zone: 'Europa', zones: 26, bytes: mapBytes.length }],
    };
    const loader = vi.fn(() => Promise.resolve(catalogue));
    const h = mount({
      catalogueLoader: loader,
      loadBytes: (url) => {
        if (url === '/library/historical/index.json') return Promise.resolve(encodeJson(historicalIndex));
        if (url === '/library/historical/1815-europe.json') return Promise.resolve(mapBytes);
        return loadBytes(url);
      },
    });
    await openHistoricalReview(h.parent, '1815-europe');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox');
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 8, total: 26 }));
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1, 'upload', 15_000);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert', 'flag-atlas']);
    const atlasReq = h.runCalls[1] as { flags: { key: string }[] };
    expect([...atlasReq.flags.map((f) => f.key)].sort()).toStrictEqual([
      '1815:dnk',
      '1815:esp',
      '1815:fra',
      '1815:gbr',
      '1815:mar',
      '1815:nld',
      '1815:prt',
      '1815:rus',
    ]);
    expect(h.uploads[0]!.files.map((f) => f.name)).toStrictEqual([
      'map.json',
      'ids.png',
      'presentation.json',
      'flags.png',
      'provenance.json',
    ]);
  });

  it('unchecked sends byte-identical core files and keeps the choice after an error', async () => {
    let failConvert = false;
    const h = mount({
      sessionRun: (request) => {
        if (request.job === 'convert') {
          if (failConvert) {
            failConvert = false;
            return Promise.resolve({ ok: false, problem: 'worker-failed' });
          }
          const pkg = fakePkgForCuration(request.curation);
          return Promise.resolve({ ok: true, package: pkg });
        }
        return packFlagAtlas(request.flags);
      },
    });
    await openRegionReview(h.parent, 'Asia', 'asia-central');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox');
    const box = checkboxInput(h.parent)!;
    expect(box.checked).toBe(true);
    box.checked = false;
    box.dispatch('change');

    failConvert = true;
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => findOne(h.parent, (el) => el.textContent === STRINGS.libBackReviewBtn) !== undefined, 'error screen');
    click(h.parent, (el) => el.textContent === STRINGS.libBackReviewBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined, 'review again');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'checkbox again');
    expect(checkboxInput(h.parent)!.checked).toBe(false);

    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1, 'upload');
    expect(h.runCalls.filter((r) => r.job === 'flag-atlas')).toHaveLength(0);
    const pkg = h.lastPkg()!;
    const files = h.uploads[0]!.files;
    expect(files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
    expect(files[0]!.bytes).toBe(pkg.files['map.json']);
    expect(files[1]!.bytes).toBe(pkg.files['ids.png']);
    expect(files[2]!.bytes).toBe(pkg.files['presentation.json']);
  });

  it('shows a clear notice when the catalogue fails to load and still creates the map without flags', async () => {
    const loader = vi.fn(() => Promise.reject(new Error('offline')));
    const h = mount({ catalogueLoader: loader });
    await openRegionReview(h.parent, 'Asia', 'asia-central');
    await waitFor(() => byClass(h.parent, 'lib-flags-note').length === 1, 'catalogue notice');
    const note = byClass(h.parent, 'lib-flags-note')[0]!;
    expect(allText(note)).toContain(STRINGS.libFlagsLoadFail);
    expect(note.getAttribute('role')).toBe('alert');
    expect(flagsCheckbox(h.parent)).toBeUndefined();

    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert']);
    expect(h.uploads[0]!.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
  });

  it('waits for a pending catalogue on Create, and Cancel stops the wait without converting', async () => {
    // Create while loading: shows the catalogue stage and converts once it resolves.
    let resolveCatalogue!: (value: readonly CatalogueFlag[]) => void;
    const pending = new Promise<readonly CatalogueFlag[]>((resolve) => {
      resolveCatalogue = resolve;
    });
    const h = mount({ catalogueLoader: () => pending });
    await openRegionReview(h.parent, 'Asia', 'asia-central');
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => allText(h.parent).includes(STRINGS.libFlagsLoading), 'catalogue loading label');
    expect(h.runCalls).toHaveLength(0);
    resolveCatalogue(catalogue);
    await waitFor(() => h.uploads.length === 1, 'upload after catalogue');
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert', 'flag-atlas']);
    expect(h.uploads[0]!.files).toHaveLength(5);

    // Cancel while waiting: no conversion starts even after the catalogue answers.
    let resolveCancelled!: (value: readonly CatalogueFlag[]) => void;
    const cancelledPending = new Promise<readonly CatalogueFlag[]>((resolve) => {
      resolveCancelled = resolve;
    });
    const h2 = mount({ catalogueLoader: () => cancelledPending });
    await openRegionReview(h2.parent, 'Asia', 'asia-central');
    click(h2.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => allText(h2.parent).includes(STRINGS.libFlagsLoading), 'catalogue loading label');
    click(h2.parent, (el) => el.textContent === STRINGS.libCancelBtn);
    expect(h2.cancel).toHaveBeenCalledTimes(1);
    resolveCancelled(catalogue);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h2.runCalls).toHaveLength(0);
    expect(h2.uploads).toHaveLength(0);
    expect(findOne(h2.parent, (el) => el.id === 'lib-map-name')).toBeDefined();
  });

  it('discards a late catalogue answer requested by another map', async () => {
    let resolveCatalogue!: (value: readonly CatalogueFlag[]) => void;
    const pending = new Promise<readonly CatalogueFlag[]>((resolve) => {
      resolveCatalogue = resolve;
    });
    const loader = vi.fn(() => pending);
    const h = mount({ catalogueLoader: loader });
    await openRegionReview(h.parent, 'Asia', 'asia-central');
    expect(loader).toHaveBeenCalledTimes(1);
    // Back to choose and open a different map (Africa South by provinces: no match) before the answer arrives.
    click(h.parent, (el) => el.id === 'lib-back-choose' || el.textContent === STRINGS.libBackChooseBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-regions') !== undefined, 'back at pick');
    click(h.parent, (el) => el.className === 'reg-cont-btn' && el.dataset.continent === 'África');
    click(h.parent, (el) => el.dataset.regionId === 'africa-south');
    click(h.parent, (el) => el.id === 'lib-reg-mode-provinces');
    click(h.parent, (el) => el.id === 'lib-reg-continue');
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined, 'second review');
    resolveCatalogue(catalogue);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('on flag packaging failure offers "Crear sin banderas" without converting again', async () => {
    let convertCalls = 0;
    const h = mount({
      sessionRun: (request) => {
        if (request.job === 'convert') {
          convertCalls++;
          return Promise.resolve({ ok: true, package: fakePkgForCuration(request.curation) });
        }
        return Promise.resolve({ ok: false, errors: [{ kind: 'flag-atlas-encode-failed' }] });
      },
    });
    await openRegionReview(h.parent, 'Asia', 'asia-central');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox');
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => findOne(h.parent, (el) => el.textContent === STRINGS.libFlagsContinueNoFlags) !== undefined, 'flag failure');
    expect(allText(h.parent)).toContain(STRINGS.libFlagsFailTitle);
    expect(allText(h.parent)).toContain(STRINGS.libFlagsFailNote);
    expect(convertCalls).toBe(1);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert', 'flag-atlas']);

    click(h.parent, (el) => el.textContent === STRINGS.libFlagsContinueNoFlags);
    await waitFor(() => h.uploads.length === 1, 'upload without flags');
    expect(convertCalls).toBe(1);
    expect(h.runCalls.filter((r) => r.job === 'convert')).toHaveLength(1);
    expect(h.uploads[0]!.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
  });

  it('creates a complete flagged package that passes the shared server validation', async () => {
    const session = createImportSession((): JobPort => {
      let deliver: ((message: any) => void) | undefined;
      let dead = false;
      return {
        post: (request) => {
          if (request.job === 'flag-atlas') {
            void runFlagAtlasJob(request, (message) => {
              if (!dead) deliver!(message);
            });
            return;
          }
          void runJob(request, (message) => {
            if (!dead) deliver!(message);
          });
        },
        listen: (onMessage) => {
          deliver = onMessage;
        },
        end: () => {
          dead = true;
        },
      };
    });
    const parent = new FakeEl('div');
    const uploads: UploadCapture[] = [];
    const net = {
      uploadOwnMap: (name: string, files: readonly { name: string; bytes: Uint8Array }[]) => {
        uploads.push({ name, files });
        return Promise.resolve({ ok: true as const, value: fakeOwnMap(name) });
      },
    } as unknown as PlayNet;
    mountImportLibrary(parent as unknown as HTMLElement, {
      session,
      net,
      loadBytes,
      catalogueLoader: () => Promise.resolve(catalogue),
      regionalCatalogueLoader: () => Promise.resolve([]),
      onOpenAdvanced: vi.fn(),
    });
    await openRegionReview(parent, 'Asia', 'asia-central');
    await waitFor(() => flagsCheckbox(parent) !== undefined, 'flags checkbox');
    expect(allText(flagsCheckbox(parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 5, total: 5 }));
    click(parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => uploads.length === 1, 'real conversion upload', 60_000);
    const uploaded = uploads[0]!;
    expect(uploaded.files.map((f) => f.name)).toStrictEqual([
      'map.json',
      'ids.png',
      'presentation.json',
      'flags.png',
      'provenance.json',
    ]);
    const frame = encodeUpload(uploaded.name, uploaded.files);
    const limits: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
    const verdict = await validatePackage(frame, limits);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(verdict.factions).toBe(5);
    expect(verdict.flags?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const provenance = JSON.parse(verdict.flags!.provenanceJson) as { flags: { origin: string }[] };
    expect(provenance.flags).toHaveLength(5);
    expect(provenance.flags.every((f) => f.origin === 'catalogue')).toBe(true);
  }, 120_000);

  it('T4.9 fills Europe by countries (47 of 47) with real regional flags and packages all 47', async () => {
    const regionalLoader = vi.fn(() => Promise.resolve(regionalCatalogue));
    const h = mount({ regionalCatalogueLoader: regionalLoader });
    await openRegionReview(h.parent, 'Europa', 'europe');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox');
    expect(regionalLoader).toHaveBeenCalledTimes(1);
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 47, total: 47 }));
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1, 'upload', 15_000);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert', 'flag-atlas']);
    const atlasReq = h.runCalls[1] as { flags: { key: string }[] };
    expect(atlasReq.flags).toHaveLength(47);
    const uploaded = h.uploads[0]!;
    expect(uploaded.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json', 'flags.png', 'provenance.json']);
    const pres = JSON.parse(new TextDecoder().decode(uploaded.files.find((f) => f.name === 'presentation.json')!.bytes)) as {
      flags: { count: number };
      factions: { name: string; flag?: number }[];
    };
    expect(pres.flags.count).toBe(47);
    for (const name of ['Islas Feroe', 'Isla de Man']) {
      expect(pres.factions.find((f) => f.name === name)?.flag, name).toBeDefined();
    }
  });

  it('T4.9 shows a notice when the regional load fails, keeps the other flags and Retry loads it', async () => {
    let calls = 0;
    const regionalLoader = vi.fn((_countries: readonly string[]) => {
      calls++;
      return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(regionalCatalogue);
    });
    const h = mount({ regionalCatalogueLoader: regionalLoader });
    await openRegionReview(h.parent, 'Europa', 'europe');
    await waitFor(() => byClass(h.parent, 'lib-flags-note').length === 1, 'regional notice');
    const note = byClass(h.parent, 'lib-flags-note')[0]!;
    expect(allText(note)).toContain(STRINGS.libFlagsLoadFail);
    expect(note.getAttribute('role')).toBe('alert');
    // The failed regional load must not hide the 45 world flags Europe already has.
    expect(flagsCheckbox(h.parent)).toBeDefined();
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 45, total: 47 }));
    click(note, (el) => el.tagName === 'BUTTON' && el.textContent === STRINGS.createRetry);
    await waitFor(() => byClass(h.parent, 'lib-flags-note').length === 0, 'notice gone after retry');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags after retry');
    expect(regionalLoader).toHaveBeenCalledTimes(2);
    expect(regionalLoader.mock.calls[0]![0]).toContain('ESP');
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 47, total: 47 }));
  });

  it('T4.9 one failed regional country keeps the other countries and Retry asks only for the failed one', async () => {
    let first = true;
    const regionalLoader = vi.fn(async (countries: readonly string[]): Promise<RegionalCatalogueOutcome> => {
      if (first) {
        first = false;
        return { flags: regionalCatalogue.filter((flag) => flag.country !== 'FRO'), failed: ['FRO'] };
      }
      return {
        flags: regionalCatalogue.filter((flag) => flag.country !== undefined && countries.includes(flag.country)),
        failed: [],
      };
    });
    const h = mount({ regionalCatalogueLoader: regionalLoader });
    await openRegionReview(h.parent, 'Europa', 'europe');
    await waitFor(() => byClass(h.parent, 'lib-flags-note').length === 1, 'partial regional notice');
    expect(byClass(h.parent, 'lib-flags-note')).toHaveLength(1);
    expect(flagsCheckbox(h.parent)).toBeDefined();
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 46, total: 47 }));
    expect(regionalLoader.mock.calls[0]![0]).toContain('FRO');
    click(byClass(h.parent, 'lib-flags-note')[0]!, (el) => el.tagName === 'BUTTON' && el.textContent === STRINGS.createRetry);
    await waitFor(() => byClass(h.parent, 'lib-flags-note').length === 0, 'notice gone after retry');
    await waitFor(
      () => allText(flagsCheckbox(h.parent) ?? new FakeEl('div')).includes(fillTemplate(STRINGS.libFlagsOption, { count: 47, total: 47 })),
      'all flags after partial retry',
    );
    expect(regionalLoader).toHaveBeenCalledTimes(2);
    expect(regionalLoader.mock.calls[1]![0]).toStrictEqual(['FRO']);
  });

  it('T4.9 asks the regional loader only for the countries of the reviewed map', async () => {
    const regionalLoader = vi.fn((_countries: readonly string[]) => Promise.resolve(regionalCatalogue));
    const h = mount({ regionalCatalogueLoader: regionalLoader });
    await openCountryReview(h.parent, 'ES');
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox');
    expect(regionalLoader).toHaveBeenCalledTimes(1);
    expect(regionalLoader.mock.calls[0]![0]).toStrictEqual(['ESP']);
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 19, total: 19 }));
  });

  it('T4.9 a late regional answer from an earlier map does not mix into the new map', async () => {
    const pending = new Map<string, (items: readonly RegionalCatalogueFlag[]) => void>();
    const regionalLoader = vi.fn(
      (countries: readonly string[]) =>
        new Promise<readonly RegionalCatalogueFlag[]>((resolve) => {
          for (const country of countries) pending.set(country, resolve);
        }),
    );
    const h = mount({ regionalCatalogueLoader: regionalLoader });
    await openCountryReview(h.parent, 'ES');
    await waitFor(() => pending.has('ESP'), 'Spain regional request');
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    click(h.parent, (el) => el.id === 'lib-back-choose' || el.textContent === STRINGS.libBackChooseBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-countries') !== undefined, 'picker');
    click(h.parent, (el) => el.dataset.countryId === 'FR');
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined, 'France review');
    await waitFor(() => pending.has('FRA'), 'France regional request');
    expect(regionalLoader.mock.calls[1]![0]).toStrictEqual(['FRA']);
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    pending.get('ESP')!(regionalCatalogue.filter((flag) => flag.country === 'ESP'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    pending.get('FRA')!(regionalCatalogue.filter((flag) => flag.country === 'FRA'));
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'France flags');
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 14, total: 18 }));
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => h.uploads.length === 1, 'upload with France flags', 15_000);
    const atlasReq = h.runCalls[1] as { flags: { key: string }[] };
    expect(atlasReq.flags).toHaveLength(14);
    expect(atlasReq.flags.every((flag) => flag.key.startsWith('region:fra:'))).toBe(true);
  });

  it('T4.9 does not ask for the regional catalogue on a map with no regional flags', async () => {
    const worldLoader = vi.fn(() => Promise.resolve(catalogue));
    const regionalLoader = vi.fn(() => Promise.resolve(regionalCatalogue));
    const h = mount({ catalogueLoader: worldLoader, regionalCatalogueLoader: regionalLoader });
    await openCountryReview(h.parent, 'ML');
    await waitFor(() => worldLoader.mock.calls.length === 1, 'world load');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(worldLoader).toHaveBeenCalledTimes(1);
    expect(regionalLoader).not.toHaveBeenCalled();
    expect(flagsCheckbox(h.parent)).toBeUndefined();
  });

  it('T4.9 packages more than 50 real regional flags and the result passes the shared server validation', async () => {
    const session = createImportSession((): JobPort => {
      let deliver: ((message: any) => void) | undefined;
      let dead = false;
      return {
        post: (request) => {
          if (request.job === 'flag-atlas') {
            void runFlagAtlasJob(request, (message) => {
              if (!dead) deliver!(message);
            });
            return;
          }
          void runJob(request, (message) => {
            if (!dead) deliver!(message);
          });
        },
        listen: (onMessage) => {
          deliver = onMessage;
        },
        end: () => {
          dead = true;
        },
      };
    });
    const parent = new FakeEl('div');
    const uploads: UploadCapture[] = [];
    const net = {
      uploadOwnMap: (name: string, files: readonly { name: string; bytes: Uint8Array }[]) => {
        uploads.push({ name, files });
        return Promise.resolve({ ok: true as const, value: fakeOwnMap(name) });
      },
    } as unknown as PlayNet;
    mountImportLibrary(parent as unknown as HTMLElement, {
      session,
      net,
      loadBytes,
      catalogueLoader: () => Promise.resolve(catalogue),
      regionalCatalogueLoader: () => Promise.resolve(regionalCatalogue),
      onOpenAdvanced: vi.fn(),
    });
    await openRegionReview(parent, 'América', 'america-north', 'provinces');
    await waitFor(() => flagsCheckbox(parent) !== undefined, 'flags checkbox');
    expect(allText(flagsCheckbox(parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 96, total: 102 }));
    click(parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await waitFor(() => uploads.length === 1, 'real regional upload', 60_000);
    const uploaded = uploads[0]!;
    expect(uploaded.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json', 'flags.png', 'provenance.json']);
    const frame = encodeUpload(uploaded.name, uploaded.files);
    const limits: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
    const verdict = await validatePackage(frame, limits);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(verdict.factions).toBe(102);
    expect(verdict.flags?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const provenance = JSON.parse(verdict.flags!.provenanceJson) as { flags: { origin: string }[] };
    expect(provenance.flags.length).toBeGreaterThan(50);
    expect(provenance.flags).toHaveLength(96);
    expect(provenance.flags.every((f) => f.origin === 'catalogue')).toBe(true);
  }, 120_000);

  it('T4.9 gives regional flags when a world-only load is in flight and Create is clicked on Spain', async () => {
    let resolveWorld!: (items: readonly CatalogueFlag[]) => void;
    const worldPromise = new Promise<readonly CatalogueFlag[]>((resolve) => {
      resolveWorld = resolve;
    });
    const worldLoader = vi.fn(() => worldPromise);
    const regionalLoader = vi.fn(() => Promise.resolve(regionalCatalogue));
    const h = mount({ catalogueLoader: worldLoader, regionalCatalogueLoader: regionalLoader });
    await openCountryReview(h.parent, 'ML');
    await waitFor(() => worldLoader.mock.calls.length === 1, 'world load started');
    // Back to choose and open Spain before the world catalogue answers.
    click(h.parent, (el) => el.id === 'lib-back-choose' || el.textContent === STRINGS.libBackChooseBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-countries') !== undefined, 'picker');
    click(h.parent, (el) => el.dataset.countryId === 'ES');
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined, 'Spain review');
    expect(flagsCheckbox(h.parent)).toBeUndefined();
    // Create immediately, while the request for regional flags is waiting on the first (world-only) load.
    click(h.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    expect(worldLoader).toHaveBeenCalledTimes(1);
    expect(regionalLoader).not.toHaveBeenCalled();
    resolveWorld(catalogue);
    await waitFor(() => h.uploads.length === 1, 'upload with regional flags', 15_000);
    expect(worldLoader).toHaveBeenCalledTimes(1);
    expect(regionalLoader).toHaveBeenCalledTimes(1);
    expect(h.runCalls.map((r) => r.job)).toStrictEqual(['convert', 'flag-atlas']);
    const atlasReq = h.runCalls[1] as { flags: { key: string }[] };
    expect(atlasReq.flags).toHaveLength(19);
    expect(atlasReq.flags.every((f) => f.key.startsWith('region:esp:'))).toBe(true);
    const pres = JSON.parse(new TextDecoder().decode(h.uploads[0]!.files.find((f) => f.name === 'presentation.json')!.bytes)) as {
      flags: { count: number };
      factions: { name: string; flag?: number }[];
    };
    expect(pres.flags.count).toBe(19);
    expect(pres.factions.filter((f) => f.flag !== undefined)).toHaveLength(19);
  });

  it('T4.9 a late failure of the first world-only load does not mark the second load as failed', async () => {
    let rejectFirst!: (err: Error) => void;
    const firstWorld = new Promise<readonly CatalogueFlag[]>((_, reject) => {
      rejectFirst = reject;
    });
    let worldCalls = 0;
    const worldLoader = vi.fn(() => {
      worldCalls++;
      return worldCalls === 1 ? firstWorld : Promise.resolve(catalogue);
    });
    const regionalLoader = vi.fn(() => Promise.resolve(regionalCatalogue));
    const h = mount({ catalogueLoader: worldLoader, regionalCatalogueLoader: regionalLoader });
    await openCountryReview(h.parent, 'NI');
    await waitFor(() => worldLoader.mock.calls.length === 1, 'first world load');
    click(h.parent, (el) => el.id === 'lib-back-choose' || el.textContent === STRINGS.libBackChooseBtn);
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-tab-countries') !== undefined, 'picker');
    click(h.parent, (el) => el.dataset.countryId === 'ES');
    await waitFor(() => findOne(h.parent, (el) => el.id === 'lib-map-name') !== undefined, 'Spain review');
    await new Promise((resolve) => setTimeout(resolve, 20));
    rejectFirst(new Error('offline'));
    await waitFor(() => flagsCheckbox(h.parent) !== undefined, 'flags checkbox after recovery', 15_000);
    expect(worldLoader).toHaveBeenCalledTimes(2);
    expect(regionalLoader).toHaveBeenCalledTimes(1);
    expect(byClass(h.parent, 'lib-flags-note')).toStrictEqual([]);
    expect(allText(flagsCheckbox(h.parent)!)).toContain(fillTemplate(STRINGS.libFlagsOption, { count: 19, total: 19 }));
  });
});
export {};
