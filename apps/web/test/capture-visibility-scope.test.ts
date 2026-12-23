// Spec 047 (fast wide-frame round captures): in capture mode with a fixed camera and faction-only names,
// territory layout is skipped at or below territory fade-in (FR-810), factions whose max height cap is below
// minPx / scale are skipped when close tiers are unread (FR-811), and sub-threshold candidate tiers are skipped
// without changing the visible output (FR-812..FR-815).
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MapData, PresentationData } from '@mbrg/shared';
import { getRounds, getState, ownerOf, totalRounds } from '@mbrg/sim';
import type { Camera, Viewport } from '../src/core/camera';
import { CENTRE_PARAMS } from '../src/core/centre-params';
import { detailFactor, scaledFade } from '../src/core/detail-scale';
import { buildEntryIndex, factionIndexOf, ownerTable } from '../src/core/entries';
import { applyLabelContext, captureLabelStrength, captureTerritoryScope, captureVisibilityScope } from '../src/core/label-context';
import { drawable } from '../src/core/label-frame';
import { labelTexts } from '../src/core/label-input';
import type { LabelTexts } from '../src/core/label-input';
import { LABEL_PARAMS } from '../src/core/label-params';
import {
  READABLE_PARAMS,
  allCandidateTexts,
  layoutScopeOf,
  minVisibleHeight,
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
  readonly owner: number;
}

const MAPS: readonly { name: string; seed: number; round: number }[] = [
  { name: 'dev', seed: 10, round: 2 },
  { name: 'spain-provinces', seed: 10, round: 20 },
  { name: 'world-countries', seed: 42, round: 53 },
];

const worlds: World[] = [];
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
    const mid = map.territories[Math.floor(map.territories.length / 2)]!.id;
    const entry = index.indexOf.get(mid)!;
    const piece = mainPieceOf[entry]!;
    const focus = { x: (pieces.box[piece * 4]! + pieces.box[piece * 4 + 2]!) / 2, y: (pieces.box[piece * 4 + 1]! + pieces.box[piece * 4 + 3]!) / 2 };
    worlds.push({ name: spec.name, pieces, table, texts, mainPieceOf, width: pkg.width, height: pkg.height, focus, owner: table[entry]! });
  }
}, 120000);

describe('spec 047 FR-811 minVisibleHeight: exact integer floor for minPx / scale', () => {
  it('FR-811 returns the smallest integer h >= 1 with h * scale >= minPx', () => {
    expect(minVisibleHeight(0.5, 9)).toBe(18);
    expect(minVisibleHeight(1600 / 4096, 9)).toBe(24);
    expect(minVisibleHeight(900 / 4096, 9)).toBe(41);
    expect(minVisibleHeight(13, 9)).toBe(1);
    expect(minVisibleHeight(0, 9)).toBe(1);
    for (const scale of [0.1, 0.2197265625, 0.3, 0.390625, 0.4234, 0.5042, 0.7, 0.9, 1.0, 1.5, 3.0, 9.0, 15.0]) {
      const h = minVisibleHeight(scale, 9);
      expect(h).toBeGreaterThanOrEqual(1);
      expect(h * scale).toBeGreaterThanOrEqual(9);
      if (h > 1) expect((h - 1) * scale).toBeLessThan(9);
    }
  });
});

describe('spec 047 FR-810 FR-811 captureVisibilityScope: territory skip and minHeight', () => {
  const base: LayoutScope = { region: () => true, territory: (e) => e === 1 };

  it('FR-810 skips all territories when scale <= fadeStart * detail, and preserves predicate above it', () => {
    const atFade = captureVisibilityScope(base, LABEL_PARAMS.fadeStart, 1);
    expect(atFade.territory!(1)).toBe(false);
    expect(atFade.territory!(2)).toBe(false);
    expect(atFade.minHeight).toBe(minVisibleHeight(LABEL_PARAMS.fadeStart));

    const aboveFade = captureVisibilityScope(base, LABEL_PARAMS.fadeStart + 0.01, 1);
    expect(aboveFade.territory!(1)).toBe(true);
    expect(aboveFade.territory!(2)).toBe(false);

    // Scales with detail factor (< 1 on small viewports).
    const scaled = captureVisibilityScope(base, LABEL_PARAMS.fadeStart * 0.5, 0.5);
    expect(scaled.territory!(1)).toBe(false);
    const aboveScaled = captureVisibilityScope(base, LABEL_PARAMS.fadeStart * 0.5 + 0.01, 0.5);
    expect(aboveScaled.territory!(1)).toBe(true);
  });
});

describe('spec 047 FR-812 production capture pruning with several abbreviation tiers', () => {
  // Synthetic land square inside a 1024 x 1024 image (base reference height target 24 map units); owners [0, 1]: faction 1.
  const makeSquare = (side: number): PieceIndex => {
    const w = 1024;
    const h = 1024;
    const cells = new Uint16Array(w * h);
    for (let y = 2; y < 2 + side; y++) for (let x = 2; x < 2 + side; x++) cells[y * w + x] = 1;
    return buildPieceIndex({ width: w, height: h, cells, fills: ['sea', 'land'] });
  };
  const owners = Uint16Array.of(0, 1);
  const layout = (pieces: PieceIndex, name: string, aspects: ReadonlyMap<string, number>, minHeight?: number) =>
    placeReadableFactions(
      pieces,
      owners,
      new Map([[1, name]]),
      aspects,
      LABEL_PARAMS,
      SHAPE_PARAMS,
      CENTRE_PARAMS,
      undefined,
      undefined,
      minHeight === undefined ? undefined : { region: () => true, minHeight },
    );

  it('FR-812 close production tiers have several forms on one axis and scope minHeight prunes only invisible tiers identically', () => {
    const pieces = makeSquare(60);
    const name = 'República Democrática del Congo';
    const aspects = new Map<string, number>([
      [name, 7],
      ['R. D. Congo', 3.4],
      ['R. D. Con.', 3],
      ['RDC', 1.7],
    ]);
    const whole = layout(pieces, name, aspects);
    const tiers = whole.tiers.get(1)!;
    expect(tiers.length).toBeGreaterThan(1);
    const reference = tiers[0]!;
    const refFrame = reference.frame;
    if (refFrame !== undefined) {
      for (const tier of tiers) {
        if (tier.frame !== undefined) {
          expect(tier.frame.cx).toBeCloseTo(refFrame.cx, 9);
          expect(tier.frame.cy).toBeCloseTo(refFrame.cy, 9);
          expect(tier.frame.angle).toBe(refFrame.angle);
        }
      }
    }
    const minH = 24;
    const pruned = layout(pieces, name, aspects, minH);
    const scopedTiers = pruned.tiers.get(1) ?? [];
    expect(scopedTiers).toStrictEqual(tiers.filter((tier) => tier.height >= minH));
    expect(scopedTiers.length).toBeGreaterThan(0);
    expect(scopedTiers.length).toBeLessThan(tiers.length);
  });

  it('FR-812 exact geometric pruning skips a region too small for any candidate at minHeight, and keeps one that fits', () => {
    const name = 'Alpha Beta';
    const aspects = new Map<string, number>([
      [name, 5.8],
      ['A. Beta', 4],
      ['A. Bet.', 3.6],
      ['AB', 1.2],
    ]);
    const small = makeSquare(8); // 64 units < 24 * 24 * 1.2
    const prunedSmall = layout(small, name, aspects, 24);
    expect(prunedSmall.tiers.size).toBe(0);
    const fullSmall = layout(small, name, aspects);
    for (const tier of fullSmall.tiers.get(1) ?? []) expect(tier.height * (9 / 24)).toBeLessThan(READABLE_PARAMS.minPx);
    const big = makeSquare(80); // 6400 units, enough for a 24-unit label
    const prunedBig = layout(big, name, aspects, 24);
    expect(prunedBig.tiers.get(1)?.length ?? 0).toBeGreaterThan(0);
  });

  it('FR-812 scoped capture renders the same faction labels as the full layout at the fixed camera', () => {
    const pieces = makeSquare(60);
    const name = 'República Democrática del Congo';
    const aspects = new Map<string, number>([
      [name, 7],
      ['R. D. Congo', 3.4],
      ['R. D. Con.', 3],
      ['RDC', 1.7],
    ]);
    const full = layout(pieces, name, aspects);
    const minH = 24;
    const pruned = layout(pieces, name, aspects, minH);
    const texts: LabelTexts = { factions: new Map([[1, name]]), territories: [undefined] };
    const table = Uint16Array.of(0, 1);
    const emptyTer = { tiers: [] };
    const camera: Camera = { x: pieces.width / 2, y: pieces.height / 2, scale: 9 / minH };
    const vp: Viewport = { width: 1280, height: 720 };
    const drawn = (fac: typeof full) =>
      resolveFrameLabels(readableRoundLabels(texts, table, fac, emptyTer, aspects).draws, camera, vp, READABLE_PARAMS);
    expect(drawn(pruned)).toStrictEqual(drawn(full));
    expect(drawn(pruned).length).toBeGreaterThan(0);
  });
});

describe('spec 047 FR-810..FR-813 exact capture equivalence across real maps', { timeout: 240000 }, () => {
  const layoutOf = (w: World, scope: LayoutScope | undefined, aspects: ReadonlyMap<string, number>) => {
    const territories = placeReadableTerritories(w.pieces, w.texts.territories, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, scope);
    const factions = placeReadableFactions(w.pieces, w.table, w.texts.factions, aspects, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, undefined, { territories, names: w.texts.territories, mainPieceOf: w.mainPieceOf }, scope);
    return { territories, factions };
  };

  /** Final drawable labels a capture actually renders (round quiet mode or full-map drawable filter). */
  const renderedCapture = (w: World, made: ReturnType<typeof layoutOf>, aspects: ReadonlyMap<string, number>, camera: Camera, lit: readonly number[], quiet: boolean) => {
    const detail = detailFactor({ w: w.width, h: w.height }, viewport);
    const { draws } = readableRoundLabels(w.texts, w.table, made.factions, made.territories, aspects);
    const contextual = applyLabelContext(draws, { table: w.table, texts: w.texts, scale: camera.scale, detail, capture: { lit: new Set(lit), ...(quiet ? { pinAlways: true } : {}) } });
    const resolved = resolveFrameLabels(contextual, camera, viewport, READABLE_PARAMS);
    if (quiet) return captureLabelStrength(resolved, camera.scale, detail);
    const fade = scaledFade(LABEL_PARAMS, detail);
    return resolved.filter((d) => drawable(d, camera.scale, { ...fade, minPx: READABLE_PARAMS.minPx }));
  };

  for (const spec of MAPS) {
    it(`FR-810..FR-813 ${spec.name}: rendered capture labels are identical on wide, medium, blend and close cameras`, () => {
      const w = worlds.find((x) => x.name === spec.name)!;
      const aspects = aspectsOf(w.texts.factions.values());
      const detail = detailFactor({ w: w.width, h: w.height }, viewport);
      const cameras: readonly { name: string; camera: Camera }[] = [
        { name: 'whole-world wide', camera: { x: w.width / 2, y: w.height / 2, scale: Math.min(viewport.width / w.width, viewport.height / w.height) } },
        { name: 'medium wide', camera: { x: w.width * 0.45, y: w.height * 0.5, scale: 0.5 } },
        { name: 'blend zone', camera: { ...w.focus, scale: 0.92 } },
        { name: 'close-below-fade', camera: { ...w.focus, scale: 1.3 } },
        { name: 'very close', camera: { ...w.focus, scale: 3.0 } },
      ];
      let compared = 0;
      for (const c of cameras) {
        const base = layoutScopeOf(w.pieces, c.camera, viewport);
        const terrScope = captureTerritoryScope(base, w.table, w.texts);
        const visScope = captureVisibilityScope(terrScope, c.camera.scale, detail);
        const reference = layoutOf(w, terrScope, aspects);
        const pruned = layoutOf(w, visScope, aspects);
        for (const [lit, quiet] of [[[], false], [[w.owner], true]] as const) {
          const expected = renderedCapture(w, reference, aspects, c.camera, lit, quiet);
          const actual = renderedCapture(w, pruned, aspects, c.camera, lit, quiet);
          expect(actual, `${spec.name} ${c.name} quiet=${quiet}`).toStrictEqual(expected);
          compared += expected.length;
        }
        if (c.camera.scale <= LABEL_PARAMS.fadeStart * detail) {
          expect(pruned.territories.tiers.filter((t) => t !== undefined)).toHaveLength(0);
        }
      }
      expect(compared).toBeGreaterThan(0);
    });
  }

  it('FR-811 world-countries wide frame prunes the vast majority of invisible factions', () => {
    const w = worlds.find((x) => x.name === 'world-countries')!;
    const aspects = aspectsOf(w.texts.factions.values());
    const detail = detailFactor({ w: w.width, h: w.height }, viewport);
    const cam: Camera = { x: w.width / 2, y: w.height / 2, scale: viewport.width / w.width };
    const base = layoutScopeOf(w.pieces, cam, viewport);
    const terrScope = captureTerritoryScope(base, w.table, w.texts);
    const visScope = captureVisibilityScope(terrScope, cam.scale, detail);
    const pruned = layoutOf(w, visScope, aspects);
    expect(pruned.territories.tiers.filter((t) => t !== undefined)).toHaveLength(0);
    expect(pruned.factions.tiers.size).toBeGreaterThan(10);
    expect(pruned.factions.tiers.size).toBeLessThan(45);
  });
});

describe('spec 047 FR-814 only capture mode applies captureVisibilityScope', () => {
  const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

  it('FR-814 map-view applies captureVisibilityScope only when factionsOnly is true, and non-capture scenes never touch it', () => {
    const source = read('../src/ui/map-view.ts');
    expect(source).toContain('captureVisibilityScope(');
    expect(source.match(/captureVisibilityScope\(/g)).toHaveLength(1);
    for (const other of ['../src/ui/main.ts', '../src/ui/live-main.ts']) {
      expect(read(other)).not.toContain('captureVisibilityScope');
    }
  });
});
