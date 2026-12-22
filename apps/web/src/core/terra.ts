// Terra incognita (spec 010 FR-368, ground changed by spec 015 FR-422): the table that shows where the map does not cover the screen.
// Pure geometry: the screen rectangles that lie outside the image. The colours and the edge fade are in `table.ts`.
import { mapToScreen } from './camera';
import type { Camera, ImageSize, Viewport } from './camera';

export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Snaps the visible map rectangle edges inwards to device pixels so the surrounding dark bands
 * slightly overlap the map edge and never leave a sub-pixel seam showing the canvas underneath.
 */
export function snapMapEdges(
  camera: Camera,
  viewport: Viewport,
  image: ImageSize,
  dpr = 1,
): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly raw: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } } {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const a = mapToScreen(camera, { x: 0, y: 0 }, viewport);
  const b = mapToScreen(camera, { x: image.w, y: image.h }, viewport);
  const left = a.sx > 0 ? Math.min(viewport.width, Math.ceil(a.sx * ratio) / ratio) : 0;
  const top = a.sy > 0 ? Math.min(viewport.height, Math.ceil(a.sy * ratio) / ratio) : 0;
  const right = b.sx < viewport.width ? Math.max(0, Math.floor(b.sx * ratio) / ratio) : viewport.width;
  const bottom = b.sy < viewport.height ? Math.max(0, Math.floor(b.sy * ratio) / ratio) : viewport.height;
  return { left, top, right, bottom, raw: { x0: a.sx, y0: a.sy, x1: b.sx, y1: b.sy } };
}

/**
 * The parts of the viewport that the image does not cover, as at most four rectangles of screen pixels that do not overlap: above
 * the map, below it, and left and right of it between those two. Edges are rounded inwards to device pixels (`dpr`) so no sub-pixel
 * seam shows between the map and the dark bands. A viewport wholly inside the map has none; a map that is not on screen at all
 * gives the whole viewport as one band.
 */
export function terraBands(camera: Camera, viewport: Viewport, image: ImageSize, dpr = 1): ScreenRect[] {
  const { left, top, right, bottom } = snapMapEdges(camera, viewport, image, dpr);
  const whole: ScreenRect = { x: 0, y: 0, w: viewport.width, h: viewport.height };
  if (right <= left || bottom <= top) return [whole];
  const bands: ScreenRect[] = [
    { x: 0, y: 0, w: viewport.width, h: top },
    { x: 0, y: bottom, w: viewport.width, h: viewport.height - bottom },
    { x: 0, y: top, w: left, h: bottom - top },
    { x: right, y: top, w: viewport.width - right, h: bottom - top },
  ];
  return bands.filter((band) => band.w > 0 && band.h > 0);
}
