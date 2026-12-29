// Faction names (spec 012 FR-453, FR-454): read from the public presentation file of the map; a faction without a name is
// shown by its number. English names are optional beside the original ones and fall back to them through the shared
// `factionNamesIn` rule; one book holds both languages. The same file may name the source of the map data (spec 052 FR-988). Pure.
import { factionNamesIn } from '@mbrg/shared';
import type { NamedEntry, PresentationData } from '@mbrg/shared';
import { MAP_SOURCES, mapSourceIdOf } from '@mbrg/shared/map-sources';
import type { MapSourceId } from '@mbrg/shared/map-sources';
import type { Lang } from './language';
import { fill, stringsFor } from './strings';
import type { Named } from './text';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const validId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
const validName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** A faction entry as the bot keeps it: a whole id, its original name and the optional raw English fields. */
export interface FactionEntry extends NamedEntry {
  readonly id: number;
  readonly name: string;
}

/** A territory entry; kept only so `withEnglishNames` can check that an English names file belongs to this map. */
interface TerritoryEntry extends NamedEntry {
  readonly id: number;
  readonly name: string;
}

/** The entries of the original and optional English fields of one object, passed as they came so the shared rule judges them. */
function nameFields(entry: Record<string, unknown>): NamedEntry & { name: string } {
  return {
    name: entry.name as string,
    ...(hasOwn(entry, 'shortName') ? { shortName: entry.shortName } : {}),
    ...(hasOwn(entry, 'nameEn') ? { nameEn: entry.nameEn } : {}),
    ...(hasOwn(entry, 'shortNameEn') ? { shortNameEn: entry.shortNameEn } : {}),
  };
}

/** The faction entries of a presentation file; entries that are not a whole id with a text name are dropped. */
export function readFactionEntries(input: unknown): FactionEntry[] {
  if (!isObject(input) || !hasOwn(input, 'factions') || !Array.isArray(input.factions)) return [];
  const out: FactionEntry[] = [];
  for (const entry of input.factions as unknown[]) {
    if (!isObject(entry) || !hasOwn(entry, 'id') || !hasOwn(entry, 'name')) continue;
    const { id, name } = entry;
    if (validId(id) && validName(name)) out.push({ id, ...nameFields(entry) });
  }
  return out;
}

function readTerritoryEntries(input: unknown): TerritoryEntry[] {
  if (!isObject(input) || !hasOwn(input, 'territories') || !Array.isArray(input.territories)) return [];
  const out: TerritoryEntry[] = [];
  for (const entry of input.territories as unknown[]) {
    if (!isObject(entry) || !hasOwn(entry, 'id') || !hasOwn(entry, 'name')) continue;
    const { id, name } = entry;
    if (validId(id) && validName(name)) out.push({ id, ...nameFields(entry) });
  }
  return out;
}

/** The factions of a presentation file, original names only; entries that are not a whole id with a text name are dropped. */
export function readFactionNames(input: unknown): Named[] {
  return readFactionEntries(input).map(({ id, name }) => ({ id, name }));
}

/** What the bot reads from a presentation file: the data `withEnglishNames` checks, and whether an atlas is declared. */
export interface PresentationRead {
  readonly data: PresentationData;
  readonly hasFlags: boolean;
}

export function readPresentation(input: unknown): PresentationRead {
  const factions = readFactionEntries(input);
  const territories = readTerritoryEntries(input);
  const flags = isObject(input) && hasOwn(input, 'flags') ? input.flags : undefined;
  const data = { factions, territories, ...(flags === undefined ? {} : { flags }) } as unknown as PresentationData;
  return { data, hasFlags: readMapHasFlags(input) };
}

/** The source a presentation file names; an older server, an unknown code or anything that is not one: nothing. */
export const readMapSource = (input: unknown): MapSourceId | undefined => mapSourceIdOf(input);

/** Whether a presentation file declares a flag atlas (flags descriptor object). */
export function readMapHasFlags(input: unknown): boolean {
  return isObject(input) && isObject(input.flags);
}

/** The sentence that credits a source: the data, its licence, what was changed and where it is published. */
export function mapSourceLine(id: MapSourceId, lang: Lang): string {
  const source = MAP_SOURCES[id];
  const s = stringsFor(lang);
  const line = fill(s.mapSource, {
    name: source.provider === undefined ? source.name : `${source.name}, ${source.provider}`,
    license: source.licence === 'public-domain' ? s.mapSourcePublicDomain : s.mapSourceCcBy,
    changes: source.changes === 'simplified' ? s.mapSourceSimplified : s.mapSourceFiltered,
    url: source.licenceUrl ?? source.url,
  });
  return source.doi === undefined ? line : `${line}${fill(s.mapSourceDoi, { doi: source.doi })}`;
}

export interface NameBook {
  nameOf(id: number): string;
  /** The named candidates for these ids, in the order given: shown in the book's language, matched in either language. */
  named(ids: readonly number[]): Named[];
  /** Whether the map's presentation declares a flag atlas; true also when it could not be read (show the credit link). */
  readonly hasFlags: boolean;
}

/**
 * A book of one map's faction names in both languages: the shown name and the labels follow `lang`, the other language is
 * still matched by typing. Names, fallbacks and repeated English names follow the shared `factionNamesIn` rule.
 */
export function nameBook(factions: readonly FactionEntry[], lang: Lang, hasFlags = false): NameBook {
  const spanish = factionNamesIn(factions, 'es');
  const english = factionNamesIn(factions, 'en');
  const byId = new Map<number, { readonly es: string; readonly en: string }>();
  factions.forEach((faction, position) => {
    byId.set(faction.id, { es: spanish[position]?.name ?? '', en: english[position]?.name ?? '' });
  });
  const s = stringsFor(lang);
  const shown = (pair: { readonly es: string; readonly en: string }): string => (lang === 'es' ? pair.es : pair.en);
  const nameOf = (id: number): string => {
    const pair = byId.get(id);
    return pair === undefined ? fill(s.factionFallback, { id }) : shown(pair);
  };
  const named = (ids: readonly number[]): Named[] =>
    ids.map((id) => {
      const pair = byId.get(id);
      if (pair === undefined) return { id, name: nameOf(id) };
      const name = shown(pair);
      const other = lang === 'es' ? pair.en : pair.es;
      return other === name ? { id, name } : { id, name, alt: [other] };
    });
  return { nameOf, named, hasFlags };
}
