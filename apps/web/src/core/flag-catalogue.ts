// The built-in flag catalogues (spec 052 FR-979): loaded only when the flag picker asks, so the viewer's main chunk does not carry them.
import type { CatalogueFlag as CatalogueFlagData } from './flag-catalogue-data';
import { FLAG_CATALOGUE_ALIASES } from './flag-aliases';

export type CatalogueFlag = CatalogueFlagData & { readonly aliases?: readonly string[] };
export type { CatalogueFlagData };

export const loadFlagCatalogue = async (): Promise<readonly CatalogueFlag[]> => {
  const flags = (await import('./flag-catalogue-data')).CATALOGUE_FLAGS;
  return flags.map((flag) => {
    const aliases = FLAG_CATALOGUE_ALIASES[flag.id];
    return aliases === undefined ? flag : { ...flag, aliases };
  });
};
