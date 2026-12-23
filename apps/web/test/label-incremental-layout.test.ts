// Incremental faction layout (viewer round steps reuse the previous layout) must equal a layout from scratch,
// including when a far-fallback faction grows (Argentina seed 2 grows Chaco across rounds 5..9; its previous far
// tiers cannot be reused without checking that its pieces still match).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MapData, PresentationData } from '@mbrg/shared';
import { getRounds, getState, ownerOf, totalRounds } from '@mbrg/sim';
import { CENTRE_PARAMS } from '../src/core/centre-params';
import { buildEntryIndex, factionIndexOf, ownerTable } from '../src/core/entries';
import { labelTexts } from '../src/core/label-input';
import { LABEL_PARAMS } from '../src/core/label-params';
import { allCandidateTexts, placeReadableFactions, placeReadableTerritories } from '../src/core/label-readable';
import { parsePackage, type PackageData } from '../src/core/package';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import { libraryRequest, readLibraryCountry } from '../src/core/map-library';
import { buildPieceIndex, mainPieces } from '../src/core/regions';
import { sceneAt } from '../src/core/scene';
import { SHAPE_PARAMS } from '../src/core/shape-params';
import { inflateStream } from '../src/ui/load';

const LIBRARY = new URL('../public/library/', import.meta.url);
const WIDTHS = (
  JSON.parse(readFileSync(new URL('./fixtures/noto-sans-600-widths.json', import.meta.url), 'utf8')) as {
    readonly widths: Readonly<Record<string, number>>;
  }
).widths;
const aspectOfText = (name: string): number => WIDTHS[name] ?? Math.max(0.6, Array.from(name).length * 0.58);

async function convertCountry(id: string): Promise<PackageData> {
  const bytes = new Uint8Array(readFileSync(new URL(`countries/${id}.json`, LIBRARY)));
  const parsed = readLibraryCountry(bytes);
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  const request = libraryRequest(parsed.value, { name: id, grouping: 'zones' });
  let done: JobResults['convert'] | undefined;
  await runJob(request as Extract<JobRequest, { job: 'convert' }>, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined || !done.ok) throw new Error(`${id}: convert failed`);
  const files = done.package.files;
  const pkg = await parsePackage(
    { map: new TextDecoder().decode(files['map.json']), presentation: new TextDecoder().decode(files['presentation.json']), image: files['ids.png'] },
    inflateStream,
  );
  if (!pkg.ok) throw new Error(`${id}: package failed`);
  return pkg.value;
}

describe('incremental faction layout equals from scratch', { timeout: 120000 }, () => {
  it('Argentina seed 2 rounds 0..12: every faction keeps the same tiers after round steps and annexations', async () => {
    const pkg = await convertCountry('AR');
    const map = pkg.map as MapData;
    const presentation = pkg.presentation as PresentationData;
    const index = buildEntryIndex(map, pkg.width, pkg.height, pkg.values);
    const pieces = buildPieceIndex(index);
    const owners = factionIndexOf(map);
    const total = totalRounds(map);
    if (!total.ok) throw new Error('rounds');
    const texts = labelTexts(map, presentation, owners);
    const aspects = new Map(
      allCandidateTexts([...texts.factions.values(), ...texts.territories.filter((t): t is string => t !== undefined)]).map((n) => [n, aspectOfText(n)]),
    );
    const territories = placeReadableTerritories(pieces, texts.territories, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS);
    const territoryReuse = { territories, names: texts.territories, mainPieceOf: mainPieces(pieces) };
    let incremental: ReturnType<typeof placeReadableFactions> | undefined;
    const rounds = Math.min(12, total.value);
    for (let round = 0; round <= rounds; round++) {
      const sc = sceneAt(map, presentation, 2, round, { totalRounds, getState, getRounds, ownerOf });
      if (!sc.ok) throw new Error(`scene ${round}`);
      const table = ownerTable(index, sc.value.owners, owners);
      const fresh = placeReadableFactions(pieces, table, texts.factions, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, undefined, territoryReuse);
      const next = placeReadableFactions(pieces, table, texts.factions, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, incremental, territoryReuse);
      const ids = [...new Set([...fresh.tiers.keys(), ...next.tiers.keys()])].sort((a, b) => a - b);
      for (const id of ids) {
        const name = texts.factions.get(id) ?? String(id);
        expect(next.tiers.get(id), `${name} round ${round}`).toStrictEqual(fresh.tiers.get(id));
      }
      expect(next.fallback ?? new Set<number>(), `fallback round ${round}`).toStrictEqual(fresh.fallback ?? new Set<number>());
      incremental = next;
    }
  });
});
