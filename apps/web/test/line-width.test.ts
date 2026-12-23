import { describe, expect, it } from 'vitest';
import type { Rgb } from '@mbrg/shared';
import { shade, type IndexGrid } from '../src/core/borders';
import { buildEntryIndex, factionColorList } from '../src/core/entries';
import { assignFactionColors } from '../src/core/colors';
import { LINE_CAP, lineCap, typicalSide } from '../src/core/lines';
import { BORDER_WIDTHS, THEME, toMapTheme } from '../src/core/theme';
import { shadeTransition } from '../src/core/transition-shade';
import { createMapScene } from '../src/render/map-scene';
import { DEV_MAP, DEV_PRESENTATION } from './helpers/dev-map';

// The faction line gets thinner where the typical starting faction is small on screen, and stays 4 px elsewhere.

const COLORS: Rgb[] = [
  [0, 0, 0],
  [200, 40, 40],
  [40, 200, 40],
];
const OWNERS = [0, 1, 2];
const VP = { width: 40, height: 8 };

/** Two 20-unit halves of two factions; the shared edge is at x = 20. */
function halves(factionSide?: number): IndexGrid {
  const cells = new Uint16Array(40 * 8);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 40; x++) cells[y * 40 + x] = x < 20 ? 1 : 2;
  return { width: 40, height: 8, cells, fills: ['outside', 'land', 'land'], factionSide };
}

/** Pixel columns of one row that are on a line, at scale 1. */
function lineColumns(grid: IndexGrid): number[] {
  const out: number[] = [];
  for (let x = 0; x < 40; x++) {
    if (shade(grid, OWNERS, COLORS, THEME, { x: 20, y: 4, scale: 1 }, VP, x + 0.5, 4.5).border === 'faction') out.push(x);
  }
  return out;
}

describe('line width cap', () => {
  it('stays between 1 px and today faction width, and is today width without a size', () => {
    expect(LINE_CAP.max).toBe(BORDER_WIDTHS.faction);
    expect(lineCap(undefined, 0.01)).toBe(4);
    expect(lineCap(1, 0.01)).toBe(1);
    expect(lineCap(16, 1)).toBe(2);
    expect(lineCap(1000, 1)).toBe(4);
  });

  it('is continuous and never falls while zooming in', () => {
    let last = lineCap(47.6, 0.05);
    for (let scale = 0.05; scale < 4; scale *= 1.01) {
      const cap = lineCap(47.6, scale);
      expect(cap).toBeGreaterThanOrEqual(last);
      expect(cap - last).toBeLessThan(0.05);
      last = cap;
    }
    expect(last).toBe(4);
  });

  it('typical side is area weighted: many tiny islands do not thin a map of large factions', () => {
    expect(typicalSide([...new Array<number>(100).fill(4), 10_000, 10_000])).toBe(100);
    expect(typicalSide([0, 0])).toBeUndefined();
  });

  it('draws 4 px on large factions and 1 px on tiny ones, in the plain and the step drawing', () => {
    expect(lineColumns(halves())).toStrictEqual([18, 19, 20, 21]);
    expect(lineColumns(halves(100))).toStrictEqual([18, 19, 20, 21]);
    expect(lineColumns(halves(16))).toStrictEqual([19, 20]);
    expect(lineColumns(halves(4))).toHaveLength(1);

    const front = { x0: 0, y0: 0, width: 40, height: 8, values: new Float32Array(320).fill(0.9) };
    const step = (x: number) =>
      shadeTransition(halves(16), [0, 1, 1], OWNERS, COLORS, THEME, front, 0.5, { x: 20, y: 4, scale: 1 }, VP, x + 0.5, 4.5).border;
    expect([17, 18, 19, 20, 21].map(step)).toStrictEqual([null, null, 'faction', 'faction', null]);
  });

  it('the shader gets the same cap as the reference, from the starting owners of the map', () => {
    const ids = DEV_MAP.territories.slice(0, 3).map((e) => e.id);
    const index = buildEntryIndex(DEV_MAP, 3, 2, [0, ids[0]!, ids[1]!, ids[2]!, ids[0]!, 0]);
    expect(index.factionSide).toBeGreaterThan(0);
    const colors = assignFactionColors(DEV_MAP, DEV_PRESENTATION, THEME);
    if (!colors.ok) throw new Error('dev map colours');
    const scene = createMapScene(index, factionColorList(DEV_MAP, colors.value), toMapTheme(THEME));
    for (const scale of [0.5, 12, 64]) {
      scene.setView({ camera: { x: 1, y: 1, scale }, viewport: VP, dpr: 2 });
      expect(scene.material.uniforms.uLineCap!.value).toBe(lineCap(index.factionSide, scale));
    }
  });
});
