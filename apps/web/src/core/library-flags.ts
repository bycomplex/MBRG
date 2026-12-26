// Spec 052 FR-990: optional automatic flags for library maps in the "Revisar y nombrar" step.
// Pure: matches the same factions the conversion request builds against the loaded catalogue.
// Invented maps never get flags; historical maps only near 1815 (the era rule of flag-auto), never modern flags.
// A current-country flag (`world`) is valid only when the faction is the whole country: regions by countries, or a
// region by provinces where that country plays as a single zone. A province or a country-map subdivision never gets
// a country flag from its name; future non-world catalogue groups stay allowed there.
import { autoAssignFlags, isHistoricalFlagYear, type AutoFlagCatalogueEntry, type AutoFlagFaction, type AutoFlagMatch } from './flag-auto';
import { libraryFactions, type LibraryMap } from './map-library';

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
  return {
    whole: zonesOfCountry === 1,
    ...(zone.iso3 === undefined ? {} : { iso3: zone.iso3 }),
  };
}

/**
 * Automatic catalogue flags of a library map (FR-979, FR-990). Historical maps use the 1815 catalogue only inside
 * the era rule, so any other historical map gets no match at all. For countries and regions, a whole country first
 * matches its ISO alpha-3 zone code against `world:<code>` (so e.g. both Congos resolve by data), and only when no
 * such catalogue flag exists falls back to `autoAssignFlags` by full and short names. A `world` flag matched by name
 * is kept only for whole countries; invented maps never match.
 */
export function libraryFlagMatches(
  map: LibraryMap,
  options: LibraryFlagOptions,
  catalogue: readonly AutoFlagCatalogueEntry[],
): AutoFlagMatch[] {
  if (!libraryFlagsAllowed(options)) return [];
  const factions = libraryFactions(map, options.grouping);
  const inputs: AutoFlagFaction[] = factions.map((faction) => ({
    id: faction.key,
    name: faction.name,
    ...(faction.shortName === undefined ? {} : { alias: faction.shortName }),
  }));
  if (options.source === 'historical') {
    return autoAssignFlags(inputs, catalogue, { historical: true });
  }
  const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
  const countryByFaction = new Map<string, ZoneCountry>();
  const byIso = new Map<string, string>();
  for (const faction of factions) {
    const country = zoneCountryOf(map, faction.key, options);
    countryByFaction.set(faction.key, country);
    if (!country.whole || country.iso3 === undefined) continue;
    const flagId = `world:${country.iso3.toLowerCase()}`;
    if (byId.get(flagId)?.group === 'world') byIso.set(faction.key, flagId);
  }
  const namedByFaction = new Map(autoAssignFlags(inputs, catalogue).map((match) => [match.factionId, match]));
  const matches: AutoFlagMatch[] = [];
  for (const faction of factions) {
    const direct = byIso.get(faction.key);
    if (direct !== undefined) {
      matches.push({ factionId: faction.key, flagId: direct });
      continue;
    }
    const named = namedByFaction.get(faction.key);
    if (named === undefined) continue;
    if (byId.get(named.flagId)?.group === 'world' && countryByFaction.get(faction.key)?.whole !== true) continue;
    matches.push(named);
  }
  return matches;
}
