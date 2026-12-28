// The built-in flag catalogues (spec 052 FR-979): loaded only when the flag picker asks, so the viewer's main chunk does not carry them.
// The browser-side regional loader (which expands the compact indexed PNG cells with CompressionStream) lives in `ui/flag-catalogue.ts`.
import type { CatalogueFlag as GeneratedCatalogueFlagData } from './flag-catalogue-data';
import { REGIONAL_FLAG_COUNTRIES } from './flag-catalogue-regions-countries';
import type { RegionalCatalogueFlag, RegionalCatalogueModule } from './flag-catalogue-regions-types';
import { FLAG_CATALOGUE_ALIASES } from './flag-aliases';
import { currentLanguage } from './strings';

export type { RegionalCatalogueFlag, RegionalCatalogueModule };

/** Whether this ISO 3166-1 alpha-3 country/territory has regional flags in the catalogue. */
export const hasRegionalFlagCountry = (country: string): boolean => Object.hasOwn(REGIONAL_FLAG_COUNTRIES, country);

/** Spanish display name of a country/territory with regional flags (falls back to the code). */
export const regionalFlagCountryName = (country: string): string => REGIONAL_FLAG_COUNTRIES[country] ?? country;

/** Countries/territories with regional flags, sorted by Spanish name, for the picker's country filter. */
export const regionalFlagCountries = (): readonly { readonly code: string; readonly name: string }[] =>
  Object.entries(REGIONAL_FLAG_COUNTRIES)
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.name.localeCompare(b.name, currentLanguage()) || a.code.localeCompare(b.code));

export interface RegionalCatalogueOutcome {
  readonly flags: readonly RegionalCatalogueFlag[];
  readonly failed: readonly string[];
}

/** One catalogue entry: the world and 1815 catalogues, or a regional flag (`group: 'region'`). */
export type CatalogueFlagData = Omit<GeneratedCatalogueFlagData, 'group'> & {
  readonly group: 'world' | '1815' | 'region';
  readonly country?: string;
  readonly zoneCode?: string;
  readonly nameLocal?: string;
};
export type CatalogueFlag = CatalogueFlagData & { readonly aliases?: readonly string[] };

export const loadFlagCatalogue = async (): Promise<readonly CatalogueFlag[]> => {
  const flags = (await import('./flag-catalogue-data')).CATALOGUE_FLAGS;
  return flags.map((flag) => {
    const aliases = FLAG_CATALOGUE_ALIASES[flag.id];
    return aliases === undefined ? flag : { ...flag, aliases };
  });
};
