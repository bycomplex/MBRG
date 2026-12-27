// Faction names (spec 012 FR-453, FR-454): read from the public presentation file of the map; a faction without a name is
// shown by its number. The same file may name the source of the map data (spec 052 FR-988). Pure.
import { MAP_SOURCES, mapSourceIdOf } from '@mbrg/shared/map-sources';
import type { MapSourceId } from '@mbrg/shared/map-sources';
import { STRINGS, fill } from './strings';
import type { Named } from './text';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** The factions of a presentation file; entries that are not a whole id with a text name are dropped. */
export function readFactionNames(input: unknown): Named[] {
  if (!isObject(input) || !hasOwn(input, 'factions') || !Array.isArray(input.factions)) return [];
  const out: Named[] = [];
  for (const entry of input.factions as unknown[]) {
    if (!isObject(entry) || !hasOwn(entry, 'id') || !hasOwn(entry, 'name')) continue;
    const { id, name } = entry;
    if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 1 && typeof name === 'string' && name.trim() !== '') out.push({ id, name });
  }
  return out;
}

/** The source a presentation file names; an older server, an unknown code or anything that is not one: nothing. */
export const readMapSource = (input: unknown): MapSourceId | undefined => mapSourceIdOf(input);

/** Whether a presentation file declares a flag atlas (flags descriptor object). */
export function readMapHasFlags(input: unknown): boolean {
  return isObject(input) && isObject(input.flags);
}

/** The sentence that credits a source: the data, its licence, what was changed and where it is published. */
export function mapSourceLine(id: MapSourceId): string {
  const source = MAP_SOURCES[id];
  const line = fill(STRINGS.mapSource, {
    name: source.provider === undefined ? source.name : `${source.name}, ${source.provider}`,
    licence: source.licence === 'public-domain' ? STRINGS.mapSourcePublicDomain : STRINGS.mapSourceCcBy,
    changes: source.changes === 'simplified' ? STRINGS.mapSourceSimplified : STRINGS.mapSourceFiltered,
    url: source.licenceUrl ?? source.url,
  });
  return source.doi === undefined ? line : `${line}${fill(STRINGS.mapSourceDoi, { doi: source.doi })}`;
}

export interface NameBook {
  nameOf(id: number): string;
  /** The named candidates for these ids, in the order given. */
  named(ids: readonly number[]): Named[];
  /** Whether the map's presentation declares a flag atlas; true also when it could not be read (show the credit link). */
  readonly hasFlags: boolean;
}

export function nameBook(factions: readonly Named[], hasFlags = false): NameBook {
  const byId = new Map(factions.map((f) => [f.id, f.name]));
  const nameOf = (id: number): string => byId.get(id) ?? fill(STRINGS.factionFallback, { id });
  return { nameOf, named: (ids) => ids.map((id) => ({ id, name: nameOf(id) })), hasFlags };
}
