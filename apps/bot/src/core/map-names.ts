// Readable names of the built-in maps, as the viewer's catalogue shows them. A map without one is shown by its id in both
// languages. Pure.
import type { Lang } from './language';
import { stringsFor } from './strings';
import type { StringKey } from './strings';
import { normalizeText } from './text';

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

/** Comparison key of a map id or readable name: case, accents and punctuation ignored. */
const mapKey = (text: string): string => normalizeText(text).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The configured map id a typed map name or id names: the id itself or its readable name in either language (case, accents
 * and punctuation ignored). An unknown or ambiguous name has no map id.
 */
export function resolveMapId(maps: readonly string[], typed: string, lang: Lang): string | undefined {
  const wanted = mapKey(typed);
  if (wanted === '') return undefined;
  const found = new Set<string>();
  for (const id of maps) {
    if (mapNameCandidates(id, lang).some((name) => mapKey(name) === wanted)) found.add(id);
  }
  return found.size === 1 ? [...found][0] : undefined;
}
