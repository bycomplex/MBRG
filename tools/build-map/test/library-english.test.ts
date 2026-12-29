import { readdirSync, readFileSync } from 'node:fs';
import { isValidName } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { resolveZoneNamesEn } from '../src/library/country';
import { applyZoneEnglishOverrides, historicalEnglishOf, parseEnglishTable } from '../src/library/english';
import type { RawZone } from '../src/library/zones';

// English names of the map library: the reviewed table, the rules of the generator and the committed data.

const json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const library = '../../../apps/web/public/library/';
const table = () => json<Record<string, unknown>>('../data/library/english.json');

describe('the English table', () => {
  it('is valid, and a text that could not be shown stops the tool', () => {
    expect(() => parseEnglishTable(table())).not.toThrow();
    expect(() => parseEnglishTable({ ...table(), v: 2 })).toThrow('english.v');
    expect(() => parseEnglishTable({ ...table(), countries: { DE: ' ' } })).toThrow('english.countries.DE');
  });

  it('applies zone-key overrides for bare and ISO-prefixed keys', () => {
    const zones = [
      { key: 'CZE-10369', nameEn: 'Plzeň-' },
      { key: 'CZ:CZE-1593', nameEn: 'South Bohemian' },
      { key: 'CZE-1595', nameEn: 'Prague' },
    ];
    expect(applyZoneEnglishOverrides(zones, { 'CZE-10369': 'Plzeň', 'CZE-1593': 'South Bohemia' })).toStrictEqual([
      { key: 'CZE-10369', nameEn: 'Plzeň' },
      { key: 'CZ:CZE-1593', nameEn: 'South Bohemia' },
      { key: 'CZE-1595', nameEn: 'Prague' },
    ]);
  });

  it('gives historical names by source key, with one-map overrides, and needs every short label', () => {
    const english = {
      zones: { europe: 'Europe' },
      names: { Renamed: 'Better name' },
      shortNames: { Long: 'Short' },
      maps: { '1900 europe': { names: { Plain: 'Only here' } } },
    };
    const map = { year: 1900, zone: 'europe', names: { Plain: 'Llano', Renamed: 'Otro' }, shortNames: { Long: 'Corto' } };
    expect(historicalEnglishOf(english, map)).toStrictEqual({
      zoneName: 'Europe',
      names: { Plain: 'Only here', Renamed: 'Better name' },
      shortNames: { Long: 'Short' },
    });
    expect(historicalEnglishOf(english, { ...map, year: 1500 }).names.Plain).toBe('Plain');
    expect(() => historicalEnglishOf(english, { ...map, shortNames: { Missing: 'X' } })).toThrow('missing English name: short label of Missing');
  });
});

describe('English zone names', () => {
  it('are told apart by the same rule as the Spanish ones', () => {
    const zone = (key: string, nameEn: string | undefined, sourceName: string): RawZone =>
      ({ key, name: 'Minsk', ...(nameEn === undefined ? {} : { nameEn }), sourceName, typeEn: 'Region', polygons: [] });
    const names = resolveZoneNamesEn([zone('A', 'Minsk', 'Minsk'), zone('B', 'Minsk', 'City of Minsk')]);
    expect(new Set(names).size).toBe(2);
    expect(resolveZoneNamesEn([zone('C', undefined, 'x')])).toStrictEqual(['Minsk']);
  });
});

interface Zone {
  n: string;
  ne?: string;
}

describe('the committed library', () => {
  const countries = readdirSync(new URL(`${library}countries/`, import.meta.url));

  it('has valid English names, stored only where they differ and unique per country', () => {
    for (const file of countries) {
      const data = json<{ name: string; nameEn?: string; zones: Zone[] }>(`${library}countries/${file}`);
      expect(data.nameEn, file).not.toBe(data.name);
      expect(data.zones.filter((z) => z.ne === z.n), file).toStrictEqual([]);
      const shown = data.zones.map((z) => z.ne ?? z.n);
      expect(shown.every(isValidName), file).toBe(true);
      expect(new Set(shown).size, file).toBe(shown.length);
    }
  });

  it('names countries, regions and historical maps in English', () => {
    const index = json<{ countries: { id: string; name: string; nameEn?: string }[]; regions: { nameEn?: string; continentEn?: string }[] }>(`${library}index.json`);
    const byId = new Map(index.countries.map((c) => [c.id, c.nameEn ?? c.name]));
    expect([byId.get('DE'), byId.get('ES'), byId.get('AD')]).toStrictEqual(['Germany', 'Spain', 'Andorra']);
    expect(index.regions.filter((r) => r.nameEn !== undefined).length).toBeGreaterThan(15);
    const historical = json<{ maps: { id: string; nameEn?: string; zoneEn?: string }[] }>(`${library}historical/index.json`);
    expect(historical.maps.find((m) => m.id === '1200-europe')).toMatchObject({ nameEn: 'Europe 1200', zoneEn: 'Europe' });
  });
});
