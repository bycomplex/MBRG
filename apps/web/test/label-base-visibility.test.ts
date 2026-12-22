// Base-zoom visibility regression (2026-12-22): every faction label visible with the old far placement at the two
// reference base zooms must still be visible after the close-placement change, except the explicit overlap list below.
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MapData, PresentationData } from '@mbrg/shared';
import { getRounds, getState, ownerOf, totalRounds } from '@mbrg/sim';
import { initialCamera } from '../src/core/camera';
import type { Camera, Viewport } from '../src/core/camera';
import { CENTRE_PARAMS } from '../src/core/centre-params';
import { detailFactor, scaledFade } from '../src/core/detail-scale';
import { buildEntryIndex, factionIndexOf, ownerTable } from '../src/core/entries';
import { applyLabelContext } from '../src/core/label-context';
import { frameOf, labelAlpha } from '../src/core/label-frame';
import type { AnyLabelDraw } from '../src/core/label-frame';
import { labelTexts } from '../src/core/label-input';
import { LABEL_PARAMS } from '../src/core/label-params';
import {
  READABLE_PARAMS,
  allCandidateTexts,
  computeFarFactionTiers,
  placeReadableFactions,
  placeReadableTerritories,
  readableRoundLabels,
  resolveFrameLabels,
} from '../src/core/label-readable';
import type { LabelTier, ReadableFactionTiers } from '../src/core/label-readable';
import { parsePackage, type PackageData } from '../src/core/package';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import { libraryRequest, readLibraryCountry } from '../src/core/map-library';
import { buildPieceIndex, mainPieces, mainRegions, regionsOf } from '../src/core/regions';
import { sceneAt } from '../src/core/scene';
import { SHAPE_PARAMS } from '../src/core/shape-params';
import { inflateStream } from '../src/ui/load';

interface RealMap {
  readonly name: string;
  readonly pkg: PackageData;
}

const LIBRARY = new URL('../public/library/', import.meta.url);
const WORLD_1815 = 'C:/Users/agarc/mbrg-import-data/out/world-1815-9';
const VPS: readonly Viewport[] = [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
];

// Justified missing labels: all keep a height-visible close tier but lose the base overlap resolution to a neighbour
// (the earlier abbreviated forms on the same axis are tried by the tier rules; these are collisions, not lost placement).
const JUSTIFIED: Readonly<Record<string, readonly string[]>> = {
  'ES 1280': ['Ciudad Real', 'Córdoba', 'Lérida', 'Lugo', 'Salamanca'],
  'FR 1280': ['Deux-Sèvres'],
  'BR 1280': ['Estado de Acre'],
  'BR 390': ['Amazonas', 'Mato Grosso'],
};

const sig = (d: AnyLabelDraw): string => {
  const f = frameOf(d);
  return `${d.text}|${f.shape}|${f.cx}|${f.cy}|${f.angle}|${f.h}|${f.w}|${f.curvature}`;
};
const tierSig = (tier: LabelTier): string =>
  sig(
    tier.frame !== undefined
      ? { text: tier.text, role: 'faction', frame: tier.frame, factor: 1, ink: [255, 255, 255], halo: [0, 0, 0] }
      : { text: tier.text, role: 'faction', box: tier.box!, factor: 1, ink: [255, 255, 255], halo: [0, 0, 0] },
  );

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

async function loadPackage(dir: string): Promise<PackageData> {
  const parsed = await parsePackage(
    {
      map: readFileSync(join(dir, 'map.json'), 'utf8'),
      presentation: readFileSync(join(dir, 'presentation.json'), 'utf8'),
      image: new Uint8Array(readFileSync(join(dir, 'ids.png'))),
    },
    inflateStream,
  );
  if (!parsed.ok) throw new Error(`package ${dir}`);
  return parsed.value;
}

const maps: RealMap[] = [];

beforeAll(async () => {
  const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
  maps.push({ name: 'argentina', pkg: await convertCountry('AR') });
  maps.push({ name: 'spain-provinces', pkg: await loadPackage(join(repoRoot, 'maps', 'spain-provinces')) });
  maps.push({ name: 'world-countries', pkg: await loadPackage(join(repoRoot, 'maps', 'world-countries')) });
  if (existsSync(WORLD_1815)) maps.push({ name: 'world-1815', pkg: await loadPackage(WORLD_1815) });
  for (const id of ['ES', 'FR', 'US', 'BR', 'IT']) maps.push({ name: id, pkg: await convertCountry(id) });
}, 300000);

/** Factions whose label is drawn at `vp` by `layout`, matched by their tier geometry rather than display abbreviation. */
function visibleNames(map: MapData, presentation: PresentationData, pkg: PackageData, layout: ReadableFactionTiers, ter: { tiers: readonly (readonly LabelTier[] | undefined)[] }, aspects: ReadonlyMap<string, number>, vp: Viewport): Set<string> {
  const index = buildEntryIndex(map, pkg.width, pkg.height, pkg.values);
  const owners = factionIndexOf(map);
  const total = totalRounds(map);
  if (!total.ok) throw new Error('rounds');
  const sc = sceneAt(map, presentation, 1, 0, { totalRounds, getState, getRounds, ownerOf });
  if (!sc.ok) throw new Error('scene');
  const table = ownerTable(index, sc.value.owners, owners);
  const texts = labelTexts(map, presentation, owners);
  const fit = initialCamera({ w: pkg.width, h: pkg.height }, vp);
  const detail = detailFactor({ w: pkg.width, h: pkg.height }, vp);
  const fade = scaledFade(LABEL_PARAMS, detail);
  const { draws } = readableRoundLabels(texts, table, layout, ter, aspects);
  const contextual = applyLabelContext(draws, { table, texts, scale: fit.scale, detail });
  const resolved = resolveFrameLabels(contextual, fit, vp, READABLE_PARAMS);
  const seen = new Set(resolved.filter((d) => labelAlpha(d as never, fit.scale, fade) > 0).map(sig));
  const names = new Set<string>();
  for (const [faction, tiers] of layout.tiers) {
    const name = texts.factions.get(faction)!;
    if (tiers.some((tier) => tier.height * fit.scale >= READABLE_PARAMS.minPx && seen.has(tierSig(tier)))) names.add(name);
  }
  return names;
}

describe('base zoom names survive the single close placement on real maps', { timeout: 300000 }, () => {
  it('lists every name visible with far placement and missing with close placement, allowed only if justified overlap', () => {
    const missingByCase: Record<string, string[]> = {};
    for (const { name, pkg } of maps) {
      const map = pkg.map as MapData;
      const presentation = pkg.presentation as PresentationData;
      const index = buildEntryIndex(map, pkg.width, pkg.height, pkg.values);
      const pieces = buildPieceIndex(index);
      const owners = factionIndexOf(map);
      const total = totalRounds(map);
      if (!total.ok) throw new Error('rounds');
      const sc = sceneAt(map, presentation, 1, 0, { totalRounds, getState, getRounds, ownerOf } as never);
      if (!sc.ok) throw new Error('scene');
      const table = ownerTable(index, sc.value.owners, owners);
      const texts = labelTexts(map, presentation, owners);
      const aspects = new Map(
        allCandidateTexts([...texts.factions.values(), ...texts.territories.filter((t): t is string => t !== undefined)]).map((n) => [n, Math.max(0.6, Array.from(n).length * 0.58)]),
      );
      const main = mainRegions(regionsOf(pieces, table));
      const ter = placeReadableTerritories(pieces, texts.territories, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS);
      const close = placeReadableFactions(pieces, table, texts.factions, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, undefined, { territories: ter, names: texts.territories, mainPieceOf: mainPieces(pieces) });
      const farTiers = new Map<number, readonly LabelTier[]>();
      for (const [faction, region] of main) {
        const factionName = texts.factions.get(faction);
        if (factionName === undefined) continue;
        farTiers.set(faction, computeFarFactionTiers(pieces, region.pieces, factionName, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS));
      }
      const far: ReadableFactionTiers = { tiers: farTiers, piecesByFaction: close.piecesByFaction };
      for (const vp of VPS) {
        const before = visibleNames(map, presentation, pkg, far, ter, aspects, vp);
        const after = visibleNames(map, presentation, pkg, close, ter, aspects, vp);
        const missing = [...before].filter((n) => !after.has(n)).sort();
        missingByCase[`${name} ${vp.width}`] = missing;
      }
    }
    for (const [key, missing] of Object.entries(missingByCase)) {
      expect(missing, key).toStrictEqual([...(JUSTIFIED[key] ?? [])].sort());
    }
  });
});
