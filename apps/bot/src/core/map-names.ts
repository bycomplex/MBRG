// Readable names of the built-in maps, as the viewer's catalogue shows them. A map without one is shown by its id in both
// languages. Pure.
import type { Lang } from './language';
import { stringsFor } from './strings';
import type { StringKey } from './strings';

const BUILT_IN: Readonly<Record<string, StringKey>> = {
  dev: 'mapNameDev',
  'spain-provinces': 'mapNameSpainProvinces',
  'world-countries': 'mapNameWorldCountries',
  'world-1815': 'mapNameWorld1815',
  'spain-municipios': 'mapNameSpainMunicipios',
};

/** The name of a map in a language; a map with no readable name keeps its id. */
export function mapDisplayName(id: string, lang: Lang): string {
  const key = BUILT_IN[id];
  return key === undefined ? id : stringsFor(lang)[key];
}

/** The names a map is known by, in the given language first and then the other and its id: all are matched, one is shown. */
export function mapNameCandidates(id: string, lang: Lang): readonly string[] {
  const shown = mapDisplayName(id, lang);
  const other = mapDisplayName(id, lang === 'es' ? 'en' : 'es');
  return [...new Set([shown, other, id])];
}
