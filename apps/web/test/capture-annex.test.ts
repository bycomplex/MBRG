import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Rgb } from '@mbrg/shared';
import { ANNEX_MIN_WIDTH, ANNEX_REACH, CAPTURE_MIN_WIDTH, annexationFrameBox, captionOf, captureCamera, mainAnnexationBox, roundFrame } from '../src/core/capture';
import { buildEntryIndex, factionColorList } from '../src/core/entries';
import { assignFactionColors } from '../src/core/colors';
import { CAPTURE_QUIET_ALPHA, applyLabelContext, captureLabelStrength } from '../src/core/label-context';
import { LABEL_HALO, LABEL_INK, labelOpacity } from '../src/core/label-frame';
import type { LabelTexts } from '../src/core/label-input';
import { LABEL_PARAMS } from '../src/core/label-params';
import type { ReadableDraw } from '../src/core/label-readable';
import { buildPieceIndex } from '../src/core/regions';
import { STRINGS } from '../src/core/strings';
import { THEME, toMapTheme } from '../src/core/theme';
import { createMapScene } from '../src/render/map-scene';
import { FRAGMENT_SHADER } from '../src/render/shader';
import { DEV_MAP, DEV_PRESENTATION } from './helpers/dev-map';

const read = (path: string): string => readFileSync(join(__dirname, '..', 'src', path), 'utf8');

// Spec 042 (clearer round captures): the frame, the outline of annexed land, the quiet names and the caption.

describe('spec 042 round frame (FR-761, FR-769, NFR-209)', () => {
  // 1000 x 400 map. Entry 1: absorber's mainland 100 x 80 at x 500..599. Entry 2: annexed 10 x 10 at x 610..619 (next to it).
  // Entry 3: the absorber's far colony, 20 x 20 at x 50..69. Entry 4: annexed tiny island 3 x 3 at x 900..902, far from entry 1.
  // Entry 5: a piece of the absorber 25 px from the annexed land 2 (inside the reach), 30 x 30 at x 640..669.
  const width = 1000;
  const height = 400;
  const cells = new Uint16Array(width * height);
  const paint = (x0: number, y0: number, x1: number, y1: number, entry: number): void => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[y * width + x] = entry;
  };
  paint(500, 150, 599, 229, 1);
  paint(610, 180, 619, 189, 2);
  paint(50, 150, 69, 169, 3);
  paint(900, 180, 902, 182, 4);
  paint(640, 170, 669, 199, 5);
  const pieces = buildPieceIndex({ width, height, cells, fills: ['sea', 'land', 'land', 'land', 'land', 'land'] });
  const reach = ANNEX_REACH * width; // 10 map units

  it('FR-761 the box holds the annexed land and the absorber land within the reach, clipped to it', () => {
    // Annexed 2 is 10 x 10, so the window is 10 around it (reach 10, half the span 5): x 600..629, y 170..199.
    const box = annexationFrameBox(pieces, new Set([2]), new Set([1, 2, 3, 5]), reach);
    // Mainland 1 (x 500..599) is clipped to x 600 -> nothing of it (it ends at 599, exclusive 600 touches the window edge only);
    // piece 5 (x 640..669) lies beyond the window: only the annexed land remains.
    expect(box).toStrictEqual({ x0: 610, y0: 180, x1: 620, y1: 190 });
  });

  it('FR-761 absorber land inside the reach widens the box, the part outside it does not', () => {
    const near = annexationFrameBox(pieces, new Set([2]), new Set([1, 2, 5]), 40);
    // Window x 570..659, y 140..229: mainland 1 clipped to x 570..599 (y 150..229), piece 5 to x 640..659 (y 170..199).
    expect(near).toStrictEqual({ x0: 570, y0: 150, x1: 660, y1: 230 });
  });

  it('FR-761 a far-flung colony of the absorber never widens the frame', () => {
    const box = annexationFrameBox(pieces, new Set([2]), new Set([1, 2, 3]), 40);
    expect(box!.x0).toBeGreaterThanOrEqual(570);
    expect(box!.x1).toBeLessThanOrEqual(660);
  });

  it('FR-761 the annexed land is always in the frame, also when it is a distant tiny island of the absorber', () => {
    const box = annexationFrameBox(pieces, new Set([4]), new Set([1, 4]), reach);
    expect(box).toStrictEqual({ x0: 900, y0: 180, x1: 903, y1: 183 });
  });

  it('FR-761 no annexed land with a pixel: no box', () => {
    expect(annexationFrameBox(pieces, new Set(), new Set([1]), reach)).toBeUndefined();
    expect(annexationFrameBox(pieces, new Set([99]), new Set([1]), reach)).toBeUndefined();
  });

  it('FR-761 the least frame width is 3 % of the map width (it was 20 %), the 15 % margin and the aspect rules stay', () => {
    expect(ANNEX_MIN_WIDTH).toBe(0.03);
    const image = { w: 2000, h: 1000 };
    const area = { width: 1600, height: 900 };
    const camera = captureCamera('round', { x0: 1000, y0: 500, x1: 1010, y1: 510 }, image, area, ANNEX_MIN_WIDTH);
    expect(1600 / camera.scale).toBeCloseTo(image.w * 0.03, 6);
    expect(camera.x).toBeCloseTo(1005, 6);
    // Without the argument the frame is the 20 % of spec 038.
    expect(1600 / captureCamera('round', { x0: 1000, y0: 500, x1: 1010, y1: 510 }, image, area).scale).toBeCloseTo(image.w * CAPTURE_MIN_WIDTH, 6);
  });

  it('FR-761 the round frame of a record with annexed land is the annexed frame at 3 %', () => {
    const frame = roundFrame(pieces, new Set([2]), new Set([1, 2]), width);
    expect(frame.minWidth).toBe(ANNEX_MIN_WIDTH);
    expect(frame.box).toStrictEqual(annexationFrameBox(pieces, new Set([2]), new Set([1, 2]), reach));
  });

  it('FR-769 without annexed land in the map the frame is the main-piece frame of spec 039 at 20 %', () => {
    const frame = roundFrame(pieces, new Set(), new Set([1, 3]), width);
    expect(frame.minWidth).toBe(CAPTURE_MIN_WIDTH);
    expect(frame.box).toStrictEqual(mainAnnexationBox(pieces, new Set([1, 3])));
    expect(frame.box).toBeDefined();
  });

  it('NFR-209 the same input gives the same frame', () => {
    expect(roundFrame(pieces, new Set([2]), new Set([1, 2, 5]), width)).toStrictEqual(roundFrame(pieces, new Set([2]), new Set([1, 2, 5]), width));
  });
});

describe('spec 042 caption (FR-765, NFR-212)', () => {
  it('FR-765 the caption is the absorber, the verb of the strings module and the annexed faction', () => {
    expect(captionOf('Ngarla', 'Thalanyji')).toStrictEqual({ absorber: 'Ngarla', verb: 'anexa', annexed: 'Thalanyji' });
    expect(STRINGS.captureAnnexVerb).toBe('anexa');
  });

  it('FR-765 NFR-212 the capture page builds the caption from `captionOf` and has no sentence of its own', () => {
    const page = read('ui/capture-main.ts');
    expect(page).toContain('captionOf(');
    expect(page).not.toMatch(/anexa/);
  });
});

describe('spec 042 quiet names (FR-763, FR-764)', () => {
  const draw = (text: string, role: 'faction' | 'territory', extra: Partial<ReadableDraw> = {}): ReadableDraw => ({
    text,
    role,
    box: { x0: 10, y0: 10, w: 40, h: 12 },
    factor: 1,
    ink: LABEL_INK,
    halo: LABEL_HALO,
    ...extra,
  });
  // At scale 3 the faction names are gone (1 - smoothstep) and the territory names fully there.
  const scale = LABEL_PARAMS.fadeFull * 1.5;

  it('FR-764 a name the viewer would draw at half its opacity or more is drawn at 40 %, a fainter one is left out', () => {
    const out = captureLabelStrength([draw('Provincia', 'territory'), draw('Reino', 'faction')], scale);
    expect(out.map((d) => d.text)).toStrictEqual(['Provincia']);
    expect(out[0]!.factor).toBe(CAPTURE_QUIET_ALPHA);
    expect(CAPTURE_QUIET_ALPHA).toBe(0.4);
  });

  it('FR-764 half-faded names are never drawn half-faded: the fade zone gives 40 % or nothing', () => {
    for (let s = 0.5; s < 4; s += 0.05) {
      for (const d of captureLabelStrength([draw('A', 'faction'), draw('B', 'territory')], s)) expect([CAPTURE_QUIET_ALPHA, 1]).toContain(d.factor);
    }
  });

  it('FR-764 a name the viewer would draw fainter than half is left out, just above it is kept', () => {
    const faint = LABEL_PARAMS.fadeStart + (LABEL_PARAMS.fadeFull - LABEL_PARAMS.fadeStart) * 0.3;
    const strong = LABEL_PARAMS.fadeStart + (LABEL_PARAMS.fadeFull - LABEL_PARAMS.fadeStart) * 0.7;
    expect(labelOpacity('territory', faint, LABEL_PARAMS)).toBeLessThan(0.5);
    expect(labelOpacity('territory', strong, LABEL_PARAMS)).toBeGreaterThan(0.5);
    expect(captureLabelStrength([draw('P', 'territory')], faint)).toHaveLength(0);
    expect(captureLabelStrength([draw('P', 'territory')], strong)).toHaveLength(1);
  });

  it('FR-763 a pinned name (the absorber) is drawn at full strength at any zoom', () => {
    const out = captureLabelStrength([draw('Ngarla', 'faction', { pinned: true })], scale);
    expect(out).toHaveLength(1);
    expect(out[0]!.factor).toBe(1);
    expect((out[0] as ReadableDraw).pinned).toBe(true);
  });

  it('FR-764 the fade thresholds scale with the detail factor of the view', () => {
    const lowScale = LABEL_PARAMS.fadeFull * 1.2;
    expect(captureLabelStrength([draw('Provincia', 'territory')], lowScale, 1)).toHaveLength(1);
    expect(captureLabelStrength([draw('Provincia', 'territory')], lowScale, 2)).toHaveLength(0);
  });

  it('FR-763 `pinAlways` pins the absorber name below the fade zoom, and without it nothing is pinned there', () => {
    const texts: LabelTexts = { factions: new Map([[1, 'Francia']]), territories: [undefined, 'Francia'] };
    const table = new Uint16Array([0, 1]);
    const base = { table, texts, scale: LABEL_PARAMS.fadeStart * 0.5 };
    const faction = [draw('Francia', 'faction', { id: 1 })];
    expect((applyLabelContext(faction, { ...base, capture: { lit: new Set([1]), pinAlways: true } })[0] as ReadableDraw).pinned).toBe(true);
    expect((applyLabelContext(faction, { ...base, capture: { lit: new Set([1]) } })[0] as ReadableDraw).pinned).toBeUndefined();
  });
});

describe('spec 042 outline of annexed land (FR-762, NFR-210)', () => {
  const colors = assignFactionColors(DEV_MAP, DEV_PRESENTATION, THEME);
  if (!colors.ok) throw new Error('dev map colours');
  const colorList: Rgb[] = factionColorList(DEV_MAP, colors.value);
  const ids = DEV_MAP.territories.slice(0, 3).map((e) => e.id);
  const index = buildEntryIndex(DEV_MAP, 3, 2, [0, ids[0]!, ids[1]!, ids[2]!, ids[0]!, 0]);
  const make = () => createMapScene(index, colorList, toMapTheme(THEME));
  // Spec 043: the table is padded to whole rows of 256; only the slots of the entries are compared.
  const marks = (s: ReturnType<typeof make>): number[] => [...(s.textures.marked.image.data as Uint8Array)].slice(0, index.ids.length);

  it('FR-762 setMarked writes one byte per entry and turns the outline on; none or empty turns it off', () => {
    const scene = make();
    expect(scene.material.uniforms.uMarkOn!.value).toBe(0);
    scene.setMarked(new Set([2]));
    expect(marks(scene)).toStrictEqual(new Array(index.ids.length).fill(0).map((_, i) => (i === 2 ? 1 : 0)));
    expect(scene.material.uniforms.uMarkOn!.value).toBe(1);
    scene.setMarked(new Set());
    expect(marks(scene).every((b) => b === 0)).toBe(true);
    expect(scene.material.uniforms.uMarkOn!.value).toBe(0);
    scene.setMarked(new Set([1]));
    scene.setMarked(undefined);
    expect(scene.material.uniforms.uMarkOn!.value).toBe(0);
  });

  it('FR-762 an entry outside 1..E is refused', () => {
    const scene = make();
    expect(() => scene.setMarked(new Set([0]))).toThrow(RangeError);
    expect(() => scene.setMarked(new Set([index.ids.length]))).toThrow(RangeError);
  });

  it('NFR-210 marking touches no other texture and the shader reads the marks only behind the gate', () => {
    const scene = make();
    const before = [scene.textures.index, scene.textures.kinds, scene.textures.owners, scene.textures.colors].map((t) => t.version);
    scene.setMarked(new Set([1, 2]));
    expect([scene.textures.index, scene.textures.kinds, scene.textures.owners, scene.textures.colors].map((t) => t.version)).toStrictEqual(before);
    expect(FRAGMENT_SHADER).toContain('uMarkOn != 0 && fillKind == 1 && byteAt(uMarked, a) != 0');
    // Every read of the marks sits inside that one gated block.
    const reads = FRAGMENT_SHADER.split('uMarked,').length - 1;
    expect(reads).toBe(2);
  });
});

describe('spec 042 who asks for the capture marks (FR-767, FR-768)', () => {
  it('FR-767 only a round capture of a recorded round outlines land and quiets names; a full map or round 0 passes neither', () => {
    const page = read('ui/capture-main.ts');
    expect(page).toContain("request.frame === 'round' && data.record !== undefined");
    expect(page).toContain('round === undefined ? {} : { annexedIds, quietNames: true }');
  });

  it('FR-767 no other page asks for them', () => {
    for (const file of ['ui/entry.ts', 'ui/enter.ts', 'ui/live-panel.ts', 'ui/live-main.ts', 'ui/main.ts']) {
      const text = read(file);
      expect(text, file).not.toContain('annexedIds');
      expect(text, file).not.toContain('quietNames');
    }
  });

  it('FR-768 the capture reads through `loadCapture` only: no request of its own for a round', () => {
    const page = read('ui/capture-main.ts');
    expect(page.match(/loadCapture\(/g)).toHaveLength(1);
    expect(page).not.toMatch(/readState|readRecord|fetch\(/);
  });
});
