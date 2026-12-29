// Optional English names of a map package (`nameEn`, `shortNameEn`). `checkPresentation` never judges their values, so a map
// never stops loading over one: the server refuses a bad one on upload, and everything that draws a name falls back to the
// original. Pure.
import { isValidName } from './names';
import type { PresentationList, PresentationData } from './package-types';
import { shortNameProblems } from './presentation';

export type NameLanguage = 'es' | 'en';

/** The name fields of a faction or territory entry, unchecked. */
export interface NamedEntry {
  readonly name?: unknown;
  readonly shortName?: unknown;
  readonly nameEn?: unknown;
  readonly shortNameEn?: unknown;
}

export interface DisplayNames {
  name: string;
  shortName?: string;
}

const valid = (value: unknown): string | undefined => (isValidName(value) ? value : undefined);

/**
 * The name and short name of one entry in a language. `es` is the original name (the one every package has). `en` is the
 * English name, or the original one when there is none. The original short name is only kept with the original name. The
 * English short name goes with the English name, or stands alone when the entry has no `nameEn` (the original name is
 * already English); it never labels the fallback of an unusable `nameEn`.
 */
export function namesIn(entry: NamedEntry, language: NameLanguage): DisplayNames {
  const english = language === 'en' ? valid(entry.nameEn) : undefined;
  const name = english ?? (typeof entry.name === 'string' ? entry.name : '');
  const englishShort = language === 'en' && (english !== undefined || entry.nameEn === undefined) ? valid(entry.shortNameEn) : undefined;
  const short = englishShort ?? (english === undefined ? valid(entry.shortName) : undefined);
  return short === undefined ? { name } : { name, shortName: short };
}

export interface EnglishNameProblem {
  list: PresentationList;
  position: number;
  field: 'nameEn' | 'shortNameEn';
  problem: 'invalid' | 'duplicate';
}

/** How many entries hold each text. */
function count(values: Iterable<unknown>): Map<unknown, number> {
  const out = new Map<unknown, number>();
  for (const value of values) if (value !== undefined) out.set(value, (out.get(value) ?? 0) + 1);
  return out;
}

/** The texts one faction is known by: what another faction's English label must not repeat. */
const namesOf = (faction: NamedEntry): Set<unknown> => new Set([faction.name, valid(faction.nameEn)]);
const labelsOf = (faction: NamedEntry): Set<unknown> => new Set([...namesOf(faction), namesIn(faction, 'en').shortName]);

/**
 * The English names that cannot be used, in list and position order. They follow the rules of a name; a faction's English
 * name repeats no other faction's name in either language, and its short English name no other faction's label. Territory
 * names may repeat, as the original ones do.
 */
export function englishNameProblems(factions: readonly NamedEntry[], territories: readonly NamedEntry[] = []): EnglishNameProblem[] {
  const out: EnglishNameProblem[] = [];
  const names = count(factions.flatMap((f) => [...namesOf(f)]));
  const labels = count(factions.flatMap((f) => [...labelsOf(f)]));
  factions.forEach((faction, position) => {
    for (const field of ['nameEn', 'shortNameEn'] as const) {
      if (!Object.hasOwn(faction, field)) continue;
      const value = faction[field];
      const [taken, own] = field === 'nameEn' ? [names, namesOf(faction)] : [labels, labelsOf(faction)];
      const problem = !isValidName(value) ? 'invalid' : (taken.get(value) ?? 0) > (own.has(value) ? 1 : 0) ? 'duplicate' : undefined;
      if (problem !== undefined) out.push({ list: 'factions', position, field, problem });
    }
  });
  territories.forEach((territory, position) => {
    if (Object.hasOwn(territory, 'nameEn') && !isValidName(territory.nameEn)) out.push({ list: 'territories', position, field: 'nameEn', problem: 'invalid' });
  });
  return out;
}

/** The entries without the given English fields, by position. */
function without<T extends NamedEntry>(entries: readonly T[], problems: readonly EnglishNameProblem[], list: PresentationList): T[] {
  return entries.map((entry, position) => {
    const fields: string[] = problems.filter((p) => p.list === list && p.position === position).map((p) => p.field);
    if (fields.length === 0) return entry;
    // No English short label is left without its English name.
    if (fields.includes('nameEn')) fields.push('shortNameEn');
    const out = { ...entry } as Record<string, unknown>;
    for (const field of fields) delete out[field];
    return out as unknown as T;
  });
}

/** What the map draws per faction in a language, in faction order of the list: no two factions share an English name or label. */
export function factionNamesIn(factions: readonly NamedEntry[], language: NameLanguage): DisplayNames[] {
  const usable = language === 'en' ? without(factions, englishNameProblems(factions), 'factions') : factions;
  const names = usable.map((faction) => namesIn(faction, language));
  const unusable = new Set(shortNameProblems(names).map((p) => p.position));
  return names.map((entry, position) => (unusable.has(position) ? { name: entry.name } : entry));
}

/**
 * The English name to store per entry, from its original name and the English one the source has: undefined when the source
 * has none or it is the original name (the fallback says the same). One that repeats any original name, or an earlier
 * English one, is told apart with a number, as repeated original names are.
 */
export function uniqueEnglishNames(names: readonly string[], english: readonly (string | undefined)[]): (string | undefined)[] {
  const used = new Set(names);
  return names.map((name, i) => {
    const wanted = english[i];
    if (wanted === name || !isValidName(wanted)) return undefined;
    let value: string = wanted;
    for (let n = 2; used.has(value); n++) {
      const suffix = ` (${n})`;
      value = [...wanted].slice(0, 80 - suffix.length).join('').trimEnd() + suffix;
    }
    used.add(value);
    return value;
  });
}

/** The presentation data without the English names that cannot be used; the same object when all can. */
export function withoutBadEnglishNames<T extends { factions: readonly NamedEntry[]; territories: readonly NamedEntry[] }>(data: T): T {
  const problems = englishNameProblems(data.factions, data.territories);
  if (problems.length === 0) return data;
  return { ...data, factions: without(data.factions, problems, 'factions'), territories: without(data.territories, problems, 'territories') };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

interface FileEntry {
  nameEn: string;
  shortNameEn?: string;
}

/** The entries of one list of a names file by id, or undefined when they are not exactly those of the presentation list. */
function fileEntries(value: unknown, listed: readonly { id: number; name: string }[], fields: readonly string[]): Map<number, FileEntry> | undefined {
  if (!Array.isArray(value) || value.length !== listed.length) return undefined;
  const names = new Map(listed.map((entry) => [entry.id, entry.name]));
  const out = new Map<number, FileEntry>();
  for (const entry of value as unknown[]) {
    if (!isObject(entry) || Object.keys(entry).some((key) => !fields.includes(key))) return undefined;
    const { id, name, nameEn, shortNameEn } = entry;
    if (typeof id !== 'number' || out.has(id) || !names.has(id) || names.get(id) !== name || !isValidName(nameEn)) return undefined;
    if (Object.hasOwn(entry, 'shortNameEn') && !isValidName(shortNameEn)) return undefined;
    out.set(id, { nameEn, ...(isValidName(shortNameEn) ? { shortNameEn } : {}) });
  }
  return out;
}

/**
 * The presentation data with the English names of a built-in map's names file (parsed JSON, unchecked):
 * `{"v":1,"factions":[{"id","name","nameEn","shortNameEn"?}],"territories":[{"id","name","nameEn"}]}`. The file must list
 * exactly the entries of the presentation data with their original names; otherwise it is another map's, or damaged, and
 * the data is returned as it came (same object).
 */
export function withEnglishNames(data: PresentationData, file: unknown): PresentationData {
  if (!isObject(file) || file.v !== 1 || Object.keys(file).some((key) => key !== 'v' && key !== 'factions' && key !== 'territories')) return data;
  const factions = fileEntries(file.factions, data.factions, ['id', 'name', 'nameEn', 'shortNameEn']);
  const territories = fileEntries(file.territories, data.territories, ['id', 'name', 'nameEn']);
  if (factions === undefined || territories === undefined) return data;
  return {
    ...data,
    factions: data.factions.map((entry) => ({ ...entry, ...factions.get(entry.id) })),
    territories: data.territories.map((entry) => ({ ...entry, ...territories.get(entry.id) })),
  };
}
