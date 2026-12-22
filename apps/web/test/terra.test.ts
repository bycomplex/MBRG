// Terra incognita (spec 010 FR-368): the parchment that shows where the map does not cover the screen. Pure geometry: which screen
// rectangles lie outside the image and where the texture sits so it stays fixed to the ground when the camera moves.
import { describe, expect, it } from 'vitest';
import { mapToScreen, type Camera, type ImageSize, type Viewport } from '../src/core/camera';
import { terraBands, type ScreenRect } from '../src/core/terra';

const image: ImageSize = { w: 2048, h: 1024 };

/** A small deterministic generator (no Math.random in tests that must be repeatable). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const area = (r: ScreenRect): number => r.w * r.h;
const overlap = (a: ScreenRect, b: ScreenRect): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The part of the image that is on screen, from the camera maths of the viewer (independent of the module under test). */
function imageOnScreen(camera: Camera, viewport: Viewport): ScreenRect {
  const a = mapToScreen(camera, { x: 0, y: 0 }, viewport);
  const b = mapToScreen(camera, { x: image.w, y: image.h }, viewport);
  const x0 = Math.max(0, a.sx);
  const y0 = Math.max(0, a.sy);
  const x1 = Math.min(viewport.width, b.sx);
  const y1 = Math.min(viewport.height, b.sy);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

describe('FR-368 the bands outside the map', () => {
  it('FR-368 with the whole map inside the viewport there are four bands: above, below, left and right of the map', () => {
    const viewport = { width: 1000, height: 800 };
    const camera: Camera = { x: 1024, y: 512, scale: 0.25 };
    const bands = terraBands(camera, viewport, image);
    expect(bands).toHaveLength(4);
    for (const band of bands) expect(area(band)).toBeGreaterThan(0);
  });

  it('FR-368 a view that lies wholly inside the map has no band', () => {
    expect(terraBands({ x: 1024, y: 512, scale: 1 }, { width: 800, height: 600 }, image)).toStrictEqual([]);
  });

  it('FR-368 over 300 fractional cameras and DPRs 1, 1.25, 1.5, 2 the bands align to device pixels and overlap the map edge inwards with no gap', () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const next = lcg(20261027 + Math.round(dpr * 100));
      for (let i = 0; i < 300; i++) {
        const viewport = { width: 200 + Math.floor(next() * 1800), height: 200 + Math.floor(next() * 900) };
        const camera: Camera = { x: -500 + next() * 3000, y: -500 + next() * 2000, scale: 0.05 + next() * 3 };
        const bands = terraBands(camera, viewport, image, dpr);
        const visible = imageOnScreen(camera, viewport);
        const total = bands.reduce((sum, b) => sum + area(b), 0) + area(visible);
        // Because bands round inwards by < 1 device px on each visible edge, total is always >= viewport area (never a gap!).
        expect(total, `dpr ${dpr} camera ${i}`).toBeGreaterThanOrEqual(viewport.width * viewport.height - 1e-6);
        for (const band of bands) {
          expect(band.x).toBeGreaterThanOrEqual(-1e-9);
          expect(band.y).toBeGreaterThanOrEqual(-1e-9);
          expect(band.x + band.w).toBeLessThanOrEqual(viewport.width + 1e-9);
          expect(band.y + band.h).toBeLessThanOrEqual(viewport.height + 1e-9);
          expect(area(band)).toBeGreaterThan(0);
          // Every edge that lies strictly inside the viewport is snapped to a device pixel.
          if (band.x > 0) expect(band.x * dpr).toBeCloseTo(Math.round(band.x * dpr), 6);
          if (band.y > 0) expect(band.y * dpr).toBeCloseTo(Math.round(band.y * dpr), 6);
          if (band.x + band.w < viewport.width) expect((band.x + band.w) * dpr).toBeCloseTo(Math.round((band.x + band.w) * dpr), 6);
          if (band.y + band.h < viewport.height) expect((band.y + band.h) * dpr).toBeCloseTo(Math.round((band.y + band.h) * dpr), 6);
        }
        for (let a = 0; a < bands.length; a++) for (let b = a + 1; b < bands.length; b++) expect(overlap(bands[a]!, bands[b]!), `camera ${i}`).toBeLessThan(1e-6);
      }
    }
  });

  it('FR-368 a map that has left the screen entirely makes the whole viewport one band', () => {
    const viewport = { width: 800, height: 600 };
    const bands = terraBands({ x: 9000, y: 9000, scale: 1 }, viewport, image);
    expect(bands.reduce((sum, b) => sum + area(b), 0)).toBeCloseTo(800 * 600, 6);
    expect(bands).toHaveLength(1);
  });
});
