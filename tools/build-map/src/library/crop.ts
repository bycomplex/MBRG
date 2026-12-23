// Spec 052 map library: tight final crop of library maps around the selected main land and inset rectangles.
// The crop is a rectangle inside the full W x W frame: same pixels and scale, only a subset of the frame is kept.
// Pure and deterministic: no file system, no clock, no randomness.

import type { Curation, CropRect, Params } from '../importer/curation';
import { convertMap, type Converted, type ImportError, type ImportStage } from '../importer/import';
import type { SourceInput } from '../importer/read-source';

/** Share of the larger content side added as margin around the selected land and insets. */
export const LIBRARY_CROP_MARGIN_SHARE = 0.03;

/** Inclusive pixel bounding box in the full W x W frame. */
export interface CropContentBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type LibraryCropResult =
  | { ok: true; outcome: Converted; params: Params; crop: CropRect }
  | { ok: false; stage: ImportStage; errors: ImportError[] };

/** The inclusive pixel box of the selected land territories and inset rectangles in a full-frame conversion. */
export function contentBoxOfOutcome(outcome: Converted): CropContentBox {
  const side = outcome.width;
  const landIds = new Set<number>();
  for (const entry of outcome.map.territories) if (!('kind' in entry)) landIds.add(entry.id);
  let minX = side;
  let minY = side;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < side; y++) {
    const row = y * side;
    for (let x = 0; x < side; x++) {
      if (!landIds.has(outcome.pixels[row + x]!)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  for (const inset of outcome.details.views.insets) {
    const rect = inset.rect;
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
    if (rect.x + rect.w - 1 > maxX) maxX = rect.x + rect.w - 1;
    if (rect.y + rect.h - 1 > maxY) maxY = rect.y + rect.h - 1;
  }
  if (minX > maxX) return { minX: 0, minY: 0, maxX: side - 1, maxY: side - 1 };
  return { minX, minY, maxX, maxY };
}

/** The crop rectangle around the content box with the library margin (~3% of the larger content side). */
export function libraryCropAround(box: CropContentBox, side: number): CropRect {
  const width = box.maxX - box.minX + 1;
  const height = box.maxY - box.minY + 1;
  const margin = Math.max(1, Math.round(Math.max(width, height) * LIBRARY_CROP_MARGIN_SHARE));
  const x = Math.max(0, box.minX - margin);
  const y = Math.max(0, box.minY - margin);
  const right = Math.min(side - 1, box.maxX + margin);
  const bottom = Math.min(side - 1, box.maxY + margin);
  return { x, y, width: right - x + 1, height: bottom - y + 1 };
}

function orphanIdOf(errors: readonly ImportError[]): number | undefined {
  for (const error of errors) {
    if (error.kind !== 'invalid-curation') continue;
    const match = /^params\.crop\.orphan\.(\d+)$/.exec(error.path);
    if (match !== null) return Number(match[1]);
  }
  return undefined;
}

/** Shrinks one crop boundary just enough to exclude a neighborless sea fragment, keeping the content box inside. */
function trimForOrphan(
  crop: CropRect,
  preview: { width: number; height?: number; pixels: Uint32Array },
  box: CropContentBox,
  orphan: number,
): CropRect | null {
  const height = preview.height ?? preview.width;
  let ox0 = Infinity;
  let oy0 = Infinity;
  let ox1 = -1;
  let oy1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * preview.width;
    for (let x = 0; x < preview.width; x++) {
      if (preview.pixels[row + x] !== orphan) continue;
      // Full-frame coordinates of the orphan pixels.
      const fx = crop.x + x;
      const fy = crop.y + y;
      if (fx < ox0) ox0 = fx;
      if (fx > ox1) ox1 = fx;
      if (fy < oy0) oy0 = fy;
      if (fy > oy1) oy1 = fy;
    }
  }
  if (ox1 < ox0) return null;
  const right = crop.x + crop.width - 1;
  const bottom = crop.y + crop.height - 1;
  const candidates: { crop: CropRect; lost: number }[] = [];
  // Trim left, right, top or bottom so the orphan's whole bounding box is outside the crop.
  if (ox1 + 1 > crop.x && ox1 + 1 <= box.minX) {
    const nx = ox1 + 1;
    const nw = right - nx + 1;
    if (nw > 0) candidates.push({ crop: { x: nx, y: crop.y, width: nw, height: crop.height }, lost: nx - crop.x });
  }
  if (ox0 - 1 < right && ox0 - 1 >= box.maxX) {
    const nr = ox0 - 1;
    const nw = nr - crop.x + 1;
    if (nw > 0) candidates.push({ crop: { x: crop.x, y: crop.y, width: nw, height: crop.height }, lost: right - nr });
  }
  if (oy1 + 1 > crop.y && oy1 + 1 <= box.minY) {
    const ny = oy1 + 1;
    const nh = bottom - ny + 1;
    if (nh > 0) candidates.push({ crop: { x: crop.x, y: ny, width: crop.width, height: nh }, lost: ny - crop.y });
  }
  if (oy0 - 1 < bottom && oy0 - 1 >= box.maxY) {
    const nb = oy0 - 1;
    const nh = nb - crop.y + 1;
    if (nh > 0) candidates.push({ crop: { x: crop.x, y: crop.y, width: crop.width, height: nh }, lost: bottom - nb });
  }
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      a.lost - b.lost ||
      a.crop.y - b.crop.y ||
      a.crop.x - b.crop.x ||
      a.crop.height - b.crop.height ||
      a.crop.width - b.crop.width,
  );
  return candidates[0]!.crop;
}

/**
 * Converts a library map with its optional final crop of the W x W frame: the crop around the content box of
 * selected land and inset rectangles plus the library margin (~3% of the larger side). If the crop cuts a sea
 * zone into a neighborless fragment, the boundary is trimmed inward just enough to remove it (still containing
 * the full content box). The returned params include the chosen crop.
 */
export function convertLibraryWithCrop(
  input: { curation: Curation; primary: SourceInput; context: readonly SourceInput[] },
  params: Params,
  contentBox: CropContentBox | undefined,
): LibraryCropResult {
  const side = params.side;
  let crop = contentBox === undefined ? undefined : libraryCropAround(contentBox, side);
  let strict = true;
  for (let attempt = 0; attempt < 64; attempt++) {
    const paramsWithCrop: Params = crop === undefined ? params : { ...params, crop };
    const curation: Curation = { ...input.curation, params: paramsWithCrop };
    const outcome = convertMap({ ...input, curation, ...(strict ? { rejectOrphanSea: true } : {}) });
    if (outcome.ok) {
      if (crop === undefined) return { ok: false, stage: 'pixels', errors: [{ kind: 'invalid-curation', path: 'params.crop' }] };
      return { ok: true, outcome, params: paramsWithCrop, crop };
    }
    if (crop === undefined || contentBox === undefined || outcome.stage !== 'pixels') {
      return { ok: false, stage: outcome.stage, errors: outcome.errors };
    }
    const orphan = orphanIdOf(outcome.errors);
    if (orphan === undefined || outcome.preview === undefined) {
      return { ok: false, stage: outcome.stage, errors: outcome.errors };
    }
    const trimmed = strict ? trimForOrphan(crop, outcome.preview, contentBox, orphan) : null;
    if (trimmed !== null) {
      crop = trimmed;
      continue;
    }
    if (strict) {
      strict = false;
      continue;
    }
    return { ok: false, stage: outcome.stage, errors: outcome.errors };
  }
  return { ok: false, stage: 'pixels', errors: [{ kind: 'invalid-curation', path: 'params.crop' }] };
}
