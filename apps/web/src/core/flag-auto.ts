// Spec 052 FR-979: automatic flags from the built-in catalogue for factions that have none. Pure: normalized exact
// matches against faction names/aliases and catalogue names/aliases; a tie between two flags leaves the faction alone.
import { FLAG_CATALOGUE_ALIASES } from './flag-aliases';

export interface AutoFlagCatalogueEntry {
  readonly id: string;
  readonly group: string;
  readonly name: string;
  readonly alias?: string | readonly string[];
  readonly aliases?: readonly string[];
}

export interface AutoFlagFaction {
  readonly id: string;
  readonly name: string;
  /** Existing alias or aliases of the faction (for example a historical short name). */
  readonly alias?: string | readonly string[];
  readonly aliases?: readonly string[];
  /** Any already-set flag value (id, slot or hasFlag) keeps the faction untouched. */
  readonly flag?: unknown;
  readonly flagId?: unknown;
  readonly slotId?: unknown;
  readonly slot?: unknown;
  readonly hasFlag?: boolean;
}

export interface AutoFlagMatch {
  readonly factionId: string;
  readonly flagId: string;
}

export interface AutoFlagOptions {
  /** Map year, when known: only a map of the historical era gets the 1815 catalogue instead of current countries. */
  readonly year?: number;
  /** True only when the map is known to be of the historical catalogue's era. */
  readonly historical?: boolean;
}

const WORLD_GROUP = 'world';
const HISTORICAL_GROUP = '1815';
const HISTORICAL_YEAR = 1815;
/** "That era" around 1815 (Restoration, Congress of Vienna). */
const HISTORICAL_RADIUS = 25;

/**
 * Spec 052 FR-979, FR-990: whether a map of this year is close enough to 1815 for the historical catalogue.
 * Exported as the one era rule: library historical maps outside it receive no flags at all (never modern ones).
 */
export function isHistoricalFlagYear(year: number | undefined): boolean {
  return year !== undefined && Number.isFinite(year) && Math.abs(year - HISTORICAL_YEAR) <= HISTORICAL_RADIUS;
}
/** Labels that are also states, provinces or departments of current countries in the real library maps. */
const DOUBTFUL_LABELS: ReadonlySet<string> = new Set([
  'barbados',
  'belice',
  'georgia',
  'granada',
  'guatemala',
  'irak',
  'liechtenstein',
  'luxemburgo',
  'luxembourg',
  'mexico',
  'niger',
  'panama',
  'san marino',
  'singapur',
  'tunez',
  'yibuti',
]);
/** Bare labels that belong to two different catalogue countries at once: never a flag on their own. */
const NEVER_MATCH_LABELS: ReadonlySet<string> = new Set(['congo']);

/** Lower case, no accents and single spaces: the exact-match key. */
export function normalizeFlagName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function labelsOf(entry: { readonly name?: string; readonly alias?: string | readonly string[]; readonly aliases?: readonly string[] }): string[] {
  const raw: string[] = [];
  if (typeof entry.name === 'string') raw.push(entry.name);
  for (const field of [entry.alias, entry.aliases]) {
    if (typeof field === 'string') raw.push(field);
    else if (Array.isArray(field)) for (const item of field) if (typeof item === 'string') raw.push(item);
  }
  return raw.map(normalizeFlagName).filter((label) => label !== '');
}

function hasFlag(faction: AutoFlagFaction): boolean {
  if (faction.hasFlag === true) return true;
  for (const value of [faction.flag, faction.flagId, faction.slotId, faction.slot]) {
    if (value !== undefined && value !== null && value !== '') return true;
  }
  return false;
}

function groupOf(options: AutoFlagOptions): string {
  if (options.historical === true) return HISTORICAL_GROUP;
  if (isHistoricalFlagYear(options.year)) return HISTORICAL_GROUP;
  return WORLD_GROUP;
}

interface ResolvedLabels {
  readonly ids: ReadonlySet<string>;
  /** Some matching label is also a region name of current countries. */
  readonly doubtful: boolean;
}

function resolvedLabelsOf(labels: readonly string[], byLabel: ReadonlyMap<string, ReadonlySet<string>>): ResolvedLabels {
  const ids = new Set<string>();
  let doubtful = false;
  for (const label of labels) {
    if (NEVER_MATCH_LABELS.has(label)) continue;
    const candidates = byLabel.get(label);
    if (candidates === undefined) continue;
    if (DOUBTFUL_LABELS.has(label)) doubtful = true;
    for (const id of candidates) ids.add(id);
  }
  return { ids, doubtful };
}

/**
 * FR-979: chooses a catalogue flag for every faction without one (`flag`, `flagId` or `hasFlag` already set are never
 * touched). Names and aliases are compared exactly after normalization; multiple candidate flags for one faction mean no
 * flag is assigned. Bare `Congo` never matches (two countries). A name that is also a region in the library maps only gets
 * its flag when at least half of the other factions clearly match catalogue countries. Current countries (`group: 'world'`)
 * by default; the historical catalogue only for a map of that era.
 */
export function autoAssignFlags(
  factions: readonly AutoFlagFaction[],
  catalogue: readonly AutoFlagCatalogueEntry[],
  options: AutoFlagOptions = {},
): AutoFlagMatch[] {
  const group = groupOf(options);
  const byLabel = new Map<string, Set<string>>();
  for (const entry of catalogue) {
    if (entry.group !== group) continue;
    const labels = new Set(
      [...labelsOf(entry), ...(FLAG_CATALOGUE_ALIASES[entry.id] ?? []).map(normalizeFlagName).filter((label) => label !== '')].filter(
        (label) => !NEVER_MATCH_LABELS.has(label),
      ),
    );
    for (const label of labels) {
      const ids = byLabel.get(label);
      if (ids === undefined) byLabel.set(label, new Set([entry.id]));
      else ids.add(entry.id);
    }
  }
  const resolved = factions.map((faction) => resolvedLabelsOf(labelsOf(faction), byLabel));
  const unambiguous = resolved.map((entry) => entry.ids.size === 1 && !entry.doubtful);
  const matches: AutoFlagMatch[] = [];
  for (const [index, faction] of factions.entries()) {
    if (hasFlag(faction)) continue;
    const current = resolved[index]!;
    if (current.ids.size !== 1) continue;
    if (current.doubtful) {
      const others = factions.length - 1;
      if (others === 0) continue;
      let clear = 0;
      for (let other = 0; other < factions.length; other++) {
        if (other !== index && unambiguous[other]) clear++;
      }
      // A doubtful name (also a region) needs at least half of the other factions to be clear current countries.
      if (clear * 2 < others) continue;
    }
    matches.push({ factionId: faction.id, flagId: [...current.ids][0]! });
  }
  return matches;
}
