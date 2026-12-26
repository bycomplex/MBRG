// Framing boxes of a state for the pin helpers: from `factionBoxes` with one label aspect for every faction. Test helper only.
import type { EntryIndex } from '../../src/core/entries';
import { factionBoxes } from '../../src/core/label-layout';
import type { FactionBoxes } from '../../src/core/label-layout';
import { LABEL_PARAMS } from '../../src/core/label-params';
import { buildPieceIndex } from '../../src/core/regions';

export type BoxSource = { readonly aspect: number };

/** `{ aspect }`: factionBoxes with that label aspect for every living faction. */
export function framePinsAspects(index: EntryIndex, table: ArrayLike<number>, factions: ReadonlyMap<number, number>, source: BoxSource): FactionBoxes {
  const pieces = buildPieceIndex(index);
  const aspects = new Map([...factions.values()].map((f) => [f, source.aspect] as [number, number]));
  return factionBoxes(pieces, table, aspects, LABEL_PARAMS);
}
