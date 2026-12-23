// The built-in flag catalogues (spec 052 FR-979): loaded only when the flag picker asks, so the viewer's main chunk does not carry them.
export type { CatalogueFlag } from './flag-catalogue-data';

export const loadFlagCatalogue = async () => (await import('./flag-catalogue-data')).CATALOGUE_FLAGS;
