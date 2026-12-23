// Capture mode (spec 038 FR-713 to FR-716): the viewer drawn for a screenshot taken by the bot, with no interface. Pure: the address,
// the annexation frame and the marks are functions of their inputs, so the same (match, round, frame kind) always gives the same framing (NFR-190).
import { initialCamera } from './camera';
import type { Camera, ImageSize, Viewport } from './camera';
import type { PieceIndex } from './regions';
import type { Box } from './tour-camera';
import { STRINGS } from './strings';
import { TOUR_PARAMS } from './tour-params';

/** What a capture shows: the whole map, the annexation of the round, or the finished match (FR-716). */
export type CaptureFrame = 'full' | 'round' | 'final';

export interface CaptureRequest {
  readonly matchId: string;
  readonly round: number;
  readonly frame: CaptureFrame;
}

export type CaptureAddress = { readonly ok: true; readonly request: CaptureRequest } | { readonly ok: false };

const MATCH_ID = /^[A-Za-z0-9_-]{16}$/;
const DIGITS = /^[0-9]{1,9}$/;

/** The one value of a parameter written once, or undefined when it is absent or repeated. */
function single(params: URLSearchParams, name: string): string | undefined {
  const all = params.getAll(name);
  return all.length === 1 ? all[0] : undefined;
}

/** Reads `?capture=1&match=<id>&round=<k>&frame=full|round|final`. Anything else is not a request: the page then signals an error (FR-715). */
export function readCaptureAddress(search: string): CaptureAddress {
  const params = new URLSearchParams(search);
  const matchId = single(params, 'match');
  const round = single(params, 'round');
  const frame = single(params, 'frame');
  if (single(params, 'capture') !== '1' || matchId === undefined || !MATCH_ID.test(matchId)) return { ok: false };
  if (round === undefined || !DIGITS.test(round)) return { ok: false };
  if (frame !== 'full' && frame !== 'round' && frame !== 'final') return { ok: false };
  return { ok: true, request: { matchId, round: Number(round), frame } };
}

/** FR-716: the share of the larger side of the annexation kept as a margin on each side, and the least width of a frame as a share of the map's. */
export const CAPTURE_MARGIN = 0.15;
export const CAPTURE_MIN_WIDTH = 0.2;

/**
 * The smallest half-open rectangle holding every pixel of the wanted entries (entry indices of the dense index), or undefined when
 * none of them has a pixel. One pass over the index image.
 */
export function annexationBox(cells: ArrayLike<number>, width: number, height: number, wanted: ReadonlySet<number>): Box | undefined {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  if (wanted.size === 0) return undefined;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!wanted.has(cells[row + x]!)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? undefined : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Spec 039 FR-732: pieces below this share of total absorber area and farther than `OUTLIER_DISTANCE_FACTOR` times the main span are excluded from round-capture framing. */
export const OUTLIER_AREA_SHARE = 0.02;
export const OUTLIER_DISTANCE_FACTOR = 1.5;
const OUTLIER_MIN_REF_SPAN = 200;

/**
 * Half-open bounding box of the significant (non-outlier) pieces of `wanted` entries (spec 039 FR-732, FR-733).
 * Always keeps the largest piece; also keeps every piece whose area is at least 2% of total wanted area or that
 * lies within 1.5x of the main piece's span. When all pieces are small and comparable in size (island-only faction),
 * the area-share rule naturally retains them so the box is never empty.
 */
export function mainAnnexationBox(pieces: PieceIndex, wanted: ReadonlySet<number>): Box | undefined {
  if (wanted.size === 0) return undefined;
  const list: number[] = [];
  let totalArea = 0;
  let mainP = -1;
  for (let p = 0; p < pieces.entryOf.length; p++) {
    if (!wanted.has(pieces.entryOf[p]!)) continue;
    list.push(p);
    const area = pieces.size[p]!;
    totalArea += area;
    if (mainP === -1 || area > pieces.size[mainP]! || (area === pieces.size[mainP] && pieces.first[p]! < pieces.first[mainP]!)) {
      mainP = p;
    }
  }
  if (mainP === -1) return undefined;

  const mb = mainP * 4;
  const mx0 = pieces.box[mb]!;
  const my0 = pieces.box[mb + 1]!;
  const mx1 = pieces.box[mb + 2]! + 1;
  const my1 = pieces.box[mb + 3]! + 1;
  const maxDist = OUTLIER_DISTANCE_FACTOR * Math.max(mx1 - mx0, my1 - my0, OUTLIER_MIN_REF_SPAN);
  const maxDistSq = maxDist * maxDist;
  const minArea = totalArea * OUTLIER_AREA_SHARE;

  let x0 = mx0;
  let y0 = my0;
  let x1 = mx1;
  let y1 = my1;

  for (const p of list) {
    if (p === mainP) continue;
    const b = p * 4;
    const px0 = pieces.box[b]!;
    const py0 = pieces.box[b + 1]!;
    const px1 = pieces.box[b + 2]! + 1;
    const py1 = pieces.box[b + 3]! + 1;
    const significant = pieces.size[p]! >= minArea;
    if (!significant) {
      const dx = Math.max(0, Math.max(mx0 - px1, px0 - mx1));
      const dy = Math.max(0, Math.max(my0 - py1, py0 - my1));
      if (dx * dx + dy * dy > maxDistSq) continue;
    }
    if (px0 < x0) x0 = px0;
    if (py0 < y0) y0 = py0;
    if (px1 > x1) x1 = px1;
    if (py1 > y1) y1 = py1;
  }

  return { x0, y0, x1, y1 };
}

/** Spec 042: the least width of a round frame as a share of the map's, and how far around the annexed land the absorber's own land counts. */
export const ANNEX_MIN_WIDTH = 0.03;
export const ANNEX_REACH = 0.01;

/**
 * Spec 042: the box of a round capture. It always holds the main pieces of the annexed land (`transferred`, entry indices) and, around
 * them, the part of the absorber's other land that lies within `reach` map units of that box, so the reader sees the conquest and the
 * conqueror's land beside it, never the whole of a far-flung empire. Half-open; undefined when the annexed land has no pixel.
 */
export function annexationFrameBox(pieces: PieceIndex, transferred: ReadonlySet<number>, absorber: ReadonlySet<number>, reach: number): Box | undefined {
  const core = mainAnnexationBox(pieces, transferred);
  if (core === undefined) return undefined;
  const r = Math.max(reach, 0.5 * Math.max(core.x1 - core.x0, core.y1 - core.y0));
  const wx0 = core.x0 - r;
  const wy0 = core.y0 - r;
  const wx1 = core.x1 + r;
  const wy1 = core.y1 + r;
  let { x0, y0, x1, y1 } = core;
  for (let p = 0; p < pieces.entryOf.length; p++) {
    const entry = pieces.entryOf[p]!;
    if (!absorber.has(entry)) continue;
    const b = p * 4;
    const px0 = Math.max(pieces.box[b]!, wx0);
    const py0 = Math.max(pieces.box[b + 1]!, wy0);
    const px1 = Math.min(pieces.box[b + 2]! + 1, wx1);
    const py1 = Math.min(pieces.box[b + 3]! + 1, wy1);
    if (px0 >= px1 || py0 >= py1) continue;
    if (px0 < x0) x0 = px0;
    if (py0 < y0) y0 = py0;
    if (px1 > x1) x1 = px1;
    if (py1 > y1) y1 = py1;
  }
  return { x0, y0, x1, y1 };
}

/**
 * Spec 042 FR-761, FR-769: the box and least width of a round capture. The annexed land and its surroundings when the record names land in
 * the map; otherwise the frame of spec 039 (the absorber's main pieces, at least 20 % of the map's width).
 */
export function roundFrame(
  pieces: PieceIndex,
  transferred: ReadonlySet<number>,
  absorber: ReadonlySet<number>,
  mapWidth: number,
): { readonly box: Box | undefined; readonly minWidth: number } {
  const annexed = annexationFrameBox(pieces, transferred, absorber, ANNEX_REACH * mapWidth);
  if (annexed !== undefined) return { box: annexed, minWidth: ANNEX_MIN_WIDTH };
  return { box: mainAnnexationBox(pieces, absorber), minWidth: CAPTURE_MIN_WIDTH };
}

/** Height of the caption bar over the foot of a capture image, in CSS pixels (shared with capture-caption). */
export const CAPTURE_CAPTION_HEIGHT = 68;

/** Final capture framing: margin around the playable land box, as a share of its larger side, on each side. */
export const FINAL_MARGIN = 0.04;

/** Screen-space padding kept around the playable land so island markers never touch an edge or the caption bar. */
export const FINAL_MARKER_PAD = 12;

const clampNumber = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/**
 * The camera of the final capture: it frames all playable land (`land`, the box of every owned territory) in the visible area
 * above the caption bar, with `FINAL_MARGIN` around it and enough screen padding for the island markers. The land is centred
 * in that visible area; the camera is clamped to the map when that keeps the land inside its frame, and when the shape of the
 * land or the map aspect makes the map edge show, the land frame wins. Without a land box it is the whole map view.
 */
export function finalCamera(land: Box | undefined, image: ImageSize, area: Viewport, captionHeight: number = CAPTURE_CAPTION_HEIGHT): Camera {
  const full = initialCamera(image, area);
  if (land === undefined) return full;
  const visibleHeight = area.height - captionHeight;
  if (!(area.width > 0) || !(visibleHeight > 0) || !(image.w > 0) || !(image.h > 0)) return full;
  const lw = land.x1 - land.x0;
  const lh = land.y1 - land.y0;
  if (!(lw > 0) || !(lh > 0)) return full;
  const margin = FINAL_MARGIN * Math.max(lw, lh);
  const bw = lw + 2 * margin;
  const bh = lh + 2 * margin;
  const pad = FINAL_MARKER_PAD;
  const scale = Math.min(area.width / bw, visibleHeight / bh, (area.width - 2 * pad) / lw, (visibleHeight - 2 * pad) / lh);
  if (!(scale > 0) || !Number.isFinite(scale)) return full;
  // The land centre maps to the centre of the area above the caption; the map's own centre is lower in the canvas.
  const centreX = (land.x0 + land.x1) / 2;
  const centreY = (land.y0 + land.y1) / 2;
  const targetX = centreX;
  const targetY = centreY + captionHeight / (2 * scale);
  // Centre ranges that keep both the 4 % frame and the land (with room for island markers) inside the visible area.
  const halfX = Math.max(0, Math.min((area.width - 2 * pad) / scale - lw, area.width / scale - bw) / 2);
  const halfY = Math.max(0, Math.min((visibleHeight - 2 * pad) / scale - lh, visibleHeight / scale - bh) / 2);
  const allowedX = { min: targetX - halfX, max: targetX + halfX };
  const allowedY = { min: targetY - halfY, max: targetY + halfY };
  let x = targetX;
  let y = targetY;
  if (image.w * scale >= area.width) {
    const mapMin = area.width / (2 * scale);
    const mapMax = image.w - area.width / (2 * scale);
    x = clampNumber(clampNumber(x, mapMin, mapMax), allowedX.min, allowedX.max);
  } else {
    x = clampNumber(x, allowedX.min, allowedX.max);
  }
  if (image.h * scale >= visibleHeight) {
    const mapMin = area.height / (2 * scale);
    const mapMax = image.h - (area.height / 2 - captionHeight) / scale;
    y = clampNumber(clampNumber(y, mapMin, mapMax), allowedY.min, allowedY.max);
  } else {
    y = clampNumber(y, allowedY.min, allowedY.max);
  }
  return { x, y, scale };
}

/** Spec 042 FR-765: the three parts of the caption of a round capture (the verb lives in the strings module). */
export function captionOf(absorber: string, annexed: string): { readonly absorber: string; readonly verb: string; readonly annexed: string } {
  return { absorber, verb: STRINGS.captureAnnexVerb, annexed };
}

/** The caption of the finished match: the winner and the verb that says it wins the match (the verb lives in the strings module). */
export function winnerCaptionOf(winner: string): { readonly winner: string; readonly verb: string } {
  return { winner, verb: STRINGS.captureWinnerVerb };
}

/**
 * The camera of a capture for a drawing area (CSS pixels, no inset). The full map is the viewer's default view. The round frame is the
 * annexation `box` widened by 15 % of its larger side on each side, at least `minWidth` of the map width wide (20 % unless given),
 * grown to the aspect of the area and moved to stay inside the map; a frame the map cannot hold at that aspect is the full map.
 */
export function captureCamera(frame: CaptureFrame, box: Box | undefined, image: ImageSize, area: Viewport, minWidth: number = CAPTURE_MIN_WIDTH): Camera {
  const full = initialCamera(image, area);
  if (frame === 'final') return finalCamera(box, image, area);
  if (frame === 'full' || box === undefined) return full;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const margin = CAPTURE_MARGIN * Math.max(w, h);
  const aspect = area.width / area.height;
  const wide = Math.max(w + 2 * margin, minWidth * image.w, (h + 2 * margin) * aspect);
  const high = wide / aspect;
  if (wide >= image.w || high >= image.h) return full;
  const x = Math.min(Math.max((box.x0 + box.x1) / 2, wide / 2), image.w - wide / 2);
  const y = Math.min(Math.max((box.y0 + box.y1) / 2, high / 2), image.h - high / 2);
  return { x, y, scale: area.width / wide };
}

/** What a capture of a round marks, as the reveal tours end: the absorber lit (its land now holds the victim's) and the rest dimmed. Round 0 has none. */
export function captureMarks(round: number, absorber: number | undefined): { readonly lit: readonly number[]; readonly dim: number } | undefined {
  if (round < 1 || absorber === undefined) return undefined;
  return { lit: [absorber], dim: TOUR_PARAMS.dimMax };
}

/** Only the final image keeps every colour normal; the full map and the round captures keep their marks (as before). */
export function captureMarksOf(frame: CaptureFrame, round: number, absorber: number | undefined): { readonly lit: readonly number[]; readonly dim: number } | undefined {
  return frame === 'final' ? undefined : captureMarks(round, absorber);
}
