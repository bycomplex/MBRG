/**
 * Shared dev-map setup for label-centre tests: piece index and per-round faction boxes (seed 1, rounds 0..T).
 */
import { getRounds, getState, ownerOf, totalRounds } from '@mbrg/sim';
import { buildEntryIndex, factionIndexOf, ownerTable } from '../../src/core/entries';
import type { EntryIndex } from '../../src/core/entries';
import { factionBoxes } from '../../src/core/label-layout';
import type { FactionBoxes } from '../../src/core/label-layout';
import { LABEL_PARAMS } from '../../src/core/label-params';
import { decodeIdPng } from '../../src/core/png';
import { buildPieceIndex } from '../../src/core/regions';
import type { PieceIndex } from '../../src/core/regions';
import { sceneAt } from '../../src/core/scene';
import type { SimPort } from '../../src/core/scene';
import { inflateStream } from '../../src/ui/load';
import { DEV_MAP, DEV_PRESENTATION, devPngBytes } from './dev-map';

export const DEV_FACTION_ASPECT = 4;
export const DEV_TERRITORY_ASPECT = 3;
export const DEV_SEED = 1;
const REAL: SimPort = { totalRounds, getState, getRounds, ownerOf };

export interface DevRun {
  index: EntryIndex;
  p: PieceIndex;
  factionAspects: Map<number, number>;
  territoryAspects: number[];
  rounds: number;
  tables: Uint16Array[];
  factions: { boxes: FactionBoxes }[];
}

export async function devRun(): Promise<DevRun> {
  const decoded = await decodeIdPng(devPngBytes(), inflateStream);
  if (!decoded.ok) throw new Error('png');
  const index = buildEntryIndex(DEV_MAP, decoded.value.width, decoded.value.height, decoded.value.values);
  const p = buildPieceIndex(index);
  const factionIndex = factionIndexOf(DEV_MAP);
  const factionAspects = new Map<number, number>([...factionIndex.values()].map((f) => [f, DEV_FACTION_ASPECT]));
  const territoryAspects: number[] = [];
  for (let e = 0; e < index.fills.length; e++) territoryAspects.push(index.fills[e] === 'land' ? DEV_TERRITORY_ASPECT : 0);
  const total = totalRounds(DEV_MAP);
  if (!total.ok) throw new Error('rounds');
  const tables: Uint16Array[] = [];
  for (let round = 0; round <= total.value; round++) {
    const scene = sceneAt(DEV_MAP, DEV_PRESENTATION, DEV_SEED, round, REAL);
    if (!scene.ok) throw new Error('scene');
    tables.push(ownerTable(index, scene.value.owners, factionIndex));
  }
  const factions = tables.map((owners) => ({ boxes: factionBoxes(p, owners, factionAspects, LABEL_PARAMS) }));
  return { index, p, factionAspects, territoryAspects, rounds: total.value, tables, factions };
}
