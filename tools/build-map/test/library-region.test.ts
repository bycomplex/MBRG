import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isValidName } from '@mbrg/shared';
import { resolveRegionNames } from '../src/library/region';
import { omittedZoneKeys } from '../src/library/region';
import type { RawZone } from '../src/library/zones';

interface RegionGroups {
  v: number;
  continents: {
    id: string;
    name: string;
    countryZoneFilters?: Record<string, { regions: string[] }>;
    extraCountries?: Record<string, string>;
    subregions: { id: string; name: string; countries: Record<string, string> }[];
  }[];
}

const groups = JSON.parse(readFileSync(new URL('../data/library/region-groups.json', import.meta.url), 'utf8')) as RegionGroups;
const countryNames = JSON.parse(readFileSync(new URL('../data/library/countries.json', import.meta.url), 'utf8')) as Record<string, string>;

function square(key: string, name: string, west: number, south: number, size = 1): RawZone {
  return {
    key,
    name,
    polygons: [
      {
        outer: [
          [west, south],
          [west + size, south],
          [west + size, south + size],
          [west, south + size],
          [west, south],
        ],
        holes: [],
      },
    ],
  };
}

describe('spec 052 map library regions: reviewed region table', () => {
  it('assigns every playable country to exactly one subregion with its Spanish name, and every continent has whole + subregions', () => {
    const assigned = new Map<string, string>();
    const regionIds = new Set<string>();
    expect(groups.v).toBe(1);
    expect(groups.continents).toHaveLength(5);
    for (const continent of groups.continents) {
      expect(isValidName(continent.name), continent.id).toBe(true);
      expect(regionIds.has(continent.id), continent.id).toBe(false);
      regionIds.add(continent.id);
      expect(continent.subregions.length).toBeGreaterThanOrEqual(3);
      for (const sub of continent.subregions) {
        expect(isValidName(sub.name), sub.id).toBe(true);
        expect(regionIds.has(sub.id), sub.id).toBe(false);
        regionIds.add(sub.id);
        expect(Object.keys(sub.countries).length).toBeGreaterThan(0);
        for (const [iso, name] of Object.entries(sub.countries)) {
          expect(assigned.has(iso), `${iso} in two subregions`).toBe(false);
          assigned.set(iso, sub.id);
          if (Object.hasOwn(countryNames, iso)) expect(name, iso).toBe(countryNames[iso]);
          expect(isValidName(name), iso).toBe(true);
        }
      }
      for (const [iso, name] of Object.entries(continent.extraCountries ?? {})) {
        expect(assigned.has(iso), `${iso} extra country must be assigned to a subregion too`).toBe(true);
        expect(isValidName(name), iso).toBe(true);
      }
    }
    for (const iso of Object.keys(countryNames)) expect(assigned.has(iso), `${iso} missing`).toBe(true);
    // Countries with fewer than four provinces (not in the single-country library) come in too when readable.
    expect(assigned.size).toBe(237);
    for (const iso of ['LU', 'KI', 'KM', 'NC', 'PR', 'PS', 'FO', 'IM', 'GG', 'JE']) expect(assigned.has(iso), iso).toBe(true);
    const subregionOf = (iso: string): string => assigned.get(iso)!;
    // Framework decisions: Russia is only in Europe East (its European federal subjects) and in whole Asia (all of it).
    expect(subregionOf('RU')).toBe('europe-east');
    expect(groups.continents.find((c) => c.id === 'asia')!.extraCountries).toStrictEqual({ RU: 'Rusia' });
    expect(groups.continents.find((c) => c.id === 'europe')!.countryZoneFilters).toStrictEqual({
      RU: { regions: ['Northwestern', 'Central', 'Volga'] },
    });
    expect(groups.continents.flatMap((c) => c.subregions.map((s) => s.id))).not.toContain('asia-north');
    for (const continent of groups.continents) {
      for (const sub of continent.subregions) if (sub.id !== 'europe-east') expect(Object.keys(sub.countries)).not.toContain('RU');
    }
    expect(subregionOf('MN')).toBe('asia-east');
    expect(subregionOf('TR')).toBe('asia-west');
    expect(subregionOf('CY')).toBe('asia-west');
    expect(subregionOf('ES')).toBe('europe-south');
    expect(subregionOf('FR')).toBe('europe-west');
    expect(subregionOf('LU')).toBe('europe-west');
    expect(subregionOf('KI')).toBe('oceania-pacific');
    expect(subregionOf('US')).toBe('america-north');
    expect(subregionOf('TF')).toBe('africa-east');
    expect(groups.continents.flatMap((c) => c.subregions.map((s) => s.id))).toHaveLength(21);
  });

  it('adds the country name to repeated province names across countries and keeps names unique', () => {
    const zones: RawZone[] = [square('ES:A', 'Central', 0, 0), square('CO:B', 'Central', 2, 0), square('ES:C', 'Único', 4, 0)];
    const countryOf = new Map([
      ['ES:A', 'ES'],
      ['CO:B', 'CO'],
      ['ES:C', 'ES'],
    ]);
    const names = new Map([
      ['ES', 'España'],
      ['CO', 'Colombia'],
    ]);
    const resolved = resolveRegionNames(zones, (key) => countryOf.get(key), (iso) => names.get(iso));
    expect(resolved.map((z) => z.name)).toStrictEqual(['Central (España)', 'Central (Colombia)', 'Único']);
    expect(new Set(resolved.map((z) => z.name)).size).toBe(3);
    for (const name of resolved.map((z) => z.name)) expect(isValidName(name)).toBe(true);
  });

  it('leaves out far parts of a country only when the country has a main body in the region main cluster', () => {
    // Country A is a compact main body with one far territory; country B is a small island country kept whole.
    const zones = [
      square('A:1', 'A1', 0, 0, 2),
      square('A:2', 'A2', 2, 0, 2),
      square('A:3', 'A3', 0, 2, 2),
      square('A:4', 'A4', 2, 2, 2),
      square('A:5', 'A5', 30, 0, 3),
      square('B:1', 'B1', 50, 0, 1),
      square('B:2', 'B2', 52, 0, 1),
      square('B:3', 'B3', 54, 0, 1),
      square('B:4', 'B4', 56, 0, 1),
    ];
    const countryOf = new Map(zones.map((z) => [z.key, z.key.slice(0, 1)]));
    const omit = omittedZoneKeys(zones, countryOf);
    expect([...omit]).toStrictEqual(['A:5']);
    // Countries that the region keeps whole (Russia in Asia) never lose their far parts.
    expect([...omittedZoneKeys(zones, countryOf, new Set(['A']))]).toStrictEqual([]);
  });
});
