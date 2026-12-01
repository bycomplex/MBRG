// Spec 044 (capture time on maps with thousands of territories): a capture draws faction names only, so it lays out the territory
// labels it can draw and no others (FR-776..FR-779), and what it draws is exactly what the whole layout would draw. Real maps:
// dev, spain-provinces and world-countries, each at a round with conquered land (subordinate territories).
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MapData, PresentationData } from '@mbrg/shared';
import { getRounds, getState, ownerOf, totalRounds } from '@mbrg/sim';
import type { Camera, Viewport } from '../src/core/camera';
import { CENTRE_PARAMS } from '../src/core/centre-params';
import { detailFactor } from '../src/core/detail-scale';
import { buildEntryIndex, factionIndexOf, ownerTable } from '../src/core/entries';
import { applyLabelContext, captureTerritoryScope, isSubordinateTerritory } from '../src/core/label-context';
import { labelTexts } from '../src/core/label-input';
import type { LabelTexts } from '../src/core/label-input';
import { LABEL_PARAMS } from '../src/core/label-params';
import {
  READABLE_PARAMS,
  allCandidateTexts,
  layoutScopeOf,
  placeReadableFactions,
  placeReadableTerritories,
  readableRoundLabels,
  resolveFrameLabels,
} from '../src/core/label-readable';
import type { LayoutScope } from '../src/core/label-readable';
import { parsePackage } from '../src/core/package';
import { buildPieceIndex, mainPieces } from '../src/core/regions';
import type { PieceIndex } from '../src/core/regions';
import { sceneAt } from '../src/core/scene';
import { SHAPE_PARAMS } from '../src/core/shape-params';
import { inflateStream } from '../src/ui/load';

interface World {
  readonly name: string;
  readonly pieces: PieceIndex;
  readonly table: Uint16Array;
  readonly texts: LabelTexts;
  readonly mainPieceOf: Int32Array;
  readonly width: number;
  readonly height: number;
  readonly focus: { x: number; y: number };
  /** The faction owning the territory under `focus`: the absorber a round capture would pin. */
  readonly owner: number;
}

const MAPS: readonly { name: string; seed: number; round: number }[] = [
  { name: 'dev', seed: 10, round: 2 },
  { name: 'spain-provinces', seed: 10, round: 20 },
  { name: 'world-countries', seed: 10, round: 100 },
];

const worlds: World[] = [];
// The aspect of a text is a pure function of it (as in 040's test), so a map with fewer texts agrees with the full one on every shared text.
const aspectOfText = (n: string): number => Math.max(0.6, Array.from(n).length * 0.58);
const aspectsOf = (names: Iterable<string>): Map<string, number> => new Map(allCandidateTexts(names).map((n) => [n, aspectOfText(n)]));
const viewport: Viewport = { width: 1600, height: 900 };

beforeAll(async () => {
  for (const spec of MAPS) {
    const dir = fileURLToPath(new URL(`../../../maps/${spec.name}`, import.meta.url));
    const parsed = await parsePackage(
      {
        map: readFileSync(join(dir, 'map.json'), 'utf8'),
        presentation: readFileSync(join(dir, 'presentation.json'), 'utf8'),
        image: new Uint8Array(readFileSync(join(dir, 'ids.png'))),
      },
      inflateStream,
    );
    if (!parsed.ok) throw new Error(`package ${spec.name}`);
    const pkg = parsed.value;
    const map = pkg.map as MapData;
    const presentation = pkg.presentation as PresentationData;
    const index = buildEntryIndex(map, pkg.width, pkg.height, pkg.values);
    const pieces = buildPieceIndex(index);
    const owners = factionIndexOf(map);
    const total = totalRounds(map);
    if (!total.ok) throw new Error(`rounds ${spec.name}`);
    const sc = sceneAt(map, presentation, spec.seed, Math.min(spec.round, total.value), { totalRounds, getState, getRounds, ownerOf });
    if (!sc.ok) throw new Error(`scene ${spec.name}`);
    const table = ownerTable(index, sc.value.owners, owners);
    const texts = labelTexts(map, presentation, owners);
    const mainPieceOf = mainPieces(pieces);
    // The focus: the middle of a subordinate territory when there is one (conquered land is what the predicate drops), else any.
    let entry = 1;
    for (let e = 1; e < table.length; e++) if (mainPieceOf[e]! >= 0 && isSubordinateTerritory(e, table, texts)) entry = e;
    const piece = mainPieceOf[entry]!;
    const focus = { x: (pieces.box[piece * 4]! + pieces.box[piece * 4 + 2]!) / 2, y: (pieces.box[piece * 4 + 1]! + pieces.box[piece * 4 + 3]!) / 2 };
    worlds.push({ name: spec.name, pieces, table, texts, mainPieceOf, width: pkg.width, height: pkg.height, focus, owner: table[entry]! });
  }
}, 120000);

const layoutOf = (w: World, scope: LayoutScope | undefined, aspects: ReadonlyMap<string, number>) => {
  const territories = placeReadableTerritories(w.pieces, w.texts.territories, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, scope);
  const factions = placeReadableFactions(w.pieces, w.table, w.texts.factions, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, undefined, { territories, names: w.texts.territories, mainPieceOf: w.mainPieceOf }, scope);
  return { territories, factions };
};

/** What a capture draws: the round draws of a layout, through the capture label context, resolved for the fixed camera. */
const captureDraws = (w: World, made: ReturnType<typeof layoutOf>, aspects: ReadonlyMap<string, number>, camera: Camera, lit: readonly number[], pinAlways: boolean) => {
  const detail = detailFactor({ w: w.width, h: w.height }, viewport);
  const { draws } = readableRoundLabels(w.texts, w.table, made.factions, made.territories, aspects);
  const contextual = applyLabelContext(draws, { table: w.table, texts: w.texts, scale: camera.scale, detail, capture: { lit: new Set(lit), ...(pinAlways ? { pinAlways: true } : {}) } });
  return resolveFrameLabels(contextual, camera, viewport, READABLE_PARAMS, detail);
};

describe('spec 044 FR-776 captureTerritoryScope: the territories a capture can draw', () => {
  const scope: LayoutScope = { region: () => true, far: true, close: true };
  const texts: LabelTexts = { territories: [undefined, 'Alpha', 'Beta', 'Gamma', undefined, 'Delta'], factions: new Map([[1, 'Alpha'], [2, 'Beta'], [3, 'Alpha']]) };

  it('FR-776 keeps land that has an owner and its owner faction\'s name, and drops conquered and unowned land', () => {
    //            entry:   0  1  2  3  4  5
    const table = Uint16Array.of(0, 1, 1, 0, 2, 9);
    const kept = captureTerritoryScope(scope, table, texts).territory!;
    expect(kept(1)).toBe(true); // Alpha owned by faction 1 (Alpha)
    expect(kept(2)).toBe(false); // Beta owned by faction 1 (Alpha): conquered
    expect(kept(3)).toBe(false); // no owner
    expect(kept(4)).toBe(true); // an unnamed entry is skipped by the layout itself (no name, no tiers)
    expect(kept(5)).toBe(true); // owner 9 has no faction name: the draw is not subordinate (as `applyLabelContext` has it)
  });

  it('FR-776 keeps the camera scope as it was', () => {
    const table = Uint16Array.of(0, 1);
    const made = captureTerritoryScope({ ...scope, far: false }, table, texts);
    expect(made).toMatchObject({ far: false, close: true });
    expect(made.region([0])).toBe(true);
  });

  it('FR-776 a layout without the predicate lays out every territory (FR-779)', () => {
    expect(scope.territory).toBeUndefined();
  });
});

describe('spec 044 FR-776..FR-778 the capture layout draws exactly what the whole layout draws', { timeout: 240000 }, () => {
  const cameras = (w: World): readonly { name: string; camera: Camera }[] => [
    { name: 'far zoom on conquered land', camera: { ...w.focus, scale: 0.45 } },
    { name: 'blend zone', camera: { ...w.focus, scale: 0.92 } },
    { name: 'close zoom (single-piece factions reuse their territory)', camera: { ...w.focus, scale: 1.4 } },
    { name: 'very close zoom', camera: { ...w.focus, scale: 3 } },
    { name: 'round-like wide frame', camera: { x: w.width * 0.4, y: w.height * 0.5, scale: 0.4 } },
  ];

  for (const spec of MAPS) {
    it(`FR-776 FR-777 FR-778 ${spec.name}: same draws with and without the predicate, absorber pinned or not`, () => {
      const w = worlds.find((x) => x.name === spec.name)!;
      const all = aspectsOf([...w.texts.factions.values(), ...w.texts.territories.filter((t): t is string => t !== undefined)]);
      const factionsOnly = aspectsOf(w.texts.factions.values());
      let compared = 0;
      for (const c of cameras(w)) {
        const base = layoutScopeOf(w.pieces, c.camera, viewport, detailFactor({ w: w.width, h: w.height }, viewport));
        const reference = layoutOf(w, base, all);
        const capture = layoutOf(w, captureTerritoryScope(base, w.table, w.texts), factionsOnly);
        for (const [lit, pinAlways] of [[[], false], [[w.owner], false], [[w.owner], true]] as const) {
          const expected = captureDraws(w, reference, all, c.camera, lit, pinAlways);
          expect(captureDraws(w, capture, factionsOnly, c.camera, lit, pinAlways), `${c.name} lit=${lit.length} pin=${pinAlways}`).toStrictEqual(expected);
          compared += expected.length;
        }
        // The faction tiers (far and close) are the very ones the whole layout computes.
        expect(capture.factions.tiers).toStrictEqual(reference.factions.tiers);
        expect(capture.factions.closeTiers).toStrictEqual(reference.factions.closeTiers);
      }
      expect(compared).toBeGreaterThan(0);
    });

    it(`FR-776 ${spec.name}: only non-subordinate territories get tiers, and theirs equal the whole layout's`, () => {
      const w = worlds.find((x) => x.name === spec.name)!;
      const all = aspectsOf([...w.texts.factions.values(), ...w.texts.territories.filter((t): t is string => t !== undefined)]);
      const everything: LayoutScope = { region: () => true, far: true, close: true };
      const reference = layoutOf(w, everything, all);
      const capture = layoutOf(w, captureTerritoryScope(everything, w.table, w.texts), aspectsOf(w.texts.factions.values()));
      let kept = 0;
      let dropped = 0;
      capture.territories.tiers.forEach((tiers, entry) => {
        if (tiers !== undefined) {
          expect(isSubordinateTerritory(entry, w.table, w.texts)).toBe(false);
          expect(tiers).toStrictEqual(reference.territories.tiers[entry]);
          kept++;
        } else if (reference.territories.tiers[entry] !== undefined) {
          expect(isSubordinateTerritory(entry, w.table, w.texts) || (w.table[entry] ?? 0) <= 0).toBe(true);
          dropped++;
        }
      });
      // Territory names equal faction names on the provinces and countries maps, and conquered land exists at these rounds; the dev map
      // names its territories apart from its factions (every territory is dropped there and the capture still draws the same).
      if (spec.name !== 'dev') {
        expect(kept).toBeGreaterThan(0);
        expect(dropped).toBeGreaterThan(0);
      }
    });
  }
});

describe('spec 044 FR-779 only a capture of faction names asks for the predicate', () => {
  const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

  it('FR-779 map-view applies it only with layoutForCamera + factionLabelsOnly and no frozen start', () => {
    const source = read('../src/ui/map-view.ts');
    expect(source).toContain('start.layoutForCamera === true && start.factionLabelsOnly === true && start.frozen === undefined');
    expect(source).toContain('baseScope !== undefined && factionsOnly ? captureTerritoryScope(');
    expect(source.match(/captureTerritoryScope\(/g)).toHaveLength(1);
  });

  it('FR-779 FR-776 capture-main sets both flags and no other scene sets either', () => {
    const capture = read('../src/ui/capture-main.ts');
    expect(capture).toContain('layoutForCamera: true');
    expect(capture).toContain('factionLabelsOnly: true');
    for (const other of ['../src/ui/main.ts', '../src/ui/live-main.ts']) {
      expect(read(other)).not.toContain('layoutForCamera');
      expect(read(other)).not.toContain('factionLabelsOnly');
    }
  });

  it('FR-777 the aspects of a factions-only capture come from the faction names only', () => {
    const source = read('../src/ui/map-view.ts');
    expect(source).toContain('const aspectNames = factionsOnly ? []');
  });
});
