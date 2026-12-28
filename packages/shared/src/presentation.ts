import type { ValidationError } from './errors';
import { factionOrder } from './faction-order';
import { isValidId } from './ids';
import { isValidColor, isValidName } from './names';
import { isFlagsDescriptor } from './flag-atlas';
import { PRESENTATION_KIND_ORDER } from './package-errors';
import type { PresentationError, PresentationLocation } from './package-errors';
import type { PresentationData, PresentationList } from './package-types';
import type { MapData, Result } from './types';
import { validateMap } from './validate';

/** Definitions "Object": non-null, object type, not a list. */
const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Spec 050 FR-905: a faction `flag` is an integer slot in [0, count - 1]. */
const isSlot = (v: unknown, count: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < count;

const ENTRY_FIELDS: Record<PresentationList, readonly string[]> = {
  factions: ['id', 'name', 'shortName', 'nameEn', 'shortNameEn', 'color', 'flag'],
  territories: ['id', 'name', 'nameEn'],
};

/** Structural phase, FR-95..FR-99. Errors in emission order; `blocking` per FR-92 table. */
function structuralErrors(data: Record<string, unknown>): {
  errors: PresentationError[];
  blocking: boolean;
} {
  const errors: PresentationError[] = [];
  let blocking = false;
  const block = (e: PresentationError): void => {
    errors.push(e);
    blocking = true;
  };

  // FR-89, FR-99: own keys in code-unit order.
  for (const field of Object.keys(data).sort()) {
    // Spec 052 FR-987: the value of `source` is not judged here (a viewer shows nothing for one it does not know); the server
    // refuses an unknown code on upload.
    if (field !== 'factions' && field !== 'territories' && field !== 'flags' && field !== 'source') {
      errors.push({ kind: 'presentation-unknown-field', location: { at: 'presentation' }, field });
    }
  }

  // Spec 050 FR-906: `count` is the slot bound of the factions below; undefined when absent or invalid.
  let flagCount: number | undefined;
  let hasFlags = false;
  if (Object.hasOwn(data, 'flags')) {
    hasFlags = true;
    const flags: unknown = data.flags;
    if (isFlagsDescriptor(flags)) flagCount = flags.count;
    else errors.push({ kind: 'invalid-flags' });
  }

  for (const list of ['factions', 'territories'] as const) {
    const v: unknown = Object.hasOwn(data, list) ? data[list] : undefined;
    if (!Array.isArray(v)) {
      block({ kind: 'invalid-presentation-list', list });
      continue;
    }
    const firstPositions = new Map<number, number[]>();
    for (let position = 0; position < v.length; position++) {
      const e: unknown = v[position];
      if (!isObject(e)) {
        block({ kind: 'invalid-presentation-entry', list, position });
        continue;
      }
      const rawId: unknown = Object.hasOwn(e, 'id') ? e.id : undefined;
      const idData: { id?: number } = {};
      if (isValidId(rawId)) {
        idData.id = rawId;
        const seen = firstPositions.get(rawId);
        if (seen) seen.push(position);
        else firstPositions.set(rawId, [position]);
      } else {
        block({ kind: 'invalid-presentation-id', list, position });
      }
      if (!(Object.hasOwn(e, 'name') && isValidName(e.name))) {
        errors.push({ kind: 'invalid-name', list, position, ...idData });
      }
      if (list === 'factions' && Object.hasOwn(e, 'color') && !isValidColor(e.color)) {
        errors.push({ kind: 'invalid-color', list, position, ...idData });
      }
      if (list === 'factions' && Object.hasOwn(e, 'flag')) {
        // FR-905: no descriptor -> flag-without-atlas; an invalid descriptor is reported once above, slots are not judged.
        if (!hasFlags) errors.push({ kind: 'flag-without-atlas', list, position, ...idData });
        else if (flagCount !== undefined && !isSlot(e.flag, flagCount)) {
          errors.push({ kind: 'invalid-flag', list, position, ...idData });
        }
      }
      const allowed = ENTRY_FIELDS[list];
      for (const field of Object.keys(e).sort()) {
        if (!allowed.includes(field)) {
          const location: PresentationLocation = { at: 'entry', list, position, ...idData };
          errors.push({ kind: 'presentation-unknown-field', location, field });
        }
      }
    }
    for (const [id, positions] of firstPositions) {
      if (positions.length > 1) block({ kind: 'duplicate-presentation-id', list, id, positions });
    }
  }
  return { errors, blocking };
}

/** Entries of a validated list with a valid own id, in position order (structural phase passed). */
function listEntries(data: Record<string, unknown>, list: PresentationList): Record<string, unknown>[] {
  const v = data[list] as unknown[];
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < v.length; i++) out.push(v[i] as Record<string, unknown>);
  return out;
}

/** Groups of >= 2 faction ids per equal value, in faction order of the first faction (FR-102, FR-103). */
function repeated(
  order: readonly number[],
  entries: readonly Record<string, unknown>[],
  read: (e: Record<string, unknown>) => string | undefined,
): Array<{ value: string; factions: number[] }> {
  const byId = new Map<number, string>();
  for (const e of entries) {
    const value = read(e);
    if (value !== undefined && order.includes(e.id as number)) byId.set(e.id as number, value);
  }
  const groups = new Map<string, number[]>();
  for (const id of order) {
    const value = byId.get(id);
    if (value === undefined) continue;
    const g = groups.get(value);
    if (g) g.push(id);
    else groups.set(value, [id]);
  }
  const out: Array<{ value: string; factions: number[] }> = [];
  for (const [value, factions] of groups) if (factions.length > 1) out.push({ value, factions });
  return out;
}

/** Relational phase, FR-90, FR-100..FR-103. Errors in emission order. */
function relationalErrors(map: MapData, data: Record<string, unknown>): PresentationError[] {
  const errors: PresentationError[] = [];
  const order = factionOrder(map);
  const entryIds: number[] = [];
  for (const entry of map.territories) entryIds.push(entry.id);
  const factions = listEntries(data, 'factions');
  const territories = listEntries(data, 'territories');

  for (const e of factions) {
    if (!order.includes(e.id as number)) {
      errors.push({ kind: 'unknown-presentation-id', list: 'factions', id: e.id as number });
    }
  }
  for (const e of territories) {
    if (!entryIds.includes(e.id as number)) {
      errors.push({ kind: 'unknown-presentation-id', list: 'territories', id: e.id as number });
    }
  }
  const listedFactions = new Set(factions.map((e) => e.id));
  for (const id of order) {
    if (!listedFactions.has(id)) errors.push({ kind: 'missing-presentation', list: 'factions', id });
  }
  const listedTerritories = new Set(territories.map((e) => e.id));
  for (const id of entryIds) {
    if (!listedTerritories.has(id)) {
      errors.push({ kind: 'missing-presentation', list: 'territories', id });
    }
  }
  const validName = (e: Record<string, unknown>): string | undefined =>
    Object.hasOwn(e, 'name') && isValidName(e.name) ? (e.name as string) : undefined;
  const validColor = (e: Record<string, unknown>): string | undefined =>
    Object.hasOwn(e, 'color') && isValidColor(e.color) ? (e.color as string) : undefined;
  for (const g of repeated(order, factions, validName)) {
    errors.push({ kind: 'duplicate-faction-name', name: g.value, factions: g.factions });
  }
  for (const g of repeated(order, factions, validColor)) {
    errors.push({ kind: 'duplicate-color', color: g.value, factions: g.factions });
  }
  return errors;
}

/** FR-94: stable sort by kind rank only; emission order carries the rest. */
function sortByKind(errors: readonly PresentationError[]): PresentationError[] {
  const rank = (e: PresentationError): number => PRESENTATION_KIND_ORDER.indexOf(e.kind);
  return [...errors].sort((a, b) => rank(a) - rank(b));
}

/** A faction as far as its labels go: entries of the presentation data, of a curation or of a library map. */
export interface Labelled {
  readonly name?: unknown;
  readonly shortName?: unknown;
}

/** Why the short name of the faction at `position` cannot be drawn. */
export interface ShortNameProblem {
  position: number;
  problem: 'invalid' | 'duplicate';
}

/**
 * Spec 052 FR-989: the short names that cannot be drawn, in position order. A short name follows the rules of a name and no
 * two factions may draw one label: it repeats no other short name and no other faction's name. `checkPresentation` does not
 * judge it, so that a map never stops loading over it: the server refuses such an upload and the viewer draws the full name.
 */
export function shortNameProblems(factions: readonly Labelled[]): ShortNameProblem[] {
  const shortNames = new Map<unknown, number>();
  const names = new Map<unknown, number>();
  for (const faction of factions) {
    if (Object.hasOwn(faction, 'name')) names.set(faction.name, (names.get(faction.name) ?? 0) + 1);
    if (Object.hasOwn(faction, 'shortName')) shortNames.set(faction.shortName, (shortNames.get(faction.shortName) ?? 0) + 1);
  }
  const out: ShortNameProblem[] = [];
  factions.forEach((faction, position) => {
    if (!Object.hasOwn(faction, 'shortName')) return;
    const short = faction.shortName;
    if (!isValidName(short)) {
      out.push({ position, problem: 'invalid' });
      return;
    }
    const own = Object.hasOwn(faction, 'name') && faction.name === short ? 1 : 0;
    if (shortNames.get(short)! > 1 || (names.get(short) ?? 0) > own) out.push({ position, problem: 'duplicate' });
  });
  return out;
}

/**
 * Spec 052 FR-989: what the map draws instead of a full name, keyed by that name; a name without a drawable short name is
 * absent. Keyed by name so that a territory named after a faction is drawn like the faction.
 */
export function shortNameLabels(factions: readonly Labelled[]): ReadonlyMap<string, string> {
  const unusable = new Set(shortNameProblems(factions).map((p) => p.position));
  const out = new Map<string, string>();
  factions.forEach((faction, position) => {
    if (unusable.has(position) || !Object.hasOwn(faction, 'shortName') || typeof faction.name !== 'string') return;
    out.set(faction.name, faction.shortName as string);
  });
  return out;
}

/**
 * FR-89..FR-104. Only reads its inputs; on success `value` is the same object as `data`.
 * An invalid map returns exactly the map errors (FR-91).
 */
export function checkPresentation(
  map: unknown,
  data: unknown,
): Result<PresentationData, ValidationError | PresentationError> {
  const m = validateMap(map);
  if (!m.ok) return m;
  if (!isObject(data)) return { ok: false, errors: [{ kind: 'invalid-presentation' }] };
  const structural = structuralErrors(data);
  const errors = [...structural.errors];
  // FR-93: the relational phase runs only when no blocking error was found.
  if (!structural.blocking) errors.push(...relationalErrors(m.value, data));
  if (errors.length > 0) return { ok: false, errors: sortByKind(errors) };
  return { ok: true, value: data as unknown as PresentationData };
}
