// Spec 052 FR-990: optional automatic flags for library maps in the "Revisar y nombrar" step.
// Pure: matches the same factions the conversion request builds against the loaded catalogue.
// Invented maps never get flags; historical maps only near 1815 (the era rule of flag-auto), never modern flags.
import { autoAssignFlags, isHistoricalFlagYear, type AutoFlagCatalogueEntry, type AutoFlagMatch } from './flag-auto';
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

/**
 * Automatic catalogue flags of a library map (FR-979, FR-990): full names and short names are matched by
 * `autoAssignFlags`; current countries for country/region maps, the 1815 catalogue only for a historical map
 * of that era. Any other historical map, and every invented map, gets no match at all.
 */
export function libraryFlagMatches(
  map: LibraryMap,
  options: LibraryFlagOptions,
  catalogue: readonly AutoFlagCatalogueEntry[],
): AutoFlagMatch[] {
  if (!libraryFlagsAllowed(options)) return [];
  const factions = libraryFactions(map, options.grouping).map((faction) => ({
    id: faction.key,
    name: faction.name,
    ...(faction.shortName === undefined ? {} : { alias: faction.shortName }),
  }));
  return autoAssignFlags(factions, catalogue, options.source === 'historical' ? { historical: true } : {});
}
