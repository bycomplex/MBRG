import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { CAPTURE_CAPTION_HEIGHT, FINAL_MARKER_PAD, FINAL_MARGIN, finalCamera, winnerCaptionOf } from '../src/core/capture';
import type { Box } from '../src/core/tour-camera';
import { STRINGS } from '../src/core/strings';
import { buildWinnerCaption } from '../src/ui/capture-caption';
import captureMainSource from '../src/ui/capture-main.ts?raw';
import captureCaptionSource from '../src/ui/capture-caption.ts?raw';
import { allWithClass, firstWithClass, installFakeDom, type FakeDocument, type FakeElement } from './helpers/fake-dom';
import { languageViolations } from './helpers/scan';

// The final capture: the winner's caption bar (`<winner> gana la partida`) with the same flag or colour swatch fallback as rounds.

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
const WIN: Rgb = [0, 255, 0];
const color = (rgb: Rgb): string => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;

let doc: FakeDocument;

beforeEach(() => {
  doc = installFakeDom(1600, 900).doc;
});

const AREA = { width: 1600, height: 900 };
const VISIBLE = AREA.height - CAPTURE_CAPTION_HEIGHT;
const IMAGE = (w: number, h: number) => ({ w, h });

function screenOf(camera: ReturnType<typeof finalCamera>, x: number, y: number): { x: number; y: number } {
  return { x: (x - camera.x) * camera.scale + AREA.width / 2, y: (y - camera.y) * camera.scale + AREA.height / 2 };
}

function expectLandInside(camera: ReturnType<typeof finalCamera>, land: Box, pad = 0): void {
  const topLeft = screenOf(camera, land.x0, land.y0);
  const bottomRight = screenOf(camera, land.x1, land.y1);
  expect(topLeft.x).toBeGreaterThanOrEqual(pad - 1e-6);
  expect(topLeft.y).toBeGreaterThanOrEqual(pad - 1e-6);
  expect(bottomRight.x).toBeLessThanOrEqual(AREA.width - pad + 1e-6);
  expect(bottomRight.y).toBeLessThanOrEqual(VISIBLE - pad + 1e-6);
  expect(bottomRight.y).toBeLessThanOrEqual(VISIBLE - 1e-6);
}

describe('the final capture framing', () => {
  it('a wide map frames the land with the 4 % margin and centres it above the caption', () => {
    const land: Box = { x0: 500, y0: 200, x1: 3500, y1: 800 };
    const camera = finalCamera(land, IMAGE(4000, 1000), AREA);
    expect(camera.scale).toBeCloseTo(AREA.width / ((land.x1 - land.x0) * (1 + 2 * FINAL_MARGIN)), 9);
    const centre = screenOf(camera, (land.x0 + land.x1) / 2, (land.y0 + land.y1) / 2);
    expect(centre.x).toBeCloseTo(AREA.width / 2, 6);
    expect(centre.y).toBeCloseTo(VISIBLE / 2, 6);
    expectLandInside(camera, land, FINAL_MARKER_PAD);
    const left = screenOf(camera, land.x0, 0).x;
    expect(left).toBeCloseTo(FINAL_MARGIN * (land.x1 - land.x0) * camera.scale, 6);
  });

  it('a tall map fits the land height above the caption with the same margin', () => {
    const land: Box = { x0: 200, y0: 500, x1: 800, y1: 3500 };
    const camera = finalCamera(land, IMAGE(1000, 4000), AREA);
    expect(camera.scale).toBeCloseTo(VISIBLE / ((land.y1 - land.y0) * (1 + 2 * FINAL_MARGIN)), 9);
    const centre = screenOf(camera, (land.x0 + land.x1) / 2, (land.y0 + land.y1) / 2);
    expect(centre.x).toBeCloseTo(AREA.width / 2, 6);
    expect(centre.y).toBeCloseTo(VISIBLE / 2, 6);
    expectLandInside(camera, land, FINAL_MARKER_PAD);
    const top = screenOf(camera, 0, land.y0).y;
    const above = top;
    expect(above).toBeCloseTo(FINAL_MARGIN * (land.y1 - land.y0) * camera.scale, 6);
  });

  it('land touching the map edge stays whole above the caption; the map edge may show at the sides', () => {
    const image = IMAGE(2000, 1200);
    const land: Box = { x0: 0, y0: 0, x1: 1900, y1: image.h };
    const camera = finalCamera(land, image, AREA);
    expectLandInside(camera, land, FINAL_MARKER_PAD);
    const bottom = screenOf(camera, 0, land.y1).y;
    expect(bottom).toBeLessThanOrEqual(VISIBLE - FINAL_MARKER_PAD + 1e-6);
    // The land's own framing wins over hiding the map edge where the margin needs it.
    const left = screenOf(camera, land.x0, 0).x;
    expect(left).toBeGreaterThanOrEqual(FINAL_MARKER_PAD - 1e-6);
  });

  it('an island in the bottom corner stays whole above the caption, with room for its marker', () => {
    const land: Box = { x0: 200, y0: 200, x1: 1970, y1: 1170 };
    const camera = finalCamera(land, IMAGE(2000, 1200), AREA);
    expectLandInside(camera, land, FINAL_MARKER_PAD);
    const island = screenOf(camera, land.x1, land.y1);
    expect(island.x).toBeLessThanOrEqual(AREA.width - FINAL_MARKER_PAD + 1e-6);
    expect(island.y).toBeLessThanOrEqual(VISIBLE - FINAL_MARKER_PAD + 1e-6);
    // The 16 px island marker box is still well above the caption bar.
    expect(island.y + 8).toBeLessThan(VISIBLE);
  });
});

describe('the final capture caption', () => {
  it('uses the strings module for the winner verb', () => {
    expect(STRINGS.captureWinnerVerb).toBe('gana la partida');
    expect(winnerCaptionOf('Francia')).toStrictEqual({ winner: 'Francia', verb: 'gana la partida' });
  });

  it('a flagless map shows the colour swatch, the winner name and that they win the match', () => {
    const bar = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: undefined,
    }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(3);
    const swatch = bar.children[0]!;
    expect(swatch.className).toBe('');
    expect(swatch.style.cssText).toContain('width:26px');
    expect(swatch.style.cssText).toContain('height:26px');
    expect(swatch.style.cssText).toContain('border:3px solid #fff');
    expect(swatch.style.cssText).toContain(`background:${color(WIN)}`);
    expect(bar.children[1]!.textContent).toBe('Dos');
    expect(bar.children[2]!.textContent).toBe('gana la partida');
    expect(allWithClass(bar, 'caption-flag')).toHaveLength(0);
  });

  it('a flagged map shows the winner flag, the winner name and that they win the match', () => {
    const bar = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: { presentation: FLAGGED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(3);
    const icon = bar.children[0]!;
    expect(icon.className).toBe('caption-flag');
    const frame = firstWithClass(icon, 'caption-flag-frame')!;
    expect(frame.style.border).toBe(`2px solid ${color(WIN)}`);
    expect(frame.style.backgroundImage).toBe('url("blob:flags")');
    expect(frame.style.backgroundPosition).toBe('-84px 0px');
    expect(bar.children[1]!.textContent).toBe('Dos');
    expect(bar.children[2]!.textContent).toBe('gana la partida');
  });

  it('a winner without a flag (or a failed atlas) falls back to the colour swatch', () => {
    const mixed = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: { presentation: MIXED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(mixed.children[0]!.className).toBe('caption-swatch-aligned');
    expect(mixed.children[0]!.style.background).toBe(color(WIN));
    const failed = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: { presentation: FLAGGED, descriptor: DESC, atlasUrl: undefined },
    }) as unknown as FakeElement;
    expect(failed.children[0]!.className).toBe('caption-swatch-aligned');
    expect(failed.children[0]!.style.background).toBe(color(WIN));
    expect(allWithClass(failed, 'caption-flag')).toHaveLength(0);
  });
});

describe('the final capture wiring', () => {
  it('the capture page builds the winner caption through the helper and has no sentence of its own', () => {
    const main = captureMainSource.replace(/\/\/.*$/gm, '');
    expect(main).toContain('winnerCaptionOf(');
    expect(main).toContain('buildWinnerCaption(');
    expect(main).toContain("request.frame === 'final'");
    expect(main).not.toMatch(/gana la partida/);
    expect(languageViolations(captureMainSource)).toStrictEqual([]);
    expect(languageViolations(captureCaptionSource)).toStrictEqual([]);
  });
});
