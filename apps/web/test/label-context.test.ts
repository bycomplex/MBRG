import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LABEL_CONTEXT_PARAMS,
  applyLabelContext,
  isSubordinateTerritory,
  subordinateAlphaFactor,
} from '../src/core/label-context';
import { LABEL_HALO, LABEL_INK, labelAlpha } from '../src/core/label-frame';
import type { AnyLabelDraw } from '../src/core/label-frame';
import type { LabelTexts } from '../src/core/label-input';
import { LABEL_PARAMS } from '../src/core/label-params';
import type { ReadableDraw } from '../src/core/label-readable';

const makeBoxDraw = (text: string, role: 'faction' | 'territory', id: number, factor = 1): ReadableDraw => ({
  id,
  text,
  role,
  box: { x0: 10, y0: 10, w: 40, h: 12 },
  factor,
  ink: LABEL_INK,
  halo: LABEL_HALO,
});

describe('spec 039 subordinate territory label context (FR-727, NFR-192)', () => {
  const texts: LabelTexts = {
    factions: new Map([
      [1, 'Kazajistán'],
      [2, 'Francia'],
      [3, 'Imperio'],
    ]),
    territories: [undefined, 'Kazajistán', 'Uzbekistán', 'Francia', 'Norte', 'Sur'],
  };
  // Entry 1 (Kazajistán) -> faction 1; Entry 2 (Uzbekistán) -> faction 1 (conquered);
  // Entry 3 (Francia) -> faction 2 (independent); Entry 4/5 (Norte/Sur) -> faction 3 (sub-provinces).
  const table = new Uint16Array([0, 1, 1, 2, 3, 3]);

  it('FR-727 identifies subordinate territories whose name differs from their owning faction', () => {
    expect(isSubordinateTerritory(1, table, texts)).toBe(false); // homeland matching faction name
    expect(isSubordinateTerritory(2, table, texts)).toBe(true);  // conquered province
    expect(isSubordinateTerritory(3, table, texts)).toBe(false); // independent single-territory country
    expect(isSubordinateTerritory(4, table, texts)).toBe(true);  // multi-province faction sub-territory
    expect(isSubordinateTerritory(5, table, texts)).toBe(true);
    expect(isSubordinateTerritory(0, table, texts)).toBe(false); // non-land
  });

  it('FR-727 ramps subordinate opacity from 45% at province zoom to 100% at close zoom, scaled by detailFactor', () => {
    expect(subordinateAlphaFactor(1.5, 1)).toBeCloseTo(LABEL_CONTEXT_PARAMS.subordinateMinAlpha, 6);
    expect(subordinateAlphaFactor(LABEL_CONTEXT_PARAMS.closeDetailStart, 1)).toBeCloseTo(LABEL_CONTEXT_PARAMS.subordinateMinAlpha, 6);
    const mid = (LABEL_CONTEXT_PARAMS.closeDetailStart + LABEL_CONTEXT_PARAMS.closeDetailFull) / 2;
    expect(subordinateAlphaFactor(mid, 1)).toBeCloseTo((LABEL_CONTEXT_PARAMS.subordinateMinAlpha + 1) / 2, 6);
    expect(subordinateAlphaFactor(LABEL_CONTEXT_PARAMS.closeDetailFull, 1)).toBeCloseTo(1, 6);
    expect(subordinateAlphaFactor(8, 1)).toBeCloseTo(1, 6);

    // Detail factor 0.5 halves the zoom thresholds proportionally.
    expect(subordinateAlphaFactor(LABEL_CONTEXT_PARAMS.closeDetailStart * 0.5, 0.5)).toBeCloseTo(LABEL_CONTEXT_PARAMS.subordinateMinAlpha, 6);
    expect(subordinateAlphaFactor(LABEL_CONTEXT_PARAMS.closeDetailFull * 0.5, 0.5)).toBeCloseTo(1, 6);
  });

  it('FR-727 applies reduced opacity only to subordinate territories in the regular viewer', () => {
    const draws: ReadableDraw[] = [
      makeBoxDraw('Kazajistán', 'faction', 1),
      makeBoxDraw('Kazajistán', 'territory', 1),
      makeBoxDraw('Uzbekistán', 'territory', 2),
      makeBoxDraw('Francia', 'territory', 3),
    ];
    const atProvince = applyLabelContext(draws, { table, texts, scale: 2.2, detail: 1 });
    const byKey = new Map(atProvince.map((d) => [`${d.role}:${d.text}`, d]));
    expect(byKey.get('faction:Kazajistán')?.factor).toBeCloseTo(1, 6);
    expect(byKey.get('territory:Kazajistán')?.factor).toBeCloseTo(1, 6);
    expect(byKey.get('territory:Uzbekistán')?.factor).toBeCloseTo(LABEL_CONTEXT_PARAMS.subordinateMinAlpha, 6);
    expect(byKey.get('territory:Francia')?.factor).toBeCloseTo(1, 6);

    const atClose = applyLabelContext(draws, { table, texts, scale: 5.0, detail: 1 });
    const closeUzb = atClose.find((d) => d.role === 'territory' && d.text === 'Uzbekistán');
    expect(closeUzb?.factor).toBeCloseTo(1, 6);
  });

  it('FR-758 FR-759 in capture mode (round with an absorber) no conquered-territory label is drawn, no label is dimmed, and the absorber faction label is pinned with no duplicate homeland label', () => {
    const draws: ReadableDraw[] = [
      makeBoxDraw('Kazajistán', 'faction', 1),
      makeBoxDraw('Francia', 'faction', 2),
      makeBoxDraw('Kazajistán', 'territory', 1),
      makeBoxDraw('Uzbekistán', 'territory', 2),
      makeBoxDraw('Francia', 'territory', 3),
    ];
    const focused = applyLabelContext(draws, { table, texts, scale: 2.4, detail: 1, capture: { lit: new Set([1]) } });
    const kazFac = focused.find((d) => d.role === 'faction' && d.text === 'Kazajistán');
    const fraFac = focused.find((d) => d.role === 'faction' && d.text === 'Francia');
    const kazTer = focused.find((d) => d.role === 'territory' && d.text === 'Kazajistán');
    const uzbTer = focused.find((d) => d.role === 'territory' && d.text === 'Uzbekistán');
    const fraTer = focused.find((d) => d.role === 'territory' && d.text === 'Francia');

    expect(kazFac?.factor).toBeCloseTo(1, 6);
    expect(kazFac?.pinned).toBe(true);
    // Even at scale 2.4 (> fadeFull = 2.0), a pinned faction label keeps full alpha 1.
    expect(labelAlpha(kazFac as AnyLabelDraw, 2.4, LABEL_PARAMS)).toBeCloseTo(1, 6);
    // The homeland territory label is suppressed when the absorber faction label is pinned (no duplicate text).
    expect(kazTer).toBeUndefined();
    // The conquered territory of the absorber (and of anyone) is not drawn at all.
    expect(uzbTer).toBeUndefined();
    // Nothing else is dimmed: other factions and independent countries keep their normal opacity.
    expect(fraFac?.factor).toBeCloseTo(1, 6);
    expect(fraFac?.pinned).toBeUndefined();
    expect(fraTer?.factor).toBeCloseTo(1, 6);
  });

  it('FR-758 FR-759 capture mode without an absorber (round 0, a full map): conquered labels are still dropped, nothing is dimmed or pinned', () => {
    const draws: ReadableDraw[] = [
      makeBoxDraw('Kazajistán', 'faction', 1),
      makeBoxDraw('Kazajistán', 'territory', 1),
      makeBoxDraw('Uzbekistán', 'territory', 2),
      makeBoxDraw('Norte', 'territory', 4),
      makeBoxDraw('Francia', 'territory', 3),
    ];
    const out = applyLabelContext(draws, { table, texts, scale: 2.4, detail: 1, capture: { lit: new Set() } });
    expect(out.map((d) => `${d.role}:${d.text}`)).toEqual(['faction:Kazajistán', 'territory:Kazajistán', 'territory:Francia']);
    for (const d of out) {
      expect(d.factor).toBeCloseTo(1, 6);
      expect(d.pinned).toBeUndefined();
    }
  });

  it('FR-758 capture mode at close zoom still drops conquered labels (no ramp to 100%)', () => {
    const draws: ReadableDraw[] = [makeBoxDraw('Uzbekistán', 'territory', 2), makeBoxDraw('Francia', 'territory', 3)];
    const out = applyLabelContext(draws, { table, texts, scale: 8, detail: 1, capture: { lit: new Set([1]) } });
    expect(out.map((d) => d.text)).toEqual(['Francia']);
  });

  it('FR-760 outside capture mode the labels are as spec 039 left them: conquered ones soften, nothing is dropped, dimmed or pinned', () => {
    const draws: ReadableDraw[] = [makeBoxDraw('Kazajistán', 'faction', 1), makeBoxDraw('Uzbekistán', 'territory', 2), makeBoxDraw('Francia', 'territory', 3)];
    const out = applyLabelContext(draws, { table, texts, scale: 2.4, detail: 1 });
    expect(out).toHaveLength(3);
    expect(out[1]?.factor).toBeCloseTo(LABEL_CONTEXT_PARAMS.subordinateMinAlpha, 6);
    expect(out[2]?.factor).toBeCloseTo(1, 6);
    expect(out.some((d) => d.pinned === true)).toBe(false);
  });
});

describe('spec 041 FR-758 FR-760 who asks for faction-only labels', () => {
  const read = (path: string): string => readFileSync(join(__dirname, '..', 'src', path), 'utf8');

  it('FR-758 the capture page asks for faction names only, and the view hands that to the label context only then', () => {
    expect(read('ui/capture-main.ts')).toContain('factionLabelsOnly: true');
    const view = read('ui/map-view.ts');
    expect(view).toContain('start.factionLabelsOnly === true');
  });

  it('FR-760 no other page asks for it', () => {
    for (const file of ['ui/entry.ts', 'ui/enter.ts', 'ui/live-panel.ts']) expect(read(file)).not.toContain('factionLabelsOnly');
  });
});
