import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCaptureAtlas } from '../src/ui/capture-load';
import { buildCaption } from '../src/ui/capture-caption';
import type { LiveNet } from '../src/ui/live-net';
import captureLoadSource from '../src/ui/capture-load.ts?raw';
import captureMainSource from '../src/ui/capture-main.ts?raw';
import captureCaptionSource from '../src/ui/capture-caption.ts?raw';
import { allWithClass, firstWithClass, installFakeDom, type FakeDocument, type FakeElement } from './helpers/fake-dom';
import { languageViolations } from './helpers/scan';

// Spec 050 T8: the round-capture caption shows the Option 3 flag of the absorber and of the annexed faction on flagged maps, falls
// back to a colour swatch per side when one is unflagged or the atlas fails, and makes zero flag requests on flagless maps, round 0
// and full-map captures (FR-927, NFR-264, NFR-265).

const DESC: FlagsDescriptor = { file: 'flags.png', width: 64, height: 42, columns: 4, count: 6, sha256: 'b'.repeat(64) };
const FLAGGED: PresentationData = {
  factions: [
    { id: 1, name: 'Uno', flag: 0 },
    { id: 2, name: 'Dos', flag: 2 },
  ],
  territories: [],
  flags: DESC,
};
const MIXED: PresentationData = {
  factions: [{ id: 1, name: 'Uno', flag: 0 }, { id: 2, name: 'Dos' }],
  territories: [],
  flags: DESC,
};
const FLAGLESS: PresentationData = {
  factions: [{ id: 1, name: 'Uno' }, { id: 2, name: 'Dos' }],
  territories: [],
};
const BYTES = new Uint8Array([1, 2, 3]);
const ABS: Rgb = [255, 0, 0];
const ANN: Rgb = [0, 255, 0];
const PARTS = { absorber: 'Uno', verb: 'anexa', annexed: 'Dos' };

function fakeNet(result: Uint8Array | undefined): { net: LiveNet; calls: string[] } {
  const calls: string[] = [];
  const net: LiveNet = {
    readPublic: () => Promise.reject(new Error('unused')),
    readState: () => Promise.reject(new Error('unused')),
    readRecord: () => Promise.reject(new Error('unused')),
    readMapFiles: () => Promise.reject(new Error('unused')),
    readFlagAtlas: async (source, descriptor) => {
      calls.push(`${'mapId' in source ? source.mapId : source.matchId}:${descriptor.file}`);
      return result;
    },
    openStream: () => Promise.reject(new Error('unused')),
  };
  return { net, calls };
}

describe('FR-927 FR-915 one verified atlas request only for a flagged round capture', () => {
  it('FR-927 a flagged round capture round >= 1 reads the atlas once', async () => {
    const { net, calls } = fakeNet(BYTES);
    const got = await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round: 2, frame: 'round' }, { mapId: 'world' }, FLAGGED);
    expect(got).toStrictEqual({ descriptor: DESC, bytes: BYTES });
    expect(calls).toStrictEqual(['world:flags.png']);
  });

  it('FR-927 round 1 is included', async () => {
    const { net, calls } = fakeNet(BYTES);
    expect(await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round: 1, frame: 'round' }, { mapId: 'world' }, FLAGGED)).toBeDefined();
    expect(calls).toHaveLength(1);
  });

  it('FR-927 a failed atlas is undefined after one request (the caption falls back per side)', async () => {
    const { net, calls } = fakeNet(undefined);
    expect(await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round: 3, frame: 'round' }, { mapId: 'world' }, FLAGGED)).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it('NFR-264 round 0 makes zero flag requests', async () => {
    const { net, calls } = fakeNet(BYTES);
    expect(await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round: 0, frame: 'round' }, { mapId: 'world' }, FLAGGED)).toBeUndefined();
    expect(calls).toStrictEqual([]);
  });

  it('FR-927 the final capture of a flagged map reads the atlas once for the winner caption', async () => {
    const { net, calls } = fakeNet(BYTES);
    const got = await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round: 4, frame: 'final' }, { mapId: 'world' }, FLAGGED);
    expect(got).toStrictEqual({ descriptor: DESC, bytes: BYTES });
    expect(calls).toStrictEqual(['world:flags.png']);
  });

  it('NFR-264 a full-map capture makes zero flag requests', async () => {
    const { net, calls } = fakeNet(BYTES);
    expect(await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round: 2, frame: 'full' }, { mapId: 'world' }, FLAGGED)).toBeUndefined();
    expect(calls).toStrictEqual([]);
  });

  it('NFR-264 a flagless map makes zero flag requests', async () => {
    const { net, calls } = fakeNet(BYTES);
    for (const round of [0, 1, 2]) {
      expect(await readCaptureAtlas(net, { matchId: 'm'.repeat(16), round, frame: 'round' }, { mapId: 'dev' }, FLAGLESS)).toBeUndefined();
    }
    expect(calls).toStrictEqual([]);
  });
});

let doc: FakeDocument;

beforeEach(() => {
  doc = installFakeDom(1280, 800).doc;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const color = (rgb: Rgb): string => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;

describe('FR-927 caption bar', () => {
  it('FR-927 FR-765 a flagless map keeps the exact existing caption DOM (absorber swatch, names and verb)', () => {
    const bar = buildCaption({ parts: PARTS, absorberId: 1, annexedId: 2, absorberRgb: ABS, annexedRgb: ANN, flags: undefined }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(4);
    const swatch = bar.children[0]!;
    expect(swatch.className).toBe('');
    expect(swatch.style.cssText).toContain('width:26px');
    expect(swatch.style.cssText).toContain('height:26px');
    expect(swatch.style.cssText).toContain('border:3px solid #fff');
    expect(swatch.style.cssText).toContain(`background:${color(ABS)}`);
    expect(bar.children[1]!.textContent).toBe('Uno');
    expect(bar.children[2]!.textContent).toBe('anexa');
    expect(bar.children[3]!.textContent).toBe('Dos');
    expect(allWithClass(bar, 'caption-flag')).toHaveLength(0);
    expect(allWithClass(bar, 'caption-swatch-aligned')).toHaveLength(0);
  });

  it('FR-927 both flags appear in the caption: absorber flag, absorber, verb, annexed flag, annexed', () => {
    const bar = buildCaption({
      parts: PARTS,
      absorberId: 1,
      annexedId: 2,
      absorberRgb: ABS,
      annexedRgb: ANN,
      flags: { presentation: FLAGGED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(5);
    const left = bar.children[0]!;
    const right = bar.children[3]!;
    expect(left.className).toBe('caption-flag');
    expect(right.className).toBe('caption-flag');
    expect(left.getAttribute('aria-hidden')).toBe('true');
    expect(right.getAttribute('aria-hidden')).toBe('true');
    // The caption reserves the 46 x 32 slot; the frame inside hugs the cell (no bounds: the 3:2 fallback 42 x 28).
    expect([left.style.width, left.style.height]).toStrictEqual(['46px', '32px']);
    const leftFrame = left.children[0]!;
    const rightFrame = right.children[0]!;
    expect(leftFrame.className).toBe('caption-flag-frame');
    expect([leftFrame.style.width, leftFrame.style.height]).toStrictEqual(['42px', '28px']);
    expect(leftFrame.style.border).toBe(`2px solid ${color(ABS)}`);
    expect(rightFrame.style.border).toBe(`2px solid ${color(ANN)}`);
    expect(leftFrame.style.backgroundImage).toBe('url("blob:flags")');
    expect(rightFrame.style.backgroundImage).toBe('url("blob:flags")');
    // 4 columns of 42 x 28: 168 x 56; slot 0 at 0px 0px, slot 2 at -84px 0px.
    expect(leftFrame.style.backgroundSize).toBe('168px 56px');
    expect(leftFrame.style.backgroundPosition).toBe('0px 0px');
    expect(rightFrame.style.backgroundPosition).toBe('-84px 0px');
    expect(bar.children[1]!.textContent).toBe('Uno');
    expect(bar.children[2]!.textContent).toBe('anexa');
    expect(bar.children[4]!.textContent).toBe('Dos');
  });

  it('FR-927 a mixed map falls back to a colour swatch only for the unflagged side, either side', () => {
    const one = buildCaption({
      parts: PARTS,
      absorberId: 1,
      annexedId: 2,
      absorberRgb: ABS,
      annexedRgb: ANN,
      flags: { presentation: MIXED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(one.children[0]!.className).toBe('caption-flag');
    const right = one.children[3]!;
    expect(right.className).toBe('caption-swatch-aligned');
    expect(right.style.width).toBe('46px');
    expect(right.style.height).toBe('32px');
    expect(right.style.background).toBe(color(ANN));
    expect(right.style.backgroundImage).toBeUndefined();
    const two = buildCaption({
      parts: PARTS,
      absorberId: 2,
      annexedId: 1,
      absorberRgb: ANN,
      annexedRgb: ABS,
      flags: { presentation: MIXED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(two.children[0]!.className).toBe('caption-swatch-aligned');
    expect(two.children[0]!.style.background).toBe(color(ANN));
    expect(two.children[3]!.className).toBe('caption-flag');
    expect(firstWithClass(two.children[3]!, 'caption-flag-frame')!.style.backgroundPosition).toBe('0px 0px');
  });

  it('FR-918 FR-927 amendment (user, 2026-12-16): with decoded bounds each caption frame hugs its flag proportions', () => {
    const bar = buildCaption({
      parts: PARTS,
      absorberId: 1,
      annexedId: 2,
      absorberRgb: ABS,
      annexedRgb: ANN,
      flags: {
        presentation: FLAGGED,
        descriptor: DESC,
        atlasUrl: 'blob:flags',
        bounds: [
          { x: 11, y: 0, w: 42, h: 42 }, // slot 0: square 1:1
          { x: 0, y: 0, w: 64, h: 42 },
          { x: 0, y: 5, w: 64, h: 32 }, // slot 2: 2:1
          { x: 0, y: 0, w: 64, h: 42 },
          { x: 0, y: 0, w: 64, h: 42 },
          { x: 0, y: 0, w: 64, h: 42 },
        ],
      },
    }) as unknown as FakeElement;
    const square = firstWithClass(bar, 'caption-flag-frame')!;
    // First frame in the bar is the absorber (slot 0, square): 28 x 28 inside the 46 x 32 slot.
    expect([square.style.width, square.style.height]).toStrictEqual(['28px', '28px']);
    expect(square.style.backgroundPosition).toBe('-7.333px 0px');
    const frames = allWithClass(bar, 'caption-flag-frame');
    const wide = frames[1]!;
    // Annexed (slot 2, 2:1): 42 x 21.
    expect([wide.style.width, wide.style.height]).toStrictEqual(['42px', '21px']);
    expect(wide.style.backgroundPosition).toBe('-84px -3.281px');
  });

  it('FR-927 when the atlas failed both sides fall back to their aligned colour swatches, never an image', () => {
    const bar = buildCaption({
      parts: PARTS,
      absorberId: 1,
      annexedId: 2,
      absorberRgb: ABS,
      annexedRgb: ANN,
      flags: { presentation: FLAGGED, descriptor: DESC, atlasUrl: undefined },
    }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(5);
    const left = bar.children[0]!;
    const right = bar.children[3]!;
    expect(left.className).toBe('caption-swatch-aligned');
    expect(right.className).toBe('caption-swatch-aligned');
    expect(left.style.background).toBe(color(ABS));
    expect(right.style.background).toBe(color(ANN));
    expect(left.style.backgroundImage).toBeUndefined();
    expect(right.style.backgroundImage).toBeUndefined();
    expect(allWithClass(bar, 'caption-flag')).toHaveLength(0);
  });
});

describe('FR-927 wiring and language', () => {
  it('FR-927 capture-main reads the atlas only through readCaptureAtlas and builds the caption through the helper', () => {
    const main = captureMainSource.replace(/\/\/.*$/gm, '');
    expect(main).toContain('readCaptureAtlas(');
    expect(main).toContain('buildCaption(');
    expect(main).toContain('captionOf(');
    expect(main).not.toMatch(/readState|readRecord|fetch\(/);
    expect(main).not.toMatch(/anexa/);
    const load = captureLoadSource.replace(/\/\/.*$/gm, '');
    expect(load).toContain('readCaptureAtlas(');
    expect(load).not.toMatch(/fetch\s*\(/);
  });

  it('NFR-28 the new and touched capture sources are ASCII and use the strings module', () => {
    expect(languageViolations(captureMainSource)).toStrictEqual([]);
    expect(languageViolations(captureLoadSource)).toStrictEqual([]);
    expect(languageViolations(captureCaptionSource)).toStrictEqual([]);
  });
});
