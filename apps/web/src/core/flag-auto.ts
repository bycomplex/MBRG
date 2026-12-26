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
  if (options.year !== undefined && Number.isFinite(options.year) && Math.abs(options.year - HISTORICAL_YEAR) <= HISTORICAL_RADIUS) {
    return HISTORICAL_GROUP;
  }
  return WORLD_GROUP;
}

/**
 * FR-979: chooses a catalogue flag for every faction without one (`flag`, `flagId` or `hasFlag` already set are never
 * touched). Names and aliases are compared exactly after normalization; multiple candidate flags for one faction mean no
 * flag is assigned. Current countries (`group: 'world'`) by default; the historical catalogue only for a map of that era.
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
    const labels = new Set([...labelsOf(entry), ...(FLAG_CATALOGUE_ALIASES[entry.id] ?? []).map(normalizeFlagName).filter((label) => label !== '')]);
    for (const label of labels) {
      const ids = byLabel.get(label);
      if (ids === undefined) byLabel.set(label, new Set([entry.id]));
      else ids.add(entry.id);
    }
  }
  const matches: AutoFlagMatch[] = [];
  for (const faction of factions) {
    if (hasFlag(faction)) continue;
    const candidates = new Set<string>();
    for (const label of labelsOf(faction)) {
      for (const id of byLabel.get(label) ?? []) candidates.add(id);
    }
    if (candidates.size === 1) matches.push({ factionId: faction.id, flagId: [...candidates][0]! });
  }
  return matches;
}
