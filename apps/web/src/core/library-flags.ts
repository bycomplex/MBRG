// Spec 052 FR-990: optional automatic flags for library maps in the "Revisar y nombrar" step.
// Pure: matches the same factions the conversion request builds against the loaded catalogue.
// Invented maps never get flags; historical maps only near 1815 (the era rule of flag-auto), never modern flags.
// A current-country flag (`world`) is valid only when the faction is the whole country: regions by countries, or a
// region by provinces where that country plays as a single zone. A province or a country-map subdivision never gets
// a country flag from its name. Regional flags (`region`) are matched within the faction's own country, first by the
// library zone code and then by Spanish or local name; a region-by-countries faction without a world flag can use a
// territory's regional flag.
import { autoAssignFlags, isHistoricalFlagYear, normalizeFlagName, type AutoFlagCatalogueEntry, type AutoFlagFaction, type AutoFlagMatch } from './flag-auto';
import { libraryFactions, type LibraryMap, type LibraryZone } from './map-library';

export type LibraryFlagSource = 'country' | 'region' | 'historical' | 'invented';
export type LibraryFlagGrouping = 'zones' | 'regions';

export interface LibraryFlagOptions {
  readonly source: LibraryFlagSource;
  readonly grouping: LibraryFlagGrouping;
  /** Map year, known for historical maps only. */
  readonly year?: number;
}

/** Whether a library map of this source/year may receive catalogue flags at all. */
export function libraryFlagsAllowed(options: { readonly source: LibraryFlagSource; readonly year?: number }): boolean {
  if (options.source === 'invented') return false;
  if (options.source === 'historical') return isHistoricalFlagYear(options.year);
  return true;
}

interface ZoneCountry {
  /** True when this faction is a whole country: region by countries, or region by provinces with one zone. */
  readonly whole: boolean;
  readonly iso3?: string;
}

function zoneIso3(zone: LibraryZone): string | undefined {
  if (zone.iso3 !== undefined) return zone.iso3;
  return /(?:^|:)([A-Z]{3})[-+]/u.exec(zone.key)?.[1];
}

/** The library zone key without the two-letter region prefix (`ES:ESP-5833` -> `ESP-5833`). */
function zoneCodeOf(key: string): string {
  const at = key.lastIndexOf(':');
  return at < 0 ? key : key.slice(at + 1);
}

/** Country data of a faction from the stored zone codes (never from its name). */
function zoneCountryOf(
  map: LibraryMap,
  factionKey: string,
  options: { readonly source: LibraryFlagSource; readonly grouping: LibraryFlagGrouping },
): ZoneCountry {
  if (options.source !== 'region' || options.grouping !== 'zones') return { whole: false };
  const zone = map.zones.find((candidate) => candidate.key === factionKey);
  if (zone === undefined || zone.country === undefined) return { whole: false };
  const excluded = new Set(map.exclude);
  let zonesOfCountry = 0;
  for (const other of map.zones) {
    if (!excluded.has(other.key) && other.country === zone.country) zonesOfCountry++;
  }
  const iso3 = zoneIso3(zone);
  return {
    whole: zonesOfCountry === 1,
    ...(iso3 === undefined ? {} : { iso3 }),
  };
}

interface RegionalCatalogueEntry extends AutoFlagCatalogueEntry {
  readonly country?: string;
  readonly zoneCode?: string;
  readonly nameLocal?: string;
}

function regionalIdOf(
  regionalByCountry: ReadonlyMap<string, RegionalCatalogueEntry[]>,
  countries: readonly string[],
  zoneCode: string | undefined,
  names: readonly string[],
): string | undefined {
  const candidates: RegionalCatalogueEntry[] = [];
  const seen = new Set<string>();
  for (const country of countries) {
    for (const entry of regionalByCountry.get(country) ?? []) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        candidates.push(entry);
      }
    }
  }
  if (candidates.length === 0) return undefined;
  if (zoneCode !== undefined) {
    const byCode = candidates.filter((entry) => entry.zoneCode === zoneCode);
    if (byCode.length === 1) return byCode[0]!.id;
    if (byCode.length > 1) return undefined;
  }
  const labels = new Set(names.map(normalizeFlagName).filter((name) => name !== ''));
  const byName = candidates.filter((entry) => {
    if (labels.has(normalizeFlagName(entry.name))) return true;
    if (entry.nameLocal !== undefined && labels.has(normalizeFlagName(entry.nameLocal))) return true;
    if (entry.alias !== undefined) {
      const aliases = typeof entry.alias === 'string' ? [entry.alias] : entry.alias;
      if (aliases.some((alias) => labels.has(normalizeFlagName(alias)))) return true;
    }
    if (entry.aliases !== undefined && entry.aliases.some((alias) => labels.has(normalizeFlagName(alias)))) return true;
    return false;
  });
  return byName.length === 1 ? byName[0]!.id : undefined;
}

/**
 * ISO 3166-1 alpha-3 codes of the countries/territories whose regional flags a map can use. Empty for invented and
 * historical maps; lets the caller skip downloading the regional chunk when none of its countries has regional flags.
 */
export function libraryRegionalCountries(map: LibraryMap, options: LibraryFlagOptions): string[] {
  if (!libraryFlagsAllowed(options) || options.source === 'historical') return [];
  const excluded = new Set(map.exclude);
  const codes = new Set<string>();
  for (const zone of map.zones) {
    if (excluded.has(zone.key)) continue;
    const iso3 = zoneIso3(zone);
    if (iso3 !== undefined) codes.add(iso3);
  }
  return [...codes].sort();
}

/** Whether a map can match any regional flag, using the small generated list of countries with regional flags. */
export function libraryNeedsRegionalCatalogue(
  map: LibraryMap,
  options: LibraryFlagOptions,
  hasRegional: (iso3: string) => boolean,
): boolean {
  return libraryRegionalCountries(map, options).some((country) => hasRegional(country));
}

/**
 * Automatic catalogue flags of a library map (FR-979, FR-990). Historical maps use the 1815 catalogue only inside
 * the era rule, so any other historical map gets no match at all. For countries and regions, a whole country first
 * matches its ISO alpha-3 zone code against `world:<code>` (so e.g. both Congos resolve by data), and only when no
 * such catalogue flag exists falls back to `autoAssignFlags` by full and short names. A `world` flag matched by name
 * is kept only for whole countries; invented maps never match. Regional flags (`group: 'region'`) are matched within
 * the faction's own country: by library zone code first, then by Spanish or local name (never across countries).
 */
export function libraryFlagMatches(
  map: LibraryMap,
  options: LibraryFlagOptions,
  catalogue: readonly AutoFlagCatalogueEntry[],
  regionalCatalogue: readonly AutoFlagCatalogueEntry[] = [],
): AutoFlagMatch[] {
  if (!libraryFlagsAllowed(options)) return [];
  const allEntries: readonly AutoFlagCatalogueEntry[] = regionalCatalogue.length === 0 ? catalogue : [...catalogue, ...regionalCatalogue];
  const factions = libraryFactions(map, options.grouping);
  const inputs: AutoFlagFaction[] = factions.map((faction) => ({
    id: faction.key,
    name: faction.name,
    ...(faction.shortName === undefined ? {} : { alias: faction.shortName }),
  }));
  if (options.source === 'historical') {
    return autoAssignFlags(inputs, allEntries, { historical: true, regional: false });
  }
  const byId = new Map(allEntries.map((entry) => [entry.id, entry]));
  const countryByFaction = new Map<string, ZoneCountry>();
  const byIso = new Map<string, string>();
  for (const faction of factions) {
    const country = zoneCountryOf(map, faction.key, options);
    countryByFaction.set(faction.key, country);
    if (!country.whole || country.iso3 === undefined) continue;
    const flagId = `world:${country.iso3.toLowerCase()}`;
    if (byId.get(flagId)?.group === 'world') byIso.set(faction.key, flagId);
  }
  const namedByFaction = new Map(
    autoAssignFlags(inputs, allEntries, { regional: false }).map((match) => [match.factionId, match]),
  );
  const regionalCatalogueEntries = allEntries.filter((entry): entry is RegionalCatalogueEntry => entry.group === 'region');
  const regionalByCountry = new Map<string, RegionalCatalogueEntry[]>();
  for (const entry of regionalCatalogueEntries) {
    if (typeof entry.country !== 'string' || entry.country === '') continue;
    const list = regionalByCountry.get(entry.country);
    if (list === undefined) regionalByCountry.set(entry.country, [entry]);
    else list.push(entry);
  }
  const excluded = new Set(map.exclude);
  const zoneByKey = new Map(map.zones.map((zone) => [zone.key, zone]));
  const matches: AutoFlagMatch[] = [];
  for (const faction of factions) {
    const direct = byIso.get(faction.key);
    if (direct !== undefined) {
      matches.push({ factionId: faction.key, flagId: direct });
      continue;
    }
    const named = namedByFaction.get(faction.key);
    if (named !== undefined && !(byId.get(named.flagId)?.group === 'world' && countryByFaction.get(faction.key)?.whole !== true)) {
      matches.push(named);
      continue;
    }
    if (options.source !== 'country' && options.source !== 'region') continue;
    let countries: string[] = [];
    let zoneCode: string | undefined;
    let names: string[] = [faction.name];
    if (options.grouping === 'zones') {
      const zone = zoneByKey.get(faction.key);
      if (zone === undefined) continue;
      const iso3 = zoneIso3(zone);
      if (iso3 !== undefined) countries = [iso3];
      zoneCode = zoneCodeOf(zone.key);
      names = [zone.name, faction.name, ...(faction.shortName === undefined ? [] : [faction.shortName])];
    } else {
      const zoneCodes = new Set<string>();
      for (const zone of map.zones) {
        if (zone.region !== faction.key || excluded.has(zone.key)) continue;
        const iso3 = zoneIso3(zone);
        if (iso3 !== undefined) zoneCodes.add(iso3);
      }
      countries = [...zoneCodes];
      names = [faction.key, faction.name, ...(faction.shortName === undefined ? [] : [faction.shortName])];
    }
    if (countries.length === 0) continue;
    const regional = regionalIdOf(regionalByCountry, countries, zoneCode, names);
    if (regional !== undefined) matches.push({ factionId: faction.key, flagId: regional });
  }
  return matches;
}
