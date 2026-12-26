import { describe, expect, it, vi } from 'vitest';
import { drawable, frameOf, instantLabels, labelAlpha, labelsAt, screenFrame } from '../src/core/label-frame';
import type { AnyLabelDraw, FactionLabelInput, FrameData, LabelDraw, RoundLabels, ShapedDraw, StepLabels, TerritoryLabelInput } from '../src/core/label-frame';
import type { LabelBox } from '../src/core/label-layout';
import { LABEL_PARAMS } from '../src/core/label-params';
import type { ArcFrame, ShapedFrame, StraightFrame } from '../src/core/label-shape';

const P = LABEL_PARAMS;
const FS = [0, 0.25, 0.5, 0.75, 1];

// ---- drawn-frame fixtures (binary-exact numbers, so interpolated values compare with toStrictEqual) ----
const box = (x0: number, y0: number, h: number, w: number): LabelBox => ({ x0, y0, h, w });
const straight = (cx: number, cy: number, angle: number, h: number, w: number): StraightFrame => ({ shape: 'straight', cx, cy, angle, h, w });
const arc = (cx: number, cy: number, bend: number): ArcFrame => ({ shape: 'arc', cx, cy, angle: 0, h: 8, w: 40, bend, radius: 200 });

type Spec = LabelBox | ShapedFrame | undefined;
function factionOf(faction: number, text: string, aspect: number, spec: Spec): FactionLabelInput {
  if (spec === undefined) return { faction, text, box: undefined, aspect };
  if ('shape' in spec) return { faction, text, box: undefined, aspect, frame: spec };
  return { faction, text, box: spec, aspect };
}
function territoryOf(entry: number, spec: Spec): TerritoryLabelInput {
  const text = `T${String(entry)}`;
  if (spec === undefined) return { entry, text, box: undefined };
  if ('shape' in spec) return { entry, text, box: undefined, frame: spec };
  return { entry, text, box: spec };
}

const HZ = box(300, 300, 8, 20); // aspect 2.5, centre (310, 304)
const ST = straight(200, 224, 90, 40, 100); // aspect 2.5

/** Factions: 1 eliminated, 2 absorber (aspect 2.5), 3 bystander. */
function stepOf(a0: Spec, a1: Spec, over: { e?: Spec; c0?: Spec; c1?: Spec; t0?: Spec; t1?: Spec } = {}): StepLabels {
  const e = 'e' in over ? over.e : box(100, 100, 20, 60);
  const c0 = 'c0' in over ? over.c0 : box(500, 500, 30, 120);
  const c1 = 'c1' in over ? over.c1 : c0;
  const t0 = 't0' in over ? over.t0 : box(10, 5, 8, 24);
  const t1 = 't1' in over ? over.t1 : t0;
  return {
    earlier: { factions: [factionOf(1, 'Uno', 3, e), factionOf(2, 'Dos', 2.5, a0), factionOf(3, 'Tres', 4, c0)], territories: [territoryOf(1, t0)] },
    later: { factions: [factionOf(2, 'Dos', 2.5, a1), factionOf(3, 'Tres', 4, c1)], territories: [territoryOf(1, t1)] },
    eliminated: 1,
    absorber: 2,
  };
}
const of = (labels: readonly AnyLabelDraw[], text: string): AnyLabelDraw[] => labels.filter((l) => l.text === text);
const one = (labels: readonly AnyLabelDraw[], text: string): AnyLabelDraw => {
  const found = of(labels, text);
  if (found.length !== 1) throw new Error(`expected one label ${text}, got ${String(found.length)}`);
  return found[0]!;
};
const shapedOf = (l: AnyLabelDraw): ShapedDraw => {
  if ('box' in l) throw new Error('not a shaped draw');
  return l;
};
const boxOf = (l: AnyLabelDraw): LabelDraw => {
  if (!('box' in l)) throw new Error('not a box draw');
  return l;
};

describe('FR-210 case (a): both horizontal in-land frames', () => {
  it('FR-210 the absorber interpolates x0, y0 and h linearly and w = h x aspect, as 005 FR-181', () => {
    const input = stepOf(box(300, 300, 10, 25), box(200, 220, 50, 125));
    expect(boxOf(one(labelsAt(input, 0), 'Dos')).box).toStrictEqual(box(300, 300, 10, 25));
    expect(boxOf(one(labelsAt(input, 0.25), 'Dos')).box).toStrictEqual(box(275, 280, 20, 50));
    expect(boxOf(one(labelsAt(input, 0.5), 'Dos')).box).toStrictEqual(box(250, 260, 30, 75));
    expect(boxOf(one(labelsAt(input, 0.75), 'Dos')).box).toStrictEqual(box(225, 240, 40, 100));
    expect(boxOf(one(labelsAt(input, 1), 'Dos')).box).toStrictEqual(box(200, 220, 50, 125));
    for (const f of FS) expect(one(labelsAt(input, f), 'Dos').factor).toBe(1);
  });
});

describe('FR-210 case (b): horizontal and straight frames', () => {
  it('FR-210 a horizontal frame to a straight frame: centre, h and angle interpolate, w = h x aspect, factor 1', () => {
    const input = stepOf(HZ, ST);
    const at = (f: number): ShapedDraw => shapedOf(one(labelsAt(input, f), 'Dos'));
    expect(at(0.25).frame).toStrictEqual(straight(282.5, 284, 22.5, 16, 40));
    expect(at(0.5).frame).toStrictEqual(straight(255, 264, 45, 24, 60));
    expect(at(0.75).frame).toStrictEqual(straight(227.5, 244, 67.5, 32, 80));
    for (const f of [0.25, 0.5, 0.75]) {
      expect(at(f).factor).toBe(1);
      expect(at(f).role).toBe('faction');
      expect(at(f).ink).toStrictEqual([255, 255, 255]);
      expect(at(f).halo).toStrictEqual([0, 0, 0]);
    }
  });

  it('FR-210 a straight frame to a horizontal frame is the same interpolation the other way', () => {
    const input = stepOf(ST, HZ);
    const at = (f: number): ShapedDraw => shapedOf(one(labelsAt(input, f), 'Dos'));
    expect(at(0.25).frame).toStrictEqual(straight(227.5, 244, 67.5, 32, 80));
    expect(at(0.5).frame).toStrictEqual(straight(255, 264, 45, 24, 60));
    expect(at(0.75).frame).toStrictEqual(straight(282.5, 284, 22.5, 16, 40));
  });

  it('FR-210 at f = 0 and f = 1 case (b) draws the endpoint frame itself: a horizontal endpoint is a box label', () => {
    const forward = stepOf(HZ, ST);
    expect(labelsAt(forward, 0)).toStrictEqual(instantLabels(forward.earlier));
    expect(labelsAt(forward, 1)).toStrictEqual(instantLabels(forward.later));
    expect(boxOf(one(labelsAt(forward, 0), 'Dos')).box).toStrictEqual(HZ);
    expect(shapedOf(one(labelsAt(forward, 1), 'Dos')).frame).toStrictEqual(ST);
    const reverse = stepOf(ST, HZ);
    expect(boxOf(one(labelsAt(reverse, 1), 'Dos')).box).toStrictEqual(HZ);
    expect(shapedOf(one(labelsAt(reverse, 0), 'Dos')).frame).toStrictEqual(ST);
  });

  it('FR-210 the angle goes from +90 to -75 through 0 without wrapping', () => {
    const input = stepOf(straight(100, 100, 90, 8, 20), straight(100, 100, -75, 8, 20));
    const angle = (f: number): number => shapedOf(one(labelsAt(input, f), 'Dos')).frame.angle;
    expect(angle(0.25)).toBe(48.75);
    expect(angle(0.5)).toBe(7.5);
    expect(angle(0.75)).toBe(-33.75);
    expect(angle(0)).toBe(90);
    expect(angle(1)).toBe(-75);
    const back = stepOf(straight(100, 100, -75, 8, 20), straight(100, 100, 90, 8, 20));
    expect(shapedOf(one(labelsAt(back, 0.5), 'Dos')).frame.angle).toBe(7.5);
  });

  it('FR-210 two straight frames keep the shape straight and w = h x the later aspect', () => {
    const input = stepOf(straight(100, 100, 0, 8, 20), straight(120, 80, 60, 16, 40));
    const frame = shapedOf(one(labelsAt(input, 0.5), 'Dos')).frame;
    expect(frame).toStrictEqual(straight(110, 90, 30, 12, 30));
  });
});

describe('FR-210 case (c): arcs, off-land boxes and one-sided frames crossfade', () => {
  it('FR-210 an arc pair draws the earlier frame at 1 - f and the later one at f, factor 0 omitted', () => {
    const e = arc(100, 100, 30);
    const l = arc(160, 120, -30);
    const input = stepOf(e, l);
    expect(of(labelsAt(input, 0), 'Dos')).toHaveLength(1);
    expect(of(labelsAt(input, 1), 'Dos')).toHaveLength(1);
    for (const f of [0.25, 0.5, 0.75]) {
      const pair = of(labelsAt(input, f), 'Dos').map(shapedOf);
      expect(pair.map((d) => [d.frame, d.factor])).toStrictEqual([[e, 1 - f], [l, f]]);
    }
    expect(shapedOf(one(labelsAt(input, 0), 'Dos')).factor).toBe(1);
    expect(shapedOf(one(labelsAt(input, 1), 'Dos')).factor).toBe(1);
  });

  it('FR-210 a horizontal frame next to an arc frame crossfades (an arc never interpolates)', () => {
    const input = stepOf(HZ, arc(160, 120, 30));
    const pair = of(labelsAt(input, 0.5), 'Dos');
    expect(pair).toHaveLength(2);
    expect(boxOf(pair[0]!).box).toStrictEqual(HZ);
    expect(pair[0]!.factor).toBe(0.5);
    expect(shapedOf(pair[1]!).frame.shape).toBe('arc');
  });

  it('FR-210 FR-206 a frame at one round only fades in or out, whichever the shape', () => {
    for (const spec of [HZ, ST, arc(100, 100, 30)] as const) {
      const fadeIn = stepOf(undefined, spec);
      expect(of(labelsAt(fadeIn, 0), 'Dos')).toHaveLength(0);
      for (const f of [0.25, 0.5, 1]) expect(one(labelsAt(fadeIn, f), 'Dos').factor).toBe(f);
      const fadeOut = stepOf(spec, undefined);
      expect(of(labelsAt(fadeOut, 1), 'Dos')).toHaveLength(0);
      for (const f of [0, 0.25, 0.5]) expect(one(labelsAt(fadeOut, f), 'Dos').factor).toBe(1 - f);
    }
    for (const f of FS) expect(of(labelsAt(stepOf(undefined, undefined), f), 'Dos')).toHaveLength(0);
  });
});

describe('FR-211 the other labels of a step', () => {
  it('FR-211 the eliminated faction keeps its earlier drawn frame at 1 - f, whatever the shape', () => {
    for (const spec of [box(100, 100, 20, 60), ST, arc(100, 100, 30)] as const) {
      const input = stepOf(undefined, undefined, { e: spec });
      for (const f of [0, 0.25, 0.5, 0.75]) {
        const l = one(labelsAt(input, f), 'Uno');
        expect(l.factor).toBe(1 - f);
        expect(l).toStrictEqual({ ...one(instantLabels(input.earlier), 'Uno'), factor: 1 - f });
      }
      expect(of(labelsAt(input, 1), 'Uno')).toHaveLength(0);
    }
    expect(of(labelsAt(stepOf(undefined, undefined, { e: undefined }), 0.25), 'Uno')).toHaveLength(0);
  });

  it('FR-211 a third faction whose drawn frame is the same at both rounds is one draw at factor 1', () => {
    const shaped = stepOf(HZ, HZ, { c0: straight(1, 2, 15, 10, 40), c1: straight(1, 2, 15, 10, 40) });
    for (const f of FS) expect(shapedOf(one(labelsAt(shaped, f), 'Tres')).factor).toBe(1);
  });

  it('FR-211 a difference of the frame alone is a difference', () => {
    const frameOnly = stepOf(HZ, HZ, { c0: straight(1, 2, 15, 10, 40), c1: straight(1, 2, 30, 10, 40) });
    expect(of(labelsAt(frameOnly, 0.5), 'Tres')).toHaveLength(2);
    const arcOnly = stepOf(HZ, HZ, { c0: arc(1, 2, 30), c1: arc(1, 2, 60) });
    expect(of(labelsAt(arcOnly, 0.5), 'Tres')).toHaveLength(2);
  });

  it('FR-211 a third faction with a drawn frame at one round only fades with the crossfade', () => {
    const input = stepOf(HZ, HZ, { c0: undefined, c1: box(500, 500, 30, 120) });
    expect(of(labelsAt(input, 0), 'Tres')).toHaveLength(0);
    expect(one(labelsAt(input, 0.25), 'Tres').factor).toBe(0.25);
  });

  it('FR-209 FR-211 a territory label is the same at every f: horizontal, straight or arc', () => {
    for (const spec of [box(10, 5, 8, 24), straight(50, 60, -75, 6, 20), arc(50, 60, -30)] as const) {
      const input = stepOf(HZ, HZ, { t0: spec, t1: spec });
      const first = one(labelsAt(input, 0), 'T1');
      for (const f of [0.25, 0.49, 0.5, 0.75, 1]) expect(one(labelsAt(input, f), 'T1')).toStrictEqual(first);
      expect(first.factor).toBe(1);
      expect(first.role).toBe('territory');
    }
  });

  it('FR-211 the order is factions by index (earlier draw before later), then territories by entry', () => {
    const input = stepOf(arc(100, 100, 30), arc(160, 120, -30), { c0: box(1, 1, 2, 3), c1: box(1, 1, 2, 3) });
    expect(labelsAt(input, 0.25).map((l) => l.text)).toStrictEqual(['Uno', 'Dos', 'Dos', 'Tres', 'T1']);
  });
});

describe('FR-210 FR-211 the whole drawing at the ends and backward', () => {
  const kinds: Spec[] = [undefined, HZ, ST, arc(100, 100, 30), straight(10, 20, -75, 8, 20)];

  it('FR-211 f = 0 gives the instant labels of the earlier round and f = 1 those of the later round, for every pair of drawn frames', () => {
    let pairs = 0;
    for (const a0 of kinds) {
      for (const a1 of kinds) {
        for (const c of [undefined, box(5, 5, 9, 36)] as const) {
          const input = stepOf(a0, a1, { c0: c, c1: c, e: ST });
          expect(labelsAt(input, 0)).toStrictEqual(instantLabels(input.earlier));
          expect(labelsAt(input, 1)).toStrictEqual(instantLabels(input.later));
          pairs++;
        }
      }
    }
    expect(pairs).toBe(50);
  });

  it('FR-181 a backward step is the forward step with f mirrored', () => {
    for (const input of [stepOf(HZ, ST), stepOf(arc(100, 100, 30), box(400, 100, 18, 45)), stepOf(box(300, 300, 10, 25), box(200, 220, 50, 125))]) {
      const ps = [0, 0.125, 0.25, 0.75, 0.875, 1];
      const forward = ps.map((p) => labelsAt(input, p));
      const backward = ps.map((p) => labelsAt(input, 1 - p));
      expect(backward).toStrictEqual([...forward].reverse());
    }
  });

  it('FR-189 the inputs are not changed and the same inputs give the same draws', () => {
    const input = stepOf(arc(100, 100, 30), box(400, 100, 18, 45));
    const snapshot = JSON.stringify([input.earlier, input.later]);
    expect(labelsAt(input, 0.37)).toStrictEqual(labelsAt(input, 0.37));
    expect(JSON.stringify([input.earlier, input.later])).toBe(snapshot);
  });
});

describe('FR-213 NFR-39 steps are pure functions of their inputs', () => {
  it('FR-213 NFR-39 labelsAt, instantLabels, frameOf and screenFrame give equal results while Math.random, Date.now and performance.now throw', () => {
    const input = stepOf(arc(100, 100, 30), box(400, 100, 18, 45), { c0: straight(1, 2, 15, 10, 40), c1: straight(1, 2, 30, 10, 40) });
    const run = (): unknown[] => [...FS.map((f) => labelsAt(input, f)), instantLabels(input.later), labelsAt(stepOf(HZ, ST), 0.5).map(frameOf), screenFrame(frameOf(boxOf(one(instantLabels(input.later), 'Dos'))), { x: 1, y: 2, scale: 3 }, { width: 8, height: 6 })];
    const normal = run();
    const boom = (): never => {
      throw new Error('forbidden');
    };
    const spies = [vi.spyOn(Math, 'random').mockImplementation(boom), vi.spyOn(Date, 'now').mockImplementation(boom), vi.spyOn(performance, 'now').mockImplementation(boom)];
    try {
      expect(run()).toStrictEqual(normal);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('FR-189 instant labels with shaped frames', () => {
  it('FR-212 an instant label is a box label for a horizontal input and a shaped draw otherwise; none is left out', () => {
    const round: RoundLabels = {
      factions: [factionOf(1, 'A', 3, box(1, 2, 3, 9)), factionOf(2, 'B', 3, ST), factionOf(4, 'D', 3, undefined), factionOf(5, 'E', 3, arc(1, 1, -30))],
      territories: [territoryOf(2, ST), territoryOf(1, box(1, 1, 2, 6)), territoryOf(3, undefined)],
    };
    const labels = instantLabels(round);
    expect(labels.map((l) => l.text)).toStrictEqual(['A', 'B', 'E', 'T1', 'T2']);
    expect(labels.every((l) => l.factor === 1)).toBe(true);
    expect(Object.keys(boxOf(labels[0]!)).sort()).toStrictEqual(['box', 'factor', 'halo', 'ink', 'role', 'text']);
    expect(Object.keys(shapedOf(labels[1]!)).sort()).toStrictEqual(['factor', 'frame', 'halo', 'ink', 'role', 'text']);
    expect(shapedOf(labels[2]!).frame.shape).toBe('arc');
    expect(shapedOf(labels[4]!).role).toBe('territory');
  });
});

describe('FR-212 frame data for the rendering part', () => {
  it('FR-212 a box label gives horizontal, its centre, angle 0, curvature 0, h and w', () => {
    const draw: LabelDraw = { text: 't', role: 'faction', box: box(10, 20, 4, 12), factor: 1, ink: [255, 255, 255], halo: [0, 0, 0] };
    const expected: FrameData = { shape: 'horizontal', cx: 16, cy: 22, angle: 0, curvature: 0, h: 4, w: 12 };
    expect(frameOf(draw)).toStrictEqual(expected);
  });

  it('FR-212 a straight frame gives its centre, angle and size, curvature 0', () => {
    const d: ShapedDraw = { text: 't', role: 'territory', frame: straight(5, 6, -75, 7, 21), factor: 1, ink: [255, 255, 255], halo: [0, 0, 0] };
    expect(frameOf(d)).toStrictEqual({ shape: 'straight', cx: 5, cy: 6, angle: -75, curvature: 0, h: 7, w: 21 });
  });

  it('FR-212 an arc frame gives the curvature 1 / R with the sign of the bend', () => {
    const mk = (bend: number): ShapedDraw => ({ text: 't', role: 'faction', frame: arc(5, 6, bend), factor: 1, ink: [255, 255, 255], halo: [0, 0, 0] });
    expect(frameOf(mk(30))).toStrictEqual({ shape: 'arc', cx: 5, cy: 6, angle: 0, curvature: 1 / 200, h: 8, w: 40 });
    expect(frameOf(mk(-60))).toStrictEqual({ shape: 'arc', cx: 5, cy: 6, angle: 0, curvature: -1 / 200, h: 8, w: 40 });
  });

  it('FR-212 the screen frame has the centre on screen, h and w times the scale and the curvature over the scale', () => {
    const vp = { width: 800, height: 600 };
    const cam = { x: 100, y: 50, scale: 4 };
    const f: FrameData = { shape: 'arc', cx: 110, cy: 60, angle: 30, curvature: -1 / 200, h: 5, w: 15 };
    expect(screenFrame(f, cam, vp)).toStrictEqual({ shape: 'arc', cx: (110 - 100) * 4 + 400, cy: (60 - 50) * 4 + 300, angle: 30, curvature: -1 / 200 / 4, h: 20, w: 60 });
    const centred = screenFrame({ shape: 'horizontal', cx: 100, cy: 50, angle: 0, curvature: 0, h: 1, w: 2 }, cam, vp);
    expect([centred.cx, centred.cy]).toStrictEqual([400, 300]);
  });
});

describe('FR-208 shaped labels follow the 005 opacity, factor and minimum height rules', () => {
  const draw = (frame: ShapedFrame, factor = 1): ShapedDraw => ({ text: 't', role: 'territory', frame, factor, ink: [255, 255, 255], halo: [0, 0, 0] });

  it('FR-208 a shaped label is drawable at P screen pixels of frame height and not below it', () => {
    const s = 2;
    expect(drawable(draw(straight(0, 0, 90, P.minPx / s, 40)), s, P)).toBe(true);
    expect(drawable(draw(straight(0, 0, 90, P.minPx / s - 0.01, 40)), s, P)).toBe(false);
    expect(drawable(draw(arc(0, 0, 30), 1), 100, P)).toBe(true);
  });

  it('FR-208 the alpha of any draw is the role opacity times the factor, and factor 0 is not drawable', () => {
    const s = (P.fadeStart + P.fadeFull) / 2;
    expect(labelAlpha(draw(straight(0, 0, 0, 10, 40), 0.4), s, P)).toBeCloseTo(0.2, 12);
    expect(drawable(draw(straight(0, 0, 0, 100, 40), 0), P.fadeFull + 1, P)).toBe(false);
  });
});
