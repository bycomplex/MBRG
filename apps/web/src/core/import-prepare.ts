// Spec 052 FR-959, FR-960: the prepare step's pure model. `prepareState` turns the worker's prepared map into a
// self-contained state (its factions, unit assignments and territory names written into the curation's own layers);
// edits and their rules then run locally without reading the source again. Checks for `sea-with-faction`, duplicate
// faction names and colours, the faction counts and the other rules that stop a conversion.
import { isValidColor, isValidName, shortNameProblems } from '@mbrg/shared';
import { MAX_FACTIONS, type CurationStageError, type FactionEntry, type SeaEntry, type UnitEntry } from '@mbrg/build-map/importer';
import { distinctFactionColors } from './colors';
import { cleanFaction, cleanSea, type ImportState } from './import-curation';
import type { PreparedMap, PreparedTerritory } from './import-messages';

/** FR-960: the faction rules the browser checks itself, before and during the prepare step. */
export type BrowserPrepareError =
  | { kind: 'duplicate-faction-name'; name: string; factions: string[] }
  | { kind: 'duplicate-color'; color: string; factions: string[] }
  | { kind: 'too-few-factions'; count: number };

/** Everything that stops a conversion from the prepare step: the importer's curation-stage errors plus the browser rules. */
export type PrepareError = CurationStageError | BrowserPrepareError;

/** FR-599: a territory or faction key is 1 to 256 code units. */
const MAX_KEY_LENGTH = 256;
const isKeyLength = (key: string): boolean => key.length >= 1 && key.length <= MAX_KEY_LENGTH;
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function copyUnits(units: Record<string, UnitEntry>): Record<string, UnitEntry> {
  return Object.fromEntries(Object.entries(units).map(([key, entry]) => [key, { ...entry }]));
}

/**
 * FR-959: makes a prepared map editable in the state. Every faction the importer derived (including the ones named by
 * `factionBy`) is listed in `factions`; every land territory's faction is written on its units; and every territory name
 * is written in `territoryNames`, so later checks and exports need no source. `prepared` must be the worker's answer for
 * this state. Pure: the input state and prepared map are not changed.
 */
export function prepareState(state: ImportState, prepared: PreparedMap): ImportState {
  const listed = new Set(state.factions.map((entry) => entry.key));
  const factions: FactionEntry[] = state.factions.map(cleanFaction);
  for (const faction of prepared.factions) {
    if (listed.has(faction.key)) continue;
    listed.add(faction.key);
    factions.push({ key: faction.key, name: faction.name, ...(faction.color === undefined ? {} : { color: faction.color }) });
  }

  const units = copyUnits(state.units);
  const territoryNames = Object.fromEntries(Object.entries(state.territoryNames));
  for (const territory of prepared.territories) {
    if (territory.name !== undefined && !Object.hasOwn(territoryNames, territory.key)) territoryNames[territory.key] = territory.name;
    if (territory.type !== 'land' || territory.faction === undefined) continue;
    for (const unitKey of territory.units) {
      units[unitKey] = { ...(units[unitKey] ?? {}), faction: territory.faction };
    }
  }
  return { ...state, ...(prepared.exclude === undefined ? {} : { exclude: [...prepared.exclude] }), units, territoryNames, factions };
}

/** FR-959 (2): assigns a faction to every land territory of `territories`; a sea territory is left alone (FR-960). */
export function assignFactions(
  state: ImportState,
  territories: readonly Pick<PreparedTerritory, 'type' | 'units'>[],
  factionKey: string,
): ImportState {
  const units = copyUnits(state.units);
  for (const territory of territories) {
    if (territory.type !== 'land') continue;
    for (const unitKey of territory.units) {
      const entry = units[unitKey];
      if (entry?.kind === 'sea') continue;
      units[unitKey] = { ...(entry ?? {}), faction: factionKey };
    }
  }
  return { ...state, units };
}

/** FR-959 (2): the next free internal key for a newly created faction: `f1`, `f2`, ... */
export function nextFactionKey(state: Pick<ImportState, 'factions' | 'units'>): string {
  const used = new Set(state.factions.map((entry) => entry.key));
  for (const entry of Object.values(state.units)) if (entry.faction !== undefined) used.add(entry.faction);
  let n = 1;
  while (used.has(`f${n}`)) n++;
  return `f${n}`;
}

/** A faction without the names that belonged to its old one: the new name is shown in both languages (FR-989). */
function withoutOtherNames(entry: FactionEntry): FactionEntry {
  const { shortName: _, nameEn: __, shortNameEn: ___, ...rest } = entry;
  return rest;
}

/** FR-989: a name the user writes wins: any short name or English name equal to it is removed. */
const freeingName = (factions: readonly FactionEntry[], name: string): FactionEntry[] =>
  factions.map((entry) => {
    if (entry.shortName !== name && entry.nameEn !== name && entry.shortNameEn !== name) return entry;
    const out = { ...entry };
    for (const field of ['shortName', 'nameEn', 'shortNameEn'] as const) if (out[field] === name) delete out[field];
    // The English short label goes with its English name: it would otherwise label the original one.
    if (entry.nameEn === name) delete out.shortNameEn;
    return out;
  });

/** FR-959 (2): adds a newly created faction with a free key; returns the new state and the key it got. */
export function addFaction(state: ImportState, name: string, color?: string): { state: ImportState; key: string } {
  const key = nextFactionKey(state);
  const entry: FactionEntry = { key, name, ...(color === undefined ? {} : { color }) };
  return { state: { ...state, factions: [...freeingName(state.factions, name), entry] }, key };
}

/**
 * FR-959 (3): renames a faction; a derived faction not yet listed is added to `factions`. A new name removes the faction's
 * short name, which would no longer belong to it (FR-989).
 */
export function renameFaction(state: ImportState, key: string, name: string, force = false): ImportState {
  if (!state.factions.some((entry) => entry.key === key)) {
    return { ...state, factions: [...freeingName(state.factions, name), { key, name }] };
  }
  const renamed = state.factions.map((entry) => {
    if (entry.key !== key || (!force && entry.name === name)) return entry;
    return { ...withoutOtherNames(entry), name };
  });
  return { ...state, factions: freeingName(renamed, name) };
}

/** FR-959 (4): sets or clears (with `undefined`) the colour of a listed faction. */
export function setFactionColor(state: ImportState, key: string, color: string | undefined): ImportState {
  return {
    ...state,
    factions: state.factions.map((entry) => {
      if (entry.key !== key) return entry;
      if (color === undefined) {
        const { color: _, ...rest } = entry;
        return rest;
      }
      return { ...entry, color };
    }),
  };
}

/**
 * FR-959 (2): deletes a listed faction that no unit still names. A faction with territories is not removed (returns
 * the same state): assign its territories to another faction first.
 */
export function removeFaction(state: ImportState, key: string): ImportState {
  if (!state.factions.some((entry) => entry.key === key)) return state;
  if (Object.values(state.units).some((entry) => entry.faction === key)) return state;
  return { ...state, factions: state.factions.filter((entry) => entry.key !== key) };
}

/** FR-959 (3): sets or clears (with `undefined`) the curated name of a territory. */
export function setTerritoryName(state: ImportState, territoryKey: string, name: string | undefined, force = false): ImportState {
  const entries: [string, string][] = [];
  let found = false;
  for (const [key, value] of Object.entries(state.territoryNames)) {
    if (key !== territoryKey) {
      entries.push([key, value]);
      continue;
    }
    found = true;
    if (name !== undefined) entries.push([key, name]);
  }
  if (!found && name !== undefined) entries.push([territoryKey, name]);
  const next = { ...state, territoryNames: Object.fromEntries(entries) };
  if (state.territoryNamesEn === undefined || (!force && state.territoryNames[territoryKey] === name)) return next;
  // A name written by hand is shown in both languages.
  return { ...next, territoryNamesEn: Object.fromEntries(Object.entries(state.territoryNamesEn).filter(([key]) => key !== territoryKey)) };
}

/** FR-959: adds a sea zone seed. */
export function addSea(state: ImportState, sea: SeaEntry): ImportState {
  return { ...state, seas: [...state.seas, cleanSea(sea)] };
}

/** FR-959: removes one sea seed by position; an index outside the list changes nothing. */
export function removeSea(state: ImportState, index: number): ImportState {
  if (!Number.isInteger(index) || index < 0 || index >= state.seas.length) return state;
  return { ...state, seas: state.seas.filter((_, i) => i !== index).map((sea) => ({ ...sea })) };
}

/** FR-959: changes the name or coordinates of one sea seed; an index outside the list changes nothing. */
export function updateSea(state: ImportState, index: number, change: Partial<SeaEntry>, force = false): ImportState {
  if (!Number.isInteger(index) || index < 0 || index >= state.seas.length) return state;
  const seas = state.seas.map((sea, i) => {
    if (i !== index) return { ...sea };
    const next = { ...sea, ...change };
    if (force || (Object.hasOwn(change, 'name') && next.name !== sea.name)) delete next.nameEn;
    return next;
  });
  return { ...state, seas };
}

/** FR-959 (4): gives every faction, in faction order, a distinct colour from the viewer palette. */
export function autoAssignColors(state: ImportState): ImportState {
  const colors = distinctFactionColors(state.factions.length);
  return { ...state, factions: state.factions.map((entry, i) => ({ ...entry, color: colors[i]! })) };
}

function duplicateErrors(factions: readonly FactionEntry[]): BrowserPrepareError[] {
  const byName = new Map<string, string[]>();
  const byColor = new Map<string, string[]>();
  for (const faction of factions) {
    if (isValidName(faction.name)) byName.set(faction.name, [...(byName.get(faction.name) ?? []), faction.key]);
    if (faction.color !== undefined && isValidColor(faction.color)) byColor.set(faction.color, [...(byColor.get(faction.color) ?? []), faction.key]);
  }
  const out: BrowserPrepareError[] = [];
  for (const [name, keys] of byName) if (keys.length > 1) out.push({ kind: 'duplicate-faction-name', name, factions: keys });
  for (const [color, keys] of byColor) if (keys.length > 1) out.push({ kind: 'duplicate-color', color, factions: keys });
  return out;
}

const KIND_ORDER: readonly string[] = [
  'invalid-curation',
  'missing-unit-key',
  'invalid-unit-key',
  'conflicting-unit-property',
  'unknown-unit',
  'empty-selection',
  'invalid-name',
  'invalid-color',
  'invalid-key',
  'duplicate-faction-key',
  'duplicate-faction-name',
  'duplicate-color',
  'sea-with-faction',
  'missing-group-value',
  'mixed-territory-kind',
  'conflicting-group-name',
  'missing-territory-name',
  'missing-faction',
  'split-territory-faction',
  'missing-faction-name',
  'faction-without-territory',
  'too-few-factions',
  'too-many-factions',
];
const rankOf = (kind: string): number => {
  const at = KIND_ORDER.indexOf(kind);
  return at < 0 ? KIND_ORDER.length : at;
};
const errorKey = (error: PrepareError): string => {
  const record = error as unknown as Record<string, unknown>;
  const fields = Object.keys(record)
    .filter((key) => key !== 'kind')
    .sort()
    .map((key) => [key, record[key]]);
  return JSON.stringify([error.kind, fields]);
};

/** Prepared error kinds the browser recomputes from the state, so its own answer stays authoritative after local edits. */
const RECOMPUTED = new Set([
  'invalid-name',
  'invalid-color',
  'duplicate-faction-key',
  'sea-with-faction',
  'missing-faction',
  'split-territory-faction',
  'faction-without-territory',
  'too-many-factions',
]);

function localErrors(state: ImportState, prepared: PreparedMap, out: PrepareError[]): void {
  // Faction keys, names and colours from the state (the curated layer).
  const shownKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  state.factions.forEach((faction, index) => {
    if (!isKeyLength(faction.key)) out.push({ kind: 'invalid-key', faction: faction.key });
    if (shownKeys.has(faction.key)) duplicateKeys.add(faction.key);
    else shownKeys.add(faction.key);
    if (!isValidName(faction.name)) out.push({ kind: 'invalid-name', path: `factions[${index}].name` });
    if (faction.color !== undefined && !isValidColor(faction.color)) out.push({ kind: 'invalid-color', path: `factions[${index}].color` });
  });
  for (const key of duplicateKeys) out.push({ kind: 'duplicate-faction-key', faction: key });
  // FR-989: a short name that is no name, or draws another faction's label (only a loaded curation file brings one).
  for (const { position } of shortNameProblems(state.factions)) out.push({ kind: 'invalid-name', path: `factions[${position}].shortName` });

  // Names and keys of the per-unit layer, curated territory names and sea names.
  for (const [unitKey, entry] of Object.entries(state.units)) {
    if (entry.name !== undefined && !isValidName(entry.name)) out.push({ kind: 'invalid-name', path: `units.${unitKey}.name` });
    if (entry.territory !== undefined && !isKeyLength(entry.territory)) out.push({ kind: 'invalid-key', territory: entry.territory });
    if (entry.faction !== undefined && !isKeyLength(entry.faction)) out.push({ kind: 'invalid-key', faction: entry.faction });
  }
  for (const [key, name] of Object.entries(state.territoryNames)) {
    if (!isKeyLength(key)) out.push({ kind: 'invalid-key', territory: key });
    if (!isValidName(name)) out.push({ kind: 'invalid-name', path: `territoryNames.${key}` });
  }
  state.seas.forEach((sea, index) => {
    if (!isValidName(sea.name)) out.push({ kind: 'invalid-name', path: `seas[${index}].name` });
  });

  // FR-960: a sea unit may not name a faction.
  const unitKeys = Object.keys(state.units).sort(compareCodeUnits);
  for (const unitKey of unitKeys) {
    const entry = state.units[unitKey]!;
    if (entry.kind === 'sea' && entry.faction !== undefined) out.push({ kind: 'sea-with-faction', unit: unitKey });
  }

  // FR-960: the land territories' factions and the counts.
  const used = new Set<string>();
  const preparedSplits = new Map<string, PrepareError>();
  for (const error of prepared.errors) if (error.kind === 'split-territory-faction') preparedSplits.set(error.territory, error);
  for (const territory of prepared.territories) {
    if (territory.type !== 'land') continue;
    const anyExplicit = territory.units.some((unitKey) => state.units[unitKey]?.faction !== undefined);
    const preparedSplit = anyExplicit ? undefined : preparedSplits.get(territory.key);
    if (preparedSplit !== undefined) {
      // The rule split the territory's units; their missing factions are not a second error.
      out.push(preparedSplit);
      continue;
    }
    const keys = new Set<string>();
    for (const unitKey of territory.units) {
      const entry = state.units[unitKey];
      if (entry?.kind === 'sea') continue;
      const faction = entry?.faction ?? (anyExplicit ? undefined : territory.faction);
      if (faction === undefined) out.push({ kind: 'missing-faction', unit: unitKey });
      else keys.add(faction);
    }
    if (keys.size > 1) {
      out.push({ kind: 'split-territory-faction', territory: territory.key, factions: [...keys].sort(compareCodeUnits) });
    } else if (keys.size === 1) {
      used.add([...keys][0]!);
    }
  }

  // Duplicate faction names and colours are always rejected (duplicate territory names are allowed).
  out.push(...duplicateErrors(state.factions));
  for (const faction of [...state.factions].sort((a, b) => compareCodeUnits(a.key, b.key))) {
    if (!used.has(faction.key)) out.push({ kind: 'faction-without-territory', faction: faction.key });
  }
  const factionCount = new Set([...state.factions.map((faction) => faction.key), ...used]).size;
  if (used.size < 2) out.push({ kind: 'too-few-factions', count: used.size });
  if (factionCount > MAX_FACTIONS) out.push({ kind: 'too-many-factions', cap: MAX_FACTIONS, count: factionCount });
}

/**
 * FR-959, FR-960: everything that stops a conversion from the prepare step, in a deterministic order (the browser's own
 * rules and the curation stage's recomputed ones, plus the remaining errors of `prepared`). `prepared` is the worker's
 * answer for this state; call `prepareState` first so the state holds the derived factions and assignments. Pure:
 * neither input is changed.
 */
export function prepareErrors(state: ImportState, prepared: PreparedMap): PrepareError[] {
  const all: PrepareError[] = [];
  for (const error of prepared.errors) if (!RECOMPUTED.has(error.kind)) all.push(error);
  localErrors(state, prepared, all);
  const seen = new Set<string>();
  const unique: PrepareError[] = [];
  for (const error of all) {
    const key = errorKey(error);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(error);
  }
  return unique.sort((a, b) => rankOf(a.kind) - rankOf(b.kind));
}
