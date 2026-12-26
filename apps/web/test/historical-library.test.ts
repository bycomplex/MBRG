import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HISTORICAL_BASE,
  HISTORICAL_INDEX_URL,
  historicalLibraryRequest,
  libraryHistoricalThumbUrl,
  libraryHistoricalUrl,
  parseHistoricalIndex,
  parseHistoricalMap,
  readHistoricalIndex,
  readHistoricalMap,
  searchHistoricalMaps,
  type HistoricalIndex,
} from '../src/core/historical-library';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../../../tools/build-map/test/fixtures/historical/1000-test.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const INDEX: HistoricalIndex = {
  maps: [
    { id: '700-mediterranean', name: 'Mediterráneo 700', year: 700, zone: 'Mediterráneo', zones: 15, bytes: 1000 },
    { id: '1200-europe', name: 'Europa 1200', year: 1200, zone: 'Europa', zones: 78, bytes: 2000 },
    { id: '1500-east-asia', name: 'Asia Oriental 1500', year: 1500, zone: 'Asia Oriental', zones: 16, bytes: 3000 },
  ],
};

function sample(): Record<string, any> {
  return JSON.parse(JSON.stringify(SAMPLE)) as Record<string, any>;
}

describe('spec 052 historical library pure reader', () => {
  it('exposes the static paths and URLs', () => {
    expect(HISTORICAL_BASE).toBe('/library/historical');
    expect(HISTORICAL_INDEX_URL).toBe('/library/historical/index.json');
    expect(libraryHistoricalUrl('1200-europe')).toBe('/library/historical/1200-europe.json');
    expect(libraryHistoricalThumbUrl('1200-europe')).toBe('/library/historical/thumbs/1200-europe.png');
  });

  it('reads and validates the index and searches by name, zone and year without accents or case', () => {
    const parsed = parseHistoricalIndex({ v: 1, maps: INDEX.maps });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.maps).toHaveLength(3);
    expect(readHistoricalIndex(new TextEncoder().encode(JSON.stringify({ v: 1, maps: INDEX.maps })).slice() as Uint8Array).ok).toBe(true);
    expect(readHistoricalIndex(new TextEncoder().encode('not json')).ok).toBe(false);
    expect(searchHistoricalMaps(parsed.value.maps, '').map((entry) => entry.id)).toStrictEqual(INDEX.maps.map((entry) => entry.id));
    expect(searchHistoricalMaps(parsed.value.maps, 'mediterraneo').map((entry) => entry.id)).toStrictEqual(['700-mediterranean']);
    expect(searchHistoricalMaps(parsed.value.maps, 'ORIENTAL').map((entry) => entry.id)).toStrictEqual(['1500-east-asia']);
    expect(searchHistoricalMaps(parsed.value.maps, '1200').map((entry) => entry.id)).toStrictEqual(['1200-europe']);
    expect(searchHistoricalMaps(parsed.value.maps, 'zzzz')).toStrictEqual([]);
  });

  it('rejects malformed index entries', () => {
    const base = INDEX.maps[0]!;
    for (const bad of [
      { ...base, id: 'Europe-1200' },
      { ...base, id: '1201-europe' },
      { ...base, name: '' },
      { ...base, zone: '' },
      { ...base, year: 1200.5 },
      { ...base, zones: 1 },
      { ...base, bytes: -1 },
      { ...base, extra: true },
    ]) {
      expect(parseHistoricalIndex({ v: 1, maps: [bad] }).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(parseHistoricalIndex({ v: 2, maps: [base] }).ok).toBe(false);
    expect(parseHistoricalIndex({ v: 1, maps: [base, base] }).ok).toBe(false);
    expect(parseHistoricalIndex({ v: 1 }).ok).toBe(false);
  });

  it('decodes one historical map to the common LibraryMap with closed rings, colours and crop', () => {
    const parsed = parseHistoricalMap(SAMPLE);
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true);
    if (!parsed.ok) return;
    const map = parsed.value;
    expect(map.id).toBe('1000-test');
    expect(map.name).toBe('Prueba 1000');
    expect(map.regions).toStrictEqual([]);
    expect(map.exclude).toStrictEqual(['Tiny']);
    const playable = map.zones.filter((zone) => !map.exclude.includes(zone.key));
    expect(playable.map((zone) => zone.name)).toStrictEqual(['Alfa', 'Beta', 'Gamma']);
    expect(playable.map((zone) => zone.shortName)).toStrictEqual([undefined, undefined, 'Gama']);
    const excluded = map.zones.find((zone) => zone.key === 'Tiny');
    expect(excluded?.shortName).toBe('Dim');
    expect(playable.every((zone) => zone.color !== undefined)).toBe(true);
    for (const zone of playable) {
      expect(zone.polygons.length).toBeGreaterThan(0);
      for (const polygon of zone.polygons) {
        const outer = polygon.outer;
        expect(outer[0]).toStrictEqual(outer[outer.length - 1]);
        expect(outer.every(([lon, lat]) => lon >= 0 && lon <= 6 && lat >= 0 && lat <= 4)).toBe(true);
      }
    }
    expect(map.params.crop).toBeDefined();
    expect(map.params.absorbContextSlivers).toBe(true);
    expect(map.insets).toStrictEqual([]);
    expect(readHistoricalMap(new TextEncoder().encode(JSON.stringify(SAMPLE))).ok).toBe(true);
  });

  it('builds the library convert request with one faction per zone and stored colours', async () => {
    const parsed = parseHistoricalMap(SAMPLE);
    if (!parsed.ok) throw new Error(parsed.error);
    const request = historicalLibraryRequest(parsed.value, { name: 'Prueba 1000' });
    expect(request.job).toBe('convert');
    expect(request.name).toBe('Prueba 1000');
    expect(request.context).toBeUndefined();
    const curation = JSON.parse(request.curation) as {
      factions: { key: string; name: string; color: string }[];
      factionBy: { property: string };
      params: { side: number; crop?: unknown };
      seas?: unknown[];
    };
    expect(curation.factionBy.property).toBe('key');
    expect(curation.factions.map((faction) => faction.name)).toStrictEqual(['Alfa', 'Beta', 'Gamma']);
    expect(curation.factions.every((faction) => /^#[0-9a-f]{6}$/.test(faction.color))).toBe(true);
    expect(curation.params.side).toBe(256);
    expect(curation.params.crop).toBeDefined();
    const geo = JSON.parse(await request.file.text()) as { features: unknown[] };
    expect(geo.features).toHaveLength(4);
    const context = new Blob([new Uint8Array([1, 2, 3])]);
    const mapWithSea = { ...parsed.value, seas: [{ name: 'Mar 1', lon: -5, lat: 1 }] };
    const withContext = historicalLibraryRequest(mapWithSea, { name: 'Prueba 1000', context });
    expect(withContext.context).toBe(context);
    expect(withContext.contextRotation).toBeUndefined();
  });

  it('rejects malformed historical map files', () => {
    for (const mutate of [
      (raw: Record<string, any>) => (raw.id = 'ES'),
      (raw: Record<string, any>) => (raw.name = ''),
      (raw: Record<string, any>) => (raw.v = 2),
      (raw: Record<string, any>) => (raw.params.side = 32),
      (raw: Record<string, any>) => (raw.params.crop.width = 9999),
      (raw: Record<string, any>) => (raw.params.absorbContextSlivers = 'yes'),
      (raw: Record<string, any>) => (raw.exclude = ['Nope']),
      (raw: Record<string, any>) => (raw.geometry[0]![1] = []),
      (raw: Record<string, any>) => (raw.zones[0]!.col = 'red'),
      (raw: Record<string, any>) => (raw.zones[0]!.sn = ''),
      (raw: Record<string, any>) => (raw.zones[2]!.sn = 42),
      (raw: Record<string, any>) => (raw.zones[0]!.unknown = 'Short'),
      (raw: Record<string, any>) => (raw.unknown = 1),
    ]) {
      const raw = sample();
      mutate(raw);
      expect(parseHistoricalMap(raw).ok, JSON.stringify(mutate)).toBe(false);
    }
    expect(parseHistoricalMap(null).ok).toBe(false);
    expect(parseHistoricalMap([]).ok).toBe(false);
  });
});
