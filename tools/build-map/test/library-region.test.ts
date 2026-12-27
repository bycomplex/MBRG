import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isValidName } from '@mbrg/shared';
import { resolveRegionNames } from '../src/library/region';
import { omittedZoneKeys } from '../src/library/region';
import { applyZoneOverrides, type RawZone } from '../src/library/zones';

interface RegionGroups {
  v: number;
  excludeCountries?: Record<string, string>;
  dependencies?: Record<string, string>;
  excludeZones?: string[];
  zoneOverrides?: Record<string, { zones: string[]; adm0: string; note?: string }>;
  continents: {
    id: string;
    name: string;
    countryZoneFilters?: Record<string, { regions: string[] }>;
    extraCountries?: Record<string, string>;
    aliases?: string[];
    subregions: { id: string; name: string; aliases?: string[]; countries: Record<string, string> }[];
  }[];
}

const groups = JSON.parse(readFileSync(new URL('../data/library/region-groups.json', import.meta.url), 'utf8')) as RegionGroups;
const countryNames = JSON.parse(readFileSync(new URL('../data/library/countries.json', import.meta.url), 'utf8')) as Record<string, string>;
const provinceGroups = JSON.parse(readFileSync(new URL('../data/library/province-groups.json', import.meta.url), 'utf8')) as {
  v: number;
  nameTranslations: Record<string, Record<string, string>>;
  missingRegions: Record<string, Record<string, string>>;
};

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
      expect(continent.subregions.length).toBeGreaterThanOrEqual(2);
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
        expect(assigned.has(iso) || continent.extraCountries?.[iso] === name, `${iso} extra country`).toBe(true);
        expect(isValidName(name), iso).toBe(true);
      }
    }
    const extraCodes = new Set(groups.continents.flatMap((c) => Object.keys(c.extraCountries ?? {})));
    for (const iso of Object.keys(countryNames)) {
      expect(assigned.has(iso) || extraCodes.has(iso), `${iso} missing`).toBe(true);
    }
    // Countries with fewer than four provinces (not in the single-country library) come in too when readable.
    expect(assigned.size).toBe(220);
    expect(extraCodes.has('KI')).toBe(true);
    expect(extraCodes.size).toBe(18);
    for (const iso of ['LU', 'KM', 'NC', 'PR', 'PS', 'FO', 'IM', 'GG', 'JE']) expect(assigned.has(iso), iso).toBe(true);
    const subregionOf = (iso: string): string => assigned.get(iso)!;
    // Framework decisions: Russia is only in Europe East (its European federal subjects) and in whole Asia (all of it).
    expect(subregionOf('RU')).toBe('europe-east');
    expect(groups.continents.find((c) => c.id === 'asia')!.extraCountries).toStrictEqual({ RU: 'Rusia' });
    expect(groups.continents.find((c) => c.id === 'europe')!.countryZoneFilters).toStrictEqual({
      RU: { regions: ['Northwestern', 'Central', 'Volga'] },
    });
    expect(groups.continents.flatMap((c) => c.subregions.map((s) => s.id))).not.toContain('asia-north');
    expect(groups.continents.flatMap((c) => c.subregions.map((s) => s.id))).not.toContain('oceania-pacific');
    for (const continent of groups.continents) {
      for (const sub of continent.subregions) if (sub.id !== 'europe-east') expect(Object.keys(sub.countries)).not.toContain('RU');
    }
    expect(subregionOf('MN')).toBe('asia-east');
    expect(subregionOf('TR')).toBe('asia-west');
    expect(subregionOf('CY')).toBe('asia-west');
    expect(subregionOf('ES')).toBe('europe-south');
    expect(subregionOf('FR')).toBe('europe-west');
    expect(subregionOf('LU')).toBe('europe-west');
    expect(subregionOf('KI')).toBeUndefined();
    expect(groups.continents.find((c) => c.id === 'oceania')!.extraCountries).toMatchObject({ KI: 'Kiribati', PF: 'Polinesia Francesa', WS: 'Samoa' });
    expect(groups.continents.find((c) => c.id === 'oceania')!.extraCountries).not.toHaveProperty('AU');
    expect(subregionOf('FJ')).toBe('oceania-melanesia');
    expect(subregionOf('US')).toBe('america-north');
    expect(subregionOf('TF')).toBe('africa-east');
    expect(groups.continents.flatMap((c) => c.subregions.map((s) => s.id))).toHaveLength(20);
    // Names and aliases as our players say them.
    const sub = (id: string) => groups.continents.flatMap((c) => c.subregions).find((s) => s.id === id)!;
    expect(sub('europe-west').name).toBe('Europa Occidental');
    expect(sub('europe-east').name).toBe('Europa del Este');
    expect(sub('europe-north').name).toBe('Europa del Norte');
    expect(sub('europe-south').name).toBe('Europa del Sur');
    expect(sub('africa-north').name).toBe('África del Norte');
    expect(sub('africa-west').name).toBe('África Occidental');
    expect(sub('africa-east').name).toBe('África del Este');
    expect(sub('asia-east').name).toBe('Asia del Este');
    expect(sub('asia-south-east').name).toBe('Sudeste Asiático');
    expect(sub('america-north').name).toBe('Norteamérica');
    expect(sub('america-central').name).toBe('Centroamérica');
    expect(sub('america-south').name).toBe('Sudamérica');
    expect(sub('america-south').aliases).toEqual(expect.arrayContaining(['América del Sur', 'Suramérica']));
    expect(sub('america-north').aliases).toEqual(expect.arrayContaining(['América del Norte']));
    expect(sub('america-central').aliases).toEqual(expect.arrayContaining(['América Central']));
    expect(sub('europe-east').aliases).toEqual(expect.arrayContaining(['Europa oriental']));
    expect(sub('asia-south-east').aliases).toEqual(expect.arrayContaining(['Asia sudoriental']));
    expect(sub('asia-west').aliases).toEqual(expect.arrayContaining(['Oriente Medio', 'Oriente Próximo']));
    expect(sub('america-caribbean').aliases).toEqual(expect.arrayContaining(['Antillas']));
    expect(sub('africa-north').aliases).toEqual(expect.arrayContaining(['Magreb']));
    expect(sub('europe-south').aliases).toEqual(expect.arrayContaining(['Balcanes']));
    expect(sub('europe-north').aliases).toEqual(expect.arrayContaining(['Escandinavia']));
    // Reviewed exclusions: uninhabited territories stay out silently; European dependencies belong to their sovereign.
    expect(groups.excludeCountries).toMatchObject({
      TF: 'Territorios Australes Franceses',
      IO: 'Territorio Brit\u00e1nico del Oc\u00e9ano \u00cdndico',
      UM: 'Islas menores alejadas de EE. UU.',
    });
    expect(groups.excludeCountries).not.toHaveProperty('SH');
    expect(groups.dependencies).toStrictEqual({ AX: 'FI', GG: 'GB', JE: 'GB', GI: 'GB' });
    expect(groups.excludeZones).toContain('NO:BVT+00?');
    // Crimea stays with Russia by user decision (2026-12-23); it is not part of a country filter.
    expect(groups.zoneOverrides?.crimea?.zones).toEqual(['RUS-283', 'RUS-5482']);
    expect(groups.zoneOverrides?.crimea?.adm0).toMatch(/^[A-Z]{2}$/);
    expect(JSON.stringify(groups.continents.find((c) => c.id === 'europe')!.countryZoneFilters)).not.toContain('Crimea');
  });

  it('keeps reviewed player-facing province group names and explicit MK gap regions', () => {
    expect(provinceGroups.v).toBe(1);
    for (const iso of ['SI', 'GB', 'LV', 'MT', 'MK', 'AZ', 'IE', 'HU', 'PH', 'HK', 'TW', 'CV', 'KN', 'MV']) {
      const translations = provinceGroups.nameTranslations[iso];
      expect(translations, iso).toBeDefined();
      for (const [raw, name] of Object.entries(translations ?? {})) {
        expect(raw.length, iso).toBeGreaterThan(0);
        expect(isValidName(name), `${iso}:${raw}`).toBe(true);
        expect(/^[A-Z]{2,3}[-_:]/.test(name), `${iso}:${raw} code-like name`).toBe(false);
      }
    }
    expect(provinceGroups.missingRegions.MK).toBeDefined();
    const mkRegions = new Set(Object.keys(provinceGroups.nameTranslations.MK ?? {}));
    const entries = Object.entries(provinceGroups.missingRegions.MK ?? {});
    expect(entries).toHaveLength(15);
    for (const [rawKey, region] of entries) {
      expect(rawKey).toMatch(/^MKD-\d+$/);
      expect(mkRegions.has(region), `MK gap ${rawKey}:${region}`).toBe(true);
    }
    expect(provinceGroups.nameTranslations.MT).toMatchObject({ 'Malta Xlokk': 'Sudeste de Malta', 'Malta Majjistral': 'Noroeste de Malta', Gozo: 'Gozo' });
    expect(provinceGroups.nameTranslations.LV).toMatchObject({ Kurzeme: 'Curlandia', Zemgale: 'Semigalia' });
  });

  it('moves a zone override between countries without touching other zones', () => {
    const source = new Map<string, RawZone[]>([
      ['RU', [square('RUS-283', 'Crimea', 50, 45, 1), square('RUS-999', 'Other', 60, 50, 1)]],
      ['UA', [square('UKR-1', 'Kyiv', 30, 50, 1)]],
    ]);
    applyZoneOverrides(source, { crimea: { zones: ['RUS-283'], adm0: 'UA' } });
    expect(source.get('RU')!.map((z) => z.key)).toStrictEqual(['RUS-999']);
    expect(source.get('UA')!.map((z) => z.key)).toStrictEqual(['UKR-1', 'RUS-283']);
    const same = new Map<string, RawZone[]>([['RU', [square('RUS-283', 'Crimea', 50, 45, 1)]]]);
    applyZoneOverrides(same, { crimea: { zones: ['RUS-283'], adm0: 'RU' } });
    expect(same.get('RU')!.map((z) => z.key)).toStrictEqual(['RUS-283']);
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
