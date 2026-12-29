// English names of the map library (`data/library/english.json`). The library stores them next to the Spanish ones, only
// where they differ; keys, geometry, colours and Spanish names never depend on them. Pure.
import { isValidName } from '@mbrg/shared';

export interface EnglishHistorical {
  /** Zone id -> English zone name ("europe" -> "Europe"). */
  zones: Record<string, string>;
  /** Source key -> English name, only where it is not the key itself (the Spanish review renamed the row). */
  names: Record<string, string>;
  /** Source key -> English short label. */
  shortNames: Record<string, string>;
  /** `<year> <zone>` -> overrides of one map. */
  maps: Record<string, { names?: Record<string, string>; shortNames?: Record<string, string> }>;
}

export interface EnglishTable {
  /** ISO 3166-1 alpha-2 -> English country name. */
  countries: Record<string, string>;
  continents: Record<string, string>;
  subregions: Record<string, { name: string; aliases?: string[] }>;
  /** Country -> raw Natural Earth region -> English region name. */
  regions: Record<string, Record<string, string>>;
  /** Country -> raw Natural Earth region -> English name of the grouped provinces. */
  provinceGroups: Record<string, Record<string, string>>;
  /** Optional zone-key overrides for source `name_en` values (matches `CZE-1593` or `CZ:CZE-1593`). */
  zones?: Record<string, string>;
  historical: EnglishHistorical;
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`english.${path}`);
  return value as Record<string, unknown>;
}

function names(value: unknown, path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, name] of Object.entries(record(value, path))) {
    if (!isValidName(name)) throw new Error(`english.${path}.${key}`);
    out[key] = name;
  }
  return out;
}

function nested(value: unknown, path: string): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.entries(record(value, path)).map(([key, table]) => [key, names(table, `${path}.${key}`)]));
}

/** Checks the table: every text in it is a valid name. Throws on the first problem. */
export function parseEnglishTable(raw: unknown): EnglishTable {
  const root = record(raw, 'root');
  if (root.v !== 1) throw new Error('english.v');
  const subregions: EnglishTable['subregions'] = {};
  for (const [id, entry] of Object.entries(record(root.subregions, 'subregions'))) {
    const item = record(entry, `subregions.${id}`);
    if (!isValidName(item.name)) throw new Error(`english.subregions.${id}.name`);
    const aliases = item.aliases;
    if (aliases !== undefined && (!Array.isArray(aliases) || !aliases.every(isValidName))) throw new Error(`english.subregions.${id}.aliases`);
    subregions[id] = { name: item.name, ...(aliases === undefined ? {} : { aliases: aliases as string[] }) };
  }
  const historical = record(root.historical, 'historical');
  const maps: EnglishHistorical['maps'] = {};
  for (const [id, entry] of Object.entries(record(historical.maps, 'historical.maps'))) {
    const item = record(entry, `historical.maps.${id}`);
    maps[id] = {
      ...(item.names === undefined ? {} : { names: names(item.names, `historical.maps.${id}.names`) }),
      ...(item.shortNames === undefined ? {} : { shortNames: names(item.shortNames, `historical.maps.${id}.shortNames`) }),
    };
  }
  return {
    countries: names(root.countries, 'countries'),
    continents: names(root.continents, 'continents'),
    subregions,
    regions: nested(root.regions, 'regions'),
    provinceGroups: nested(root.provinceGroups, 'provinceGroups'),
    ...(root.zones === undefined ? {} : { zones: names(root.zones, 'zones') }),
    historical: {
      zones: names(historical.zones, 'historical.zones'),
      names: names(historical.names, 'historical.names'),
      shortNames: names(historical.shortNames, 'historical.shortNames'),
      maps,
    },
  };
}

/** A name the reviewed table must hold; a missing one stops the tool, as a missing Spanish one does. */
export function englishName(table: Readonly<Record<string, string>>, key: string, what: string): string {
  const value = Object.hasOwn(table, key) ? table[key] : undefined;
  if (value === undefined) throw new Error(`missing English name: ${what} ${key}`);
  return value;
}

/** The English member of a stored entry: absent when it says the same as the original one. */
export function differing<K extends string>(key: K, english: string | undefined, original: string): Partial<Record<K, string>> {
  return (english === undefined || english === original ? {} : { [key]: english }) as Partial<Record<K, string>>;
}

/** Applies optional zone-key English overrides from `english.zones` (matching raw key or `ISO:key`). */
export function applyZoneEnglishOverrides<T extends { key: string; nameEn?: string }>(
  zones: readonly T[],
  overrides: Readonly<Record<string, string>> | undefined,
): T[] {
  if (overrides === undefined) return [...zones];
  return zones.map((zone) => {
    const colon = zone.key.indexOf(':');
    const bare = colon === -1 ? zone.key : zone.key.slice(colon + 1);
    const next = Object.hasOwn(overrides, zone.key) ? overrides[zone.key] : Object.hasOwn(overrides, bare) ? overrides[bare] : undefined;
    return next === undefined ? zone : { ...zone, nameEn: next };
  });
}

/** The English names of one historical map, by zone key; a short label is needed wherever the Spanish table has one. */
export function historicalEnglishOf(
  table: EnglishHistorical,
  map: { year: number; zone: string; names: Readonly<Record<string, string>>; shortNames: Readonly<Record<string, string>> },
): { zoneName: string; names: Record<string, string>; shortNames: Record<string, string> } {
  const own = table.maps[`${map.year} ${map.zone}`];
  const names = Object.fromEntries(Object.keys(map.names).map((key) => [key, own?.names?.[key] ?? table.names[key] ?? key]));
  const shortNames = Object.fromEntries(
    Object.keys(map.shortNames).map((key) => [key, own?.shortNames?.[key] ?? englishName(table.shortNames, key, 'short label of')]),
  );
  return { zoneName: englishName(table.zones, map.zone, 'zone'), names, shortNames };
}
