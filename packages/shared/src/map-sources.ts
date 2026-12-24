// Spec 052 FR-987: the closed list of the data sources a map package can name. A package carries only the code; the name,
// the licence, the links and what was changed come from this table, so no user can write an attribution of their own.
// The words shown to people live in each app's strings module.

export type MapSourceId = 'natural-earth' | 'cliopatria';

export interface MapSource {
  /** Short name of the data, as credited. */
  readonly name: string;
  /** Who publishes it, when that is not the name itself. */
  readonly provider?: string;
  readonly url: string;
  readonly licence: 'public-domain' | 'cc-by-4.0';
  readonly licenceUrl?: string;
  readonly doi?: string;
  /** What this project did to the data before drawing it. */
  readonly changes: 'simplified' | 'filtered-simplified';
}

export const MAP_SOURCES: Readonly<Record<MapSourceId, MapSource>> = {
  'natural-earth': {
    name: 'Natural Earth',
    url: 'https://www.naturalearthdata.com/',
    licence: 'public-domain',
    changes: 'simplified',
  },
  cliopatria: {
    name: 'Cliopatria',
    provider: 'Seshat Global History Databank',
    url: 'https://doi.org/10.1038/s41597-025-04516-9',
    licence: 'cc-by-4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/deed.es',
    doi: '10.1038/s41597-025-04516-9',
    changes: 'filtered-simplified',
  },
};

export function isMapSourceId(value: unknown): value is MapSourceId {
  return typeof value === 'string' && Object.hasOwn(MAP_SOURCES, value);
}

/** The code a parsed `presentation.json` names, or undefined: absent, unknown or not text shows nothing. */
export function mapSourceIdOf(presentation: unknown): MapSourceId | undefined {
  if (typeof presentation !== 'object' || presentation === null || !Object.hasOwn(presentation, 'source')) return undefined;
  const value = (presentation as { source?: unknown }).source;
  return isMapSourceId(value) ? value : undefined;
}
