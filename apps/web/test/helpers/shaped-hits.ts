// Dev-map setup with measured text aspects for label-centred tests.
import { getRounds, getState, ownerOf, totalRounds } from '@mbrg/sim';
import { buildEntryIndex, factionIndexOf, ownerTable } from '../../src/core/entries';
import type { EntryIndex } from '../../src/core/entries';
import { labelTexts } from '../../src/core/label-input';
import type { LabelTexts } from '../../src/core/label-input';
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
import { MEASURED_ASPECTS } from './measured-aspects';

const REAL: SimPort = { totalRounds, getState, getRounds, ownerOf };

export interface MeasuredRun {
  index: EntryIndex;
  p: PieceIndex;
  texts: LabelTexts;
  factionAspects: Map<number, number>;
  territoryAspects: number[];
  rounds: number;
  tables: Uint16Array[];
  factions: { boxes: FactionBoxes }[];
}

export async function loadIndex(): Promise<{ index: EntryIndex; p: PieceIndex }> {
  const decoded = await decodeIdPng(devPngBytes(), inflateStream);
  if (!decoded.ok) throw new Error('png');
  const index = buildEntryIndex(DEV_MAP, decoded.value.width, decoded.value.height, decoded.value.values);
  return { index, p: buildPieceIndex(index) };
}

export function aspectsOf(index: EntryIndex): { texts: LabelTexts; factionAspects: Map<number, number>; territoryAspects: number[] } {
  const texts = labelTexts(DEV_MAP, DEV_PRESENTATION, factionIndexOf(DEV_MAP));
  const factionAspects = new Map<number, number>();
  for (const [f, name] of texts.factions) factionAspects.set(f, MEASURED_ASPECTS[name]!);
  const territoryAspects: number[] = [];
  for (let e = 0; e < index.fills.length; e++) {
    const name = texts.territories[e];
    territoryAspects.push(index.fills[e] === 'land' && name !== undefined ? MEASURED_ASPECTS[name]! : 0);
  }
  return { texts, factionAspects, territoryAspects };
}

/** Owner table of every round 0..T of a seed. */
export function tablesOf(index: EntryIndex, seed: number): Uint16Array[] {
  const factionIndex = factionIndexOf(DEV_MAP);
  const total = totalRounds(DEV_MAP);
  if (!total.ok) throw new Error('rounds');
  const tables: Uint16Array[] = [];
  for (let round = 0; round <= total.value; round++) {
    const scene = sceneAt(DEV_MAP, DEV_PRESENTATION, seed, round, REAL);
    if (!scene.ok) throw new Error('scene');
    tables.push(ownerTable(index, scene.value.owners, factionIndex));
  }
  return tables;
}

export async function measuredRun(): Promise<MeasuredRun> {
  const { index, p } = await loadIndex();
  const a = aspectsOf(index);
  const tables = tablesOf(index, 1);
  const factions = tables.map((t) => ({ boxes: factionBoxes(p, t, a.factionAspects, LABEL_PARAMS) }));
  return { index, p, ...a, rounds: tables.length - 1, tables, factions };
}
