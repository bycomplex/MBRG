// Shared shapes for the per-country regional catalogue chunks generated from tools/build-map/data/flags-regions.
import type { FlagLicence } from '@mbrg/shared';

export interface RegionalCatalogueFlag {
  readonly id: string;
  readonly group: 'region';
  readonly country: string;
  readonly zoneCode?: string;
  readonly name: string;
  /** The English name, only where it differs from `name`. */
  readonly nameEn?: string;
  readonly nameLocal: string;
  readonly licence: FlagLicence;
  readonly licenceUrl?: string;
  readonly sourceUrl?: string;
  readonly author: string;
  readonly png: string;
}

/** Compact manifest row: [key, zoneCode, name, nameLocal, licence, commonsFile, author, indexedPng, nameEn?]. */
export type RegionalCatalogueRow = readonly [string, string | null, string, string, FlagLicence, string, string, string, string?];

export interface RegionalCatalogueModule {
  readonly LICENCE_URLS: Readonly<Record<string, string>>;
  readonly REGIONAL_CATALOGUE_ROWS: readonly RegionalCatalogueRow[];
}

const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';

/** Expands one country's compact rows into catalogue entries (the PNG is still the indexed colour base64). */
export function regionalFlagsFromModule(module: RegionalCatalogueModule): RegionalCatalogueFlag[] {
  return module.REGIONAL_CATALOGUE_ROWS.map(([key, zoneCode, name, nameLocal, licence, file, author, png, nameEn]) => ({
    id: `region:${key.slice(0, 3)}:${key.slice(4)}`,
    group: 'region',
    country: key.slice(0, 3).toUpperCase(),
    ...(zoneCode === null ? {} : { zoneCode }),
    name,
    ...(nameEn === undefined ? {} : { nameEn }),
    nameLocal,
    licence,
    ...(licence === 'PD' ? {} : { licenceUrl: licence === 'CC0' ? CC0_URL : module.LICENCE_URLS[licence] }),
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(file.replace(/ /g, '_')),
    author,
    png,
  }));
}
