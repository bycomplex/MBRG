// Readable label sizing, tier selection, and screen-space overlap resolution (spec 032 FR-620..FR-624, NFR-150).
// Pure, deterministic, ASCII-only.
import { fitScale } from './camera';
import type { Camera, Viewport } from './camera';
import type { CentreParams } from './centre-params';
import { axisAngle, axisExtent } from './label-axis';
import { factionHeightCap } from './label-centre';
import { centredInLand } from './label-centred';
import type { Counts } from './label-counts';
import { LABEL_HALO, LABEL_INK, frameOf, labelsAt } from './label-frame';
import type { AnyLabelDraw, FactionLabelInput, LabelRole, RoundLabels, TerritoryLabelInput } from './label-frame';
import type { LabelTexts } from './label-input';
import type { FactionBoxes, FactionLabel, LabelBox, LayoutParams } from './label-layout';
import { arcExists, arcWithinLimit, inArc, inStraight } from './label-shape';
import type { InLandFrame, ShapedFrame } from './label-shape';
import { abbreviateName } from './label-abbreviate';
import { mainPieces, mainRegions, regionsOf } from './regions';
import type { PieceIndex } from './regions';
import { cs } from './shape-params';
import type { ShapeParams } from './shape-params';

export interface ReadableParams {
  /** Minimum drawn height in CSS pixels (labels below this are hidden). */
  readonly minPx: number;
  /** Maximum drawn height as a fraction of viewport height (FR-621 amended). */
  readonly maxViewportFraction: number;
  /** Minimum clear gap in CSS pixels between adjacent drawn labels of the same role (FR-620). */
  readonly minGapPx: number;
}

export const READABLE_PARAMS: ReadableParams = {
  minPx: 9,
  maxViewportFraction: 0.25,
  minGapPx: 4,
};

/** One precomputed in-land display tier for a label (ordered fullest -> shortest). */
export interface LabelTier {
  readonly text: string;
  readonly box?: LabelBox;
  readonly frame?: ShapedFrame;
  readonly height: number;
}

/** A label draw that may carry precomputed shorter display-form tiers and its faction/territory id. */
export type ReadableDraw = AnyLabelDraw & {
  readonly id?: number;
  readonly tiers?: readonly LabelTier[];
  /** Far-placement fallback: wins overlaps at the base zoom (same placement at every zoom). */
  readonly fallback?: true;
  /** When true, bypasses the role's scale fade (spec 039 FR-728). */
  readonly pinned?: true;
};

/** Clamps a raw on-screen height (h * scale) to [minPx, max(minPx, viewportHeight * maxViewportFraction)], or 0 below minPx. */
export function clampScreenHeight(
  rawPx: number,
  viewportHeight: number,
  params: ReadableParams = READABLE_PARAMS,
): number {
  if (!(rawPx >= params.minPx)) return 0;
  const ceiling =
    Number.isFinite(viewportHeight) && viewportHeight > 0
      ? Math.max(params.minPx, viewportHeight * params.maxViewportFraction)
      : params.minPx;
  return Math.min(rawPx, ceiling);
}

/** Picks the first (fullest) tier whose on-screen height reaches minPx, or undefined if none fits. */
export function selectTier(tiers: readonly LabelTier[], scale: number, minPx: number = READABLE_PARAMS.minPx): LabelTier | undefined {
  for (const tier of tiers) {
    if (tier.height * scale >= minPx) return tier;
  }
  return undefined;
}

/** Converts a single tier into an AnyLabelDraw (no leader line). */
export function drawFromTier(tier: LabelTier, role: LabelRole, factor: number): AnyLabelDraw | undefined {
  if (tier.frame !== undefined) {
    return { text: tier.text, role, frame: tier.frame, factor, ink: LABEL_INK, halo: LABEL_HALO };
  }
  if (tier.box !== undefined) {
    return { text: tier.text, role, box: tier.box, factor, ink: LABEL_INK, halo: LABEL_HALO };
  }
  return undefined;
}

/** Selects the active tier at `scale` and returns its AnyLabelDraw (or undefined if hidden). */
export function tierDraws(
  tiers: readonly LabelTier[],
  role: LabelRole,
  factor: number,
  scale: number,
  minPx: number = READABLE_PARAMS.minPx,
): AnyLabelDraw | undefined {
  const chosen = selectTier(tiers, scale, minPx);
  return chosen === undefined ? undefined : drawFromTier(chosen, role, factor);
}

interface ScreenRect {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly sx: number;
  readonly sy: number;
  readonly ux: number;
  readonly uy: number;
  readonly hw: number;
  readonly hh: number;
}

const DEG = Math.PI / 180;

/** Padded screen-space OBB + AABB of raw geometry (cx, cy, w, h, angle) after clamping height to the viewport ceiling. */
function screenRectOfGeom(
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
  cam: Camera,
  vp: Viewport,
  params: ReadableParams,
): ScreenRect | undefined {
  const rawH = h * cam.scale;
  const drawnH = clampScreenHeight(rawH, vp.height, params);
  if (drawnH <= 0) return undefined;
  const k = drawnH / rawH;
  const drawnW = w * cam.scale * k;
  const sx = (cx - cam.x) * cam.scale + vp.width / 2;
  const sy = (cy - cam.y) * cam.scale + vp.height / 2;
  const rad = angle * DEG;
  const ux = Math.cos(rad);
  const uy = -Math.sin(rad);
  const hw = drawnW / 2 + params.minGapPx / 2;
  const hh = drawnH / 2 + params.minGapPx / 2;
  const aabbW = hw * Math.abs(ux) + hh * Math.abs(uy);
  const aabbH = hw * Math.abs(uy) + hh * Math.abs(ux);
  return { minX: sx - aabbW, minY: sy - aabbH, maxX: sx + aabbW, maxY: sy + aabbH, sx, sy, ux, uy, hw, hh };
}

/** Padded screen-space AABB of a tier without allocating a draw or FrameData. */
function tierScreenRect(
  tier: LabelTier,
  cam: Camera,
  vp: Viewport,
  params: ReadableParams,
): ScreenRect | undefined {
  if (tier.frame !== undefined) {
    const f = tier.frame;
    return screenRectOfGeom(f.cx, f.cy, f.w, f.h, f.angle, cam, vp, params);
  }
  if (tier.box !== undefined) {
    const b = tier.box;
    return screenRectOfGeom(b.x0 + b.w / 2, b.y0 + b.h / 2, b.w, b.h, 0, cam, vp, params);
  }
  return undefined;
}

/** Padded screen-space AABB of a draw after clamping its height to the viewport ceiling. */
function screenRectOf(draw: AnyLabelDraw, cam: Camera, vp: Viewport, params: ReadableParams): ScreenRect | undefined {
  const f = frameOf(draw);
  return screenRectOfGeom(f.cx, f.cy, f.w, f.h, f.angle, cam, vp, params);
}

const overlaps = (a: ScreenRect, b: ScreenRect): boolean => {
  if (!(a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY)) return false;
  if (a.uy === 0 && b.uy === 0) return true;
  const dx = b.sx - a.sx;
  const dy = b.sy - a.sy;
  const dotUU = Math.abs(a.ux * b.ux + a.uy * b.uy);
  const dotUV = Math.abs(a.ux * b.uy - a.uy * b.ux);
  if (Math.abs(dx * a.ux + dy * a.uy) >= a.hw + b.hw * dotUU + b.hh * dotUV) return false;
  if (Math.abs(-dx * a.uy + dy * a.ux) >= a.hh + b.hw * dotUV + b.hh * dotUU) return false;
  if (Math.abs(dx * b.ux + dy * b.uy) >= b.hw + a.hw * dotUU + a.hh * dotUV) return false;
  if (Math.abs(-dx * b.uy + dy * b.ux) >= b.hh + a.hw * dotUV + a.hh * dotUU) return false;
  return true;
};

const GRID_CELL = 64;
const GRID_BIAS = 32768;
const GRID_STRIDE = 65536;

const gridKey = (gx: number, gy: number): number => (gy + GRID_BIAS) * GRID_STRIDE + (gx + GRID_BIAS);

function gridHits(grid: Map<number, ScreenRect[]>, rect: ScreenRect): boolean {
  const gx0 = Math.floor(rect.minX / GRID_CELL);
  const gx1 = Math.floor(rect.maxX / GRID_CELL);
  const gy0 = Math.floor(rect.minY / GRID_CELL);
  const gy1 = Math.floor(rect.maxY / GRID_CELL);
  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const cell = grid.get(gridKey(gx, gy));
      if (cell === undefined) continue;
      for (let i = 0; i < cell.length; i++) {
        if (overlaps(rect, cell[i]!)) return true;
      }
    }
  }
  return false;
}

function gridInsert(grid: Map<number, ScreenRect[]>, rect: ScreenRect): void {
  const gx0 = Math.floor(rect.minX / GRID_CELL);
  const gx1 = Math.floor(rect.maxX / GRID_CELL);
  const gy0 = Math.floor(rect.minY / GRID_CELL);
  const gy1 = Math.floor(rect.maxY / GRID_CELL);
  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const k = gridKey(gx, gy);
      let cell = grid.get(k);
      if (cell === undefined) {
        cell = [];
        grid.set(k, cell);
      }
      cell.push(rect);
    }
  }
}

function resolveRoleGroup(
  draws: readonly ReadableDraw[],
  role: LabelRole,
  camera: Camera,
  viewport: Viewport,
  params: ReadableParams,
  pickTiers: (d: ReadableDraw) => readonly LabelTier[] | undefined,
  factorScale: number,
): Map<number, AnyLabelDraw> {
  const vpW = viewport.width;
  const vpH = viewport.height;
  const scale = camera.scale;
  interface Entry {
    readonly idx: number;
    readonly priority: number;
    readonly fallback: boolean;
    readonly candidates: readonly { readonly draw: AnyLabelDraw; readonly rect: ScreenRect }[];
  }
  const entries: Entry[] = [];
  for (let idx = 0; idx < draws.length; idx++) {
    const d = draws[idx]!;
    if (d.role !== role) continue;
    const factor = d.factor * factorScale;
    if (!(factor > 0)) continue;
    const tiers = pickTiers(d);
    const candidates: { draw: AnyLabelDraw; rect: ScreenRect }[] = [];
    if (tiers !== undefined && tiers.length > 0) {
      // Tiers are strictly increasing in height; if the shortest tier fails minPx, skip in O(1).
      if (tiers[tiers.length - 1]!.height * scale < params.minPx) continue;
      for (const tier of tiers) {
        if (tier.height * scale < params.minPx) continue;
        const rect = tierScreenRect(tier, camera, viewport, params);
        if (rect === undefined) continue;
        if (rect.maxX < 0 || rect.minX > vpW || rect.maxY < 0 || rect.minY > vpH) continue;
        const td = drawFromTier(tier, role, factor);
        if (td === undefined) continue;
        const draw: ReadableDraw = d.pinned === true ? { ...td, pinned: true } : td;
        candidates.push({ draw, rect });
      }
    } else {
      const rect = screenRectOf(d, camera, viewport, params);
      if (rect !== undefined && rect.maxX >= 0 && rect.minX <= vpW && rect.maxY >= 0 && rect.minY <= vpH) {
        candidates.push({ draw: factorScale === 1 ? d : { ...d, factor }, rect });
      }
    }
    if (candidates.length === 0) continue;
    const top = candidates[0]!;
    const topH = clampScreenHeight(frameOf(top.draw).h * scale, vpH, params);
    entries.push({ idx, priority: topH, fallback: d.fallback === true, candidates });
  }
  // Taller / more prominent labels win; far-fallback labels keep their base-zoom name ahead of new close extras.
  entries.sort((a, b) =>
    a.fallback !== b.fallback ? (b.fallback ? 1 : 0) - (a.fallback ? 1 : 0) : b.priority !== a.priority ? b.priority - a.priority : a.idx - b.idx,
  );

  interface Placed {
    readonly entry: Entry;
    candIndex: number;
    cand: { readonly draw: AnyLabelDraw; readonly rect: ScreenRect };
  }
  const grid = new Map<number, ScreenRect[]>();
  const accepted = new Map<number, AnyLabelDraw>();
  const placed: Placed[] = [];
  const accept = (entry: Entry, candIndex: number): void => {
    const cand = entry.candidates[candIndex]!;
    gridInsert(grid, cand.rect);
    accepted.set(entry.idx, cand.draw);
    placed.push({ entry, candIndex, cand });
  };
  for (const entry of entries) {
    let done = false;
    for (let ci = 0; ci < entry.candidates.length; ci++) {
      if (!gridHits(grid, entry.candidates[ci]!.rect)) {
        accept(entry, ci);
        done = true;
        break;
      }
    }
    if (done) continue;
    if (role !== 'faction') continue;
    // The label lost every own form: try a shorter form of a colliding neighbour on its own axis (a later tier of
    // the same close placement), deterministically in placement order.
    for (let ci = 0; ci < entry.candidates.length && !done; ci++) {
      const cand = entry.candidates[ci]!;
      const conflicts: number[] = [];
      for (let pi = 0; pi < placed.length; pi++) if (overlaps(placed[pi]!.cand.rect, cand.rect)) conflicts.push(pi);
      if (conflicts.length === 0) {
        accept(entry, ci);
        done = true;
        break;
      }
      const updated = new Map<number, { readonly candIndex: number; readonly cand: { readonly draw: AnyLabelDraw; readonly rect: ScreenRect } }>();
      let possible = true;
      for (const pi of conflicts) {
        const p = placed[pi]!;
        let picked = -1;
        for (let bj = p.candIndex + 1; bj < p.entry.candidates.length; bj++) {
          const bc = p.entry.candidates[bj]!;
          if (overlaps(bc.rect, cand.rect)) continue;
          let clash = false;
          for (let q = 0; q < placed.length; q++) {
            if (q === pi) continue;
            const other = updated.get(q)?.cand.rect ?? placed[q]!.cand.rect;
            if (overlaps(bc.rect, other)) {
              clash = true;
              break;
            }
          }
          if (!clash) {
            picked = bj;
            break;
          }
        }
        if (picked < 0) {
          possible = false;
          break;
        }
        updated.set(pi, { candIndex: picked, cand: p.entry.candidates[picked]! });
      }
      if (!possible) continue;
      for (const [pi, change] of updated) {
        const p = placed[pi]!;
        p.candIndex = change.candIndex;
        p.cand = change.cand;
        accepted.set(p.entry.idx, change.cand.draw);
      }
      accept(entry, ci);
      // Rebuild the spatial grid with the shortened neighbour rectangles.
      grid.clear();
      for (const p of placed) gridInsert(grid, p.cand.rect);
      done = true;
    }
  }
  return accepted;
}

/**
 * Resolves screen-space overlaps among labels of the same role (FR-620), picking the fullest non-overlapping tier
 * per label (FR-623) and hiding labels that still collide or fall below minPx (FR-624). Culls to the viewport
 * and uses a 64 px spatial hash grid for O(1) overlap queries (NFR-151). Different roles remain independent.
 * Each label has one placement at every zoom: only its display tier (text and fitted height) can change.
 */
export function resolveFrameLabels(
  draws: readonly ReadableDraw[],
  camera: Camera,
  viewport: Viewport,
  params: ReadableParams = READABLE_PARAMS,
): AnyLabelDraw[] {
  const factions = resolveRoleGroup(draws, 'faction', camera, viewport, params, (d) => d.tiers, 1);
  const territories = resolveRoleGroup(draws, 'territory', camera, viewport, params, (d) => d.tiers, 1);

  const out: AnyLabelDraw[] = [];
  for (let idx = 0; idx < draws.length; idx++) {
    const d = draws[idx]!;
    const picked = d.role === 'faction' ? factions.get(idx) : territories.get(idx);
    if (picked !== undefined) out.push(picked);
  }
  return out;
}

const isAspect = (a: unknown): a is number => typeof a === 'number' && Number.isFinite(a) && a > 0;

/** Height of an in-land frame (0 if undefined). */
const frameHeight = (frame: InLandFrame | undefined): number =>
  frame === undefined ? 0 : frame.shape === 'horizontal' ? frame.box.h : frame.h;

const toTier = (text: string, frame: InLandFrame): LabelTier =>
  frame.shape === 'horizontal'
    ? { text, box: frame.box, height: frame.box.h }
    : { text, frame, height: frame.h };

/** Map-unit height threshold below which shorter abbreviation tiers are also computed. */
const TIER_THRESHOLD = { faction: 36, territory: 12 } as const;

/** Fixed base-zoom reference viewports (desktop and phone); a state's fallback choice never depends on the live camera. */
const BASE_VIEWPORTS: readonly Viewport[] = [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
];

/** Map-unit height a close tier needs to reach minPx at both reference base zooms. */
export function baseTierHeight(width: number, height: number, minPx: number = READABLE_PARAMS.minPx): number {
  let minFit = Infinity;
  for (const vp of BASE_VIEWPORTS) minFit = Math.min(minFit, fitScale({ w: width, h: height }, vp));
  return minFit > 0 && Number.isFinite(minFit) ? Math.ceil(minPx / minFit) : minPx;
}

/** Smallest whole label height `h >= 1` whose drawn size reaches `minPx` at `scale` (spec 047 FR-811). */
export function minVisibleHeight(scale: number, minPx: number = READABLE_PARAMS.minPx): number {
  if (!(scale > 0) || !Number.isFinite(scale) || !(minPx > 0)) return 1;
  let h = Math.max(1, Math.ceil(minPx / scale));
  while (h > 1 && (h - 1) * scale >= minPx) h--;
  while (h * scale < minPx) h++;
  return h;
}

type RegionMember = (piece: number) => boolean;

function regionMember(pieces: readonly number[]): RegionMember {
  if (pieces.length === 1) {
    const only = pieces[0]!;
    return (piece) => piece === only;
  }
  const set = new Set<number>(pieces);
  return (piece) => set.has(piece);
}

function cellMember(p: PieceIndex, member: RegionMember, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= p.width || y >= p.height) return false;
  const piece = p.pieceOf[y * p.width + x]!;
  return piece >= 0 && member(piece);
}

interface ReferencePlacement {
  readonly shape: InLandFrame['shape'];
  readonly cx: number;
  readonly cy: number;
  readonly angle: number;
  readonly bend: number;
  readonly radius: number;
  readonly extent: number;
  readonly limit: number;
}

function referenceOf(frame: InLandFrame, cp: CentreParams, role: LabelRole): ReferencePlacement {
  if (frame.shape === 'horizontal') {
    const b = frame.box;
    return { shape: 'horizontal', cx: b.x0 + b.w / 2, cy: b.y0 + b.h / 2, angle: 0, bend: 0, radius: 0, extent: 0, limit: 0 };
  }
  if (frame.shape === 'straight') {
    return { shape: 'straight', cx: frame.cx, cy: frame.cy, angle: frame.angle, bend: 0, radius: 0, extent: 0, limit: 0 };
  }
  return { shape: 'arc', cx: frame.cx, cy: frame.cy, angle: frame.angle, bend: frame.bend, radius: frame.radius, extent: 0, limit: cp.arcTangentLimit[role] };
}

function frameAtReference(ref: ReferencePlacement, aspect: number, h: number): InLandFrame {
  const w = h * aspect;
  if (ref.shape === 'horizontal') {
    return { shape: 'horizontal', box: { x0: ref.cx - w / 2, y0: ref.cy - h / 2, h, w } };
  }
  if (ref.shape === 'straight') {
    return { shape: 'straight', cx: ref.cx, cy: ref.cy, angle: ref.angle, h, w };
  }
  return { shape: 'arc', cx: ref.cx, cy: ref.cy, angle: ref.angle, h, w, bend: ref.bend, radius: ref.radius };
}

function frameFitsInLand(p: PieceIndex, member: RegionMember, frame: InLandFrame, margin: number, ref: ReferencePlacement): boolean {
  if (frame.shape === 'horizontal' || frame.shape === 'straight') {
    const cx = frame.shape === 'horizontal' ? frame.box.x0 + frame.box.w / 2 : frame.cx;
    const cy = frame.shape === 'horizontal' ? frame.box.y0 + frame.box.h / 2 : frame.cy;
    const angle = frame.shape === 'horizontal' ? 0 : frame.angle;
    const w = frame.shape === 'horizontal' ? frame.box.w : frame.w;
    const h = frame.shape === 'horizontal' ? frame.box.h : frame.h;
    const straight = { shape: 'straight' as const, cx, cy, angle, h, w };
    const { c, s } = cs(angle);
    const lu = w / 2 + margin;
    const lv = h / 2 + margin;
    const xr = Math.abs(c) * lu + Math.abs(s) * lv;
    const yr = Math.abs(s) * lu + Math.abs(c) * lv;
    const x0 = Math.floor(cx - xr - 0.5) - 1;
    const x1 = Math.ceil(cx + xr - 0.5) + 1;
    const y0 = Math.floor(cy - yr - 0.5) - 1;
    const y1 = Math.ceil(cy + yr - 0.5) + 1;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (inStraight(straight, margin, x + 0.5, y + 0.5) && !cellMember(p, member, x, y)) return false;
      }
    }
    return true;
  }
  if (!arcExists(frame, ref.extent, margin)) return false;
  if (!arcWithinLimit(frame, ref.extent, ref.limit)) return false;
  const reach = frame.w / 2 + frame.h / 2 + margin + 2;
  const x0 = Math.floor(frame.cx - reach - 0.5) - 1;
  const x1 = Math.ceil(frame.cx + reach - 0.5) + 1;
  const y0 = Math.floor(frame.cy - reach - 0.5) - 1;
  const y1 = Math.ceil(frame.cy + reach - 0.5) + 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (inArc(frame, margin, x + 0.5, y + 0.5) && !cellMember(p, member, x, y)) return false;
    }
  }
  return true;
}

/** Largest whole height at the same centre and axis as `ref` whose frame fits inside the region and beats `bestHeight`. */
function fitAtReference(
  p: PieceIndex,
  pieces: readonly number[],
  member: RegionMember,
  ref: ReferencePlacement,
  aspect: number,
  margin: number,
  maxHeight: number,
  bestHeight: number,
): { readonly frame: InLandFrame; readonly height: number } | undefined {
  let bx0 = p.width;
  let by0 = p.height;
  let bx1 = -1;
  let by1 = -1;
  for (const piece of pieces) {
    bx0 = Math.min(bx0, p.box[4 * piece]!);
    by0 = Math.min(by0, p.box[4 * piece + 1]!);
    bx1 = Math.max(bx1, p.box[4 * piece + 2]!);
    by1 = Math.max(by1, p.box[4 * piece + 3]!);
  }
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  let bound = maxHeight;
  if (ref.shape !== 'arc') {
    const { c, s } = cs(ref.angle);
    const ac = Math.abs(c);
    const as = Math.abs(s);
    const marginTerm = 2 * margin * (ac + as);
    const xDen = ac * aspect + as;
    const yDen = as * aspect + ac;
    const xCap = xDen > 0 ? (bw + 2 - marginTerm) / xDen : Infinity;
    const yCap = yDen > 0 ? (bh + 2 - marginTerm) / yDen : Infinity;
    bound = Math.min(bound, Math.floor(Math.min(xCap, yCap)));
  } else {
    const diag = Math.sqrt((bw + 2) * (bw + 2) + (bh + 2) * (bh + 2));
    bound = Math.min(bound, Math.floor(diag + 2));
  }
  const lo = Math.max(1, bestHeight + 1);
  const hi = Math.min(maxHeight, bound);
  if (lo > hi) return undefined;
  const fits = (h: number): boolean => frameFitsInLand(p, member, frameAtReference(ref, aspect, h), margin, ref);
  if (!fits(lo)) return undefined;
  let best = lo;
  if (fits(hi)) {
    best = hi;
  } else {
    let a = lo;
    let b = hi - 1;
    while (a < b) {
      const mid = Math.ceil((a + b) / 2);
      if (fits(mid)) a = mid;
      else b = mid - 1;
    }
    best = a;
  }
  return { frame: frameAtReference(ref, aspect, best), height: best };
}

/**
 * Computes strictly-growing in-land tiers (fullest -> shortest) for one region. Never places off-land boxes
 * or leader lines (FR-624). The first fitting form sets one reference placement (centre and axis or arc);
 * every shorter tier keeps that placement and only grows in height along the same axis. When `minHeight > 1`
 * (spec 047 fixed-camera capture), tiers below the visible height are left out while selection state stays as
 * in the full layout, so the drawn labels are identical.
 */
export function computeRegionTiers(
  p: PieceIndex,
  pieces: readonly number[],
  fullName: string,
  aspectOf: ReadonlyMap<string, number>,
  role: LabelRole,
  params: LayoutParams,
  sp: ShapeParams,
  cp: CentreParams,
  minHeight = 0,
  stopHeight = 0,
): readonly LabelTier[] {
  const names = abbreviateName(fullName);
  const tiers: LabelTier[] = [];
  const threshold = stopHeight > 0 ? stopHeight : TIER_THRESHOLD[role];
  const member = regionMember(pieces);
  let area = 0n;
  if (role === 'faction') {
    let total = 0;
    for (const piece of pieces) total += p.size[piece]!;
    area = BigInt(total);
  }
  const heightCapOf = (aspect: number): number =>
    role === 'faction' ? Math.min(params.maxHeight, factionHeightCap(area, aspect, cp.factionAreaShare)) : params.maxHeight;
  let bestHeight = 0;
  let lastAspect = Infinity;
  let index = 0;
  let ref: ReferencePlacement | undefined;
  for (; index < names.length; index++) {
    const cand = names[index]!;
    const aspect = aspectOf.get(cand);
    if (!isAspect(aspect)) continue;
    const found = centredInLand(p, pieces, aspect, role, params, sp, cp);
    const h = frameHeight(found.frame);
    if (found.frame === undefined || h <= 0) continue;
    ref = referenceOf(found.frame, cp, role);
    bestHeight = h;
    lastAspect = aspect;
    if (minHeight <= 1 || h >= minHeight) tiers.push(toTier(cand, found.frame));
    break;
  }
  if (ref === undefined || bestHeight >= threshold) return tiers;
  if (ref.shape === 'arc') {
    const theta = axisAngle(p, pieces);
    ref = { ...ref, extent: axisExtent(p, pieces, theta) };
  }
  for (let i = index + 1; i < names.length; i++) {
    const cand = names[i]!;
    const aspect = aspectOf.get(cand);
    if (!isAspect(aspect)) continue;
    if (aspect >= lastAspect * 0.92) continue;
    const fitted = fitAtReference(p, pieces, member, ref, aspect, params.margin, heightCapOf(aspect), bestHeight);
    if (fitted === undefined) continue;
    bestHeight = fitted.height;
    lastAspect = aspect;
    if (minHeight <= 1 || bestHeight >= minHeight) tiers.push(toTier(cand, fitted.frame));
    if (bestHeight >= threshold) break;
  }
  return tiers;
}

/** The old far-style faction tiers (one in-land frame per accepted form), used as the base-zoom fallback placement. */
export function computeFarFactionTiers(
  p: PieceIndex,
  pieces: readonly number[],
  fullName: string,
  aspectOf: ReadonlyMap<string, number>,
  params: LayoutParams,
  sp: ShapeParams,
  cp: CentreParams,
): readonly LabelTier[] {
  const names = abbreviateName(fullName);
  const tiers: LabelTier[] = [];
  const threshold = TIER_THRESHOLD.faction;
  let bestHeight = 0;
  let lastAspect = Infinity;
  for (let i = 0; i < names.length; i++) {
    const cand = names[i]!;
    const aspect = aspectOf.get(cand);
    if (!isAspect(aspect)) continue;
    if (i > 0 && aspect >= lastAspect * 0.92) continue;
    const found = centredInLand(p, pieces, aspect, 'faction', params, sp, cp);
    const h = frameHeight(found.frame);
    if (found.frame !== undefined && h > bestHeight) {
      tiers.push(toTier(cand, found.frame));
      bestHeight = h;
      lastAspect = aspect;
      if (bestHeight >= threshold) break;
    }
  }
  return tiers;
}

/** Collects every candidate display form across all faction and territory names so aspects are measured once. */
export function allCandidateTexts(names: Iterable<string>): string[] {
  const seen = new Set<string>();
  for (const name of names) {
    for (const cand of abbreviateName(name)) seen.add(cand);
  }
  return [...seen];
}

export interface ReadableTerritoryTiers {
  readonly tiers: readonly (readonly LabelTier[] | undefined)[];
}

export interface ReadableFactionTiers {
  readonly tiers: ReadonlyMap<number, readonly LabelTier[]>;
  readonly piecesByFaction: ReadonlyMap<number, readonly number[]>;
  /** Factions placed with the far style at every zoom because close would lose their base-zoom name. */
  readonly fallback?: ReadonlySet<number>;
  /** Underlying close-rule tiers of every laid-out faction (kept so a fallback state can reuse them next round). */
  readonly closeTiers?: ReadonlyMap<number, readonly LabelTier[]>;
  /** Far-placement tiers computed for fallback factions (kept for reuse across rounds). */
  readonly farTiers?: ReadonlyMap<number, readonly LabelTier[]>;
}

const sameAspectSet = (name: string, aspectOf: ReadonlyMap<string, number>): number | undefined => {
  let min = Infinity;
  for (const cand of abbreviateName(name)) {
    const a = aspectOf.get(cand);
    if (isAspect(a) && a < min) min = a;
  }
  return Number.isFinite(min) ? min : undefined;
};

/** Optional territory data for O(1) tier reuse on single-territory factions (spec 037 FR-709). */
export interface TerritoryTierReuse {
  readonly territories: ReadableTerritoryTiers;
  readonly names: readonly (string | undefined)[];
  readonly mainPieceOf: Int32Array;
}

const samePieces = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Spec 040: what a layout must cover when only part of it is drawn (a capture draws one fixed camera). A region outside
 * `region` gets no tiers (it has no draw, so it can neither be drawn nor take a place from a drawn label). Absent = everything.
 */
export interface LayoutScope {
  /** True when a region made of these pieces may be drawn. */
  readonly region: (pieces: readonly number[]) => boolean;
  /** Spec 044: false for a territory entry whose label is never drawn (a capture draws faction names only); absent = every entry. */
  readonly territory?: (entry: number) => boolean;
  /** Spec 047: smallest whole label height `h >= 1` with `h * camera.scale >= minPx`; absent = no height pruning. */
  readonly minHeight?: number;
}

/** Screen pixels added around the view when deciding which regions a camera can draw (label padding is `minGapPx / 2`). */
const SCOPE_PAD_PX = 32;

/**
 * Spec 040 FR-731: the scope of a camera that never moves. A region is in scope when the bounding box of one of its pieces
 * meets the view widened by `SCOPE_PAD_PX` (a label lies on its region's land and `resolveRoleGroup` drops every candidate
 * whose padded rectangle is outside the view, so an out-of-scope region has no draw that could be seen or could block one).
 */
export function layoutScopeOf(p: PieceIndex, camera: Camera, viewport: Viewport): LayoutScope {
  const pad = SCOPE_PAD_PX / camera.scale;
  const halfW = viewport.width / 2 / camera.scale + pad;
  const halfH = viewport.height / 2 / camera.scale + pad;
  const left = camera.x - halfW;
  const right = camera.x + halfW;
  const top = camera.y - halfH;
  const bottom = camera.y + halfH;
  const meets = (piece: number): boolean => {
    const at = piece * 4;
    // The box is inclusive: the unit at x1 ends at x1 + 1.
    return p.box[at]! < right && p.box[at + 2]! + 1 > left && p.box[at + 1]! < bottom && p.box[at + 3]! + 1 > top;
  };
  return { region: (pieces) => pieces.some(meets) };
}

/** Computes territory tiers once per map load (no off-land, no leader lines). */
export function placeReadableTerritories(
  p: PieceIndex,
  names: readonly (string | undefined)[],
  aspectOf: ReadonlyMap<string, number>,
  params: LayoutParams,
  sp: ShapeParams,
  cp: CentreParams,
  scope?: LayoutScope,
): ReadableTerritoryTiers {
  const main = mainPieces(p);
  const tiers: (readonly LabelTier[] | undefined)[] = new Array<readonly LabelTier[] | undefined>(p.entries).fill(undefined);
  const stopHeight = baseTierHeight(p.width, p.height);
  for (let entry = 1; entry < p.entries; entry++) {
    const piece = main[entry]!;
    const name = names[entry];
    if (piece < 0 || name === undefined) continue;
    if (scope !== undefined && (!scope.region([piece]) || scope.territory?.(entry) === false)) continue;
    tiers[entry] = computeRegionTiers(p, [piece], name, aspectOf, 'territory', params, sp, cp, 0, stopHeight);
  }
  return { tiers };
}

/** Computes the single close-rule placement tiers of every faction, reusing unchanged factions and single-territory tiers (FR-623, FR-707, FR-709, NFR-184). */
export function placeReadableFactions(
  p: PieceIndex,
  owners: ArrayLike<number>,
  names: ReadonlyMap<number, string>,
  aspectOf: ReadonlyMap<string, number>,
  params: LayoutParams,
  sp: ShapeParams,
  cp: CentreParams,
  previous?: ReadableFactionTiers,
  territoryReuse?: TerritoryTierReuse,
  scope?: LayoutScope,
): ReadableFactionTiers {
  const main = mainRegions(regionsOf(p, owners));
  const tiers = new Map<number, readonly LabelTier[]>();
  const closeMap = new Map<number, readonly LabelTier[]>();
  const farMap = new Map<number, readonly LabelTier[]>();
  const fallback = new Set<number>();
  const piecesByFaction = new Map<number, readonly number[]>();
  const minHeight = scope?.minHeight ?? 0;
  const stopHeight = baseTierHeight(p.width, p.height);
  const baseScales = BASE_VIEWPORTS.map((vp) => fitScale({ w: p.width, h: p.height }, vp));
  const visibleAt = (list: readonly LabelTier[], i: number): boolean =>
    list.some((tier) => tier.height * baseScales[i]! >= READABLE_PARAMS.minPx);
  const farFor = (faction: number): readonly LabelTier[] => {
    const cached = farMap.get(faction);
    if (cached !== undefined) return cached;
    const region = main.get(faction)!;
    const name = names.get(faction)!;
    let far: readonly LabelTier[] | undefined;
    const prevPieces = previous?.piecesByFaction.get(faction);
    if (previous?.farTiers !== undefined && prevPieces !== undefined) {
      const prevFar = previous.farTiers.get(faction);
      if (prevFar !== undefined && samePieces(prevPieces, region.pieces)) far = prevFar;
    }
    if (far === undefined && previous?.fallback?.has(faction) === true) {
      const prevTiers = previous.tiers.get(faction);
      if (prevPieces !== undefined && prevTiers !== undefined && samePieces(prevPieces, region.pieces)) far = prevTiers;
    }
    if (far === undefined) far = computeFarFactionTiers(p, region.pieces, name, aspectOf, params, sp, cp);
    farMap.set(faction, far);
    return far;
  };
  for (const faction of Array.from(main.keys()).sort((a, b) => a - b)) {
    const name = names.get(faction);
    if (name === undefined) continue;
    const region = main.get(faction)!;
    piecesByFaction.set(faction, region.pieces);
    if (scope !== undefined && !scope.region(region.pieces)) continue;
    const minAspect = sameAspectSet(name, aspectOf);
    // Spec 047 exact geometric pruning: a fitting frame of height h and width h*a has a footprint of more than
    // h * h * a region units, so no tier can reach minHeight when the region's units fall below that bound.
    if (scope !== undefined && minHeight > 1 && minAspect !== undefined && region.size < minHeight * minHeight * minAspect) {
      continue;
    }
    const prevPieces = previous?.piecesByFaction.get(faction);
    const previousFallback = previous?.fallback?.has(faction) === true;
    let close: readonly LabelTier[] | undefined;
    const prevClose = previous?.closeTiers?.get(faction) ?? (!previousFallback ? previous?.tiers.get(faction) : undefined);
    if (prevPieces !== undefined && prevClose !== undefined && samePieces(prevPieces, region.pieces)) close = prevClose;
    if (close === undefined && territoryReuse !== undefined && region.pieces.length === 1) {
      const piece = region.pieces[0]!;
      const entry = p.entryOf[piece]!;
      if (entry > 0 && territoryReuse.mainPieceOf[entry] === piece && territoryReuse.names[entry] === name) {
        close = territoryReuse.territories.tiers[entry];
      }
    }
    if (close === undefined) close = computeRegionTiers(p, region.pieces, name, aspectOf, 'territory', params, sp, cp, 0, stopHeight);
    closeMap.set(faction, close);
    const closeOk = baseScales.map((_, i) => visibleAt(close!, i));
    if (closeOk.some((ok) => !ok) && minAspect !== undefined) {
      const farCap = factionHeightCap(BigInt(region.size), minAspect, cp.factionAreaShare);
      if (baseScales.some((scale, i) => !closeOk[i] && farCap * scale >= READABLE_PARAMS.minPx)) {
        const far = farFor(faction);
        if (baseScales.some((_, i) => !closeOk[i] && visibleAt(far, i))) fallback.add(faction);
      }
    }
  }
  // Base-zoom collision decision (fixed reference viewports, independent of the live camera): a faction that would
  // lose its base-zoom name to an overlap first tries the resolver's shorter forms (own and neighbour, same axis);
  // if it is still hidden, its original far placement is kept at every zoom. Repeat to a deterministic fixed point.
  const resolveBase = (vp: Viewport): Set<number> => {
    const camera: Camera = { x: p.width / 2, y: p.height / 2, scale: fitScale({ w: p.width, h: p.height }, vp) };
    const draws: ReadableDraw[] = [];
    const order: number[] = [];
    for (const faction of [...closeMap.keys()].sort((a, b) => a - b)) {
      const list = fallback.has(faction) ? farFor(faction) : closeMap.get(faction)!;
      const primary = list[0];
      if (primary === undefined) continue;
      const base = drawFromTier(primary, 'faction', 1);
      if (base === undefined) continue;
      draws.push({
        ...base,
        id: faction,
        tiers: list,
        ...(fallback.has(faction) ? { fallback: true as const } : {}),
      });
      order.push(faction);
    }
    const accepted = resolveRoleGroup(draws, 'faction', camera, vp, READABLE_PARAMS, (d) => d.tiers, 1);
    const out = new Set<number>();
    for (const idx of accepted.keys()) {
      const faction = order[idx];
      if (faction !== undefined) out.add(faction);
    }
    return out;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < BASE_VIEWPORTS.length; i++) {
      const vp = BASE_VIEWPORTS[i]!;
      const accepted = resolveBase(vp);
      for (const faction of [...closeMap.keys()].sort((a, b) => a - b)) {
        if (fallback.has(faction)) continue;
        const close = closeMap.get(faction)!;
        if (!visibleAt(close, i) || accepted.has(faction)) continue;
        const name = names.get(faction)!;
        const region = main.get(faction)!;
        const minAspect = sameAspectSet(name, aspectOf);
        if (minAspect === undefined) continue;
        const farCap = factionHeightCap(BigInt(region.size), minAspect, cp.factionAreaShare);
        if (farCap * baseScales[i]! < READABLE_PARAMS.minPx) continue;
        const far = farFor(faction);
        if (visibleAt(far, i)) {
          fallback.add(faction);
          changed = true;
        }
      }
    }
  }
  for (const [faction, close] of closeMap) {
    let chosen = fallback.has(faction) ? farFor(faction) : close;
    if (minHeight > 1) {
      chosen = chosen.filter((tier) => tier.height >= minHeight);
      if (chosen.length === 0) continue;
    }
    tiers.set(faction, chosen);
  }
  return {
    tiers,
    piecesByFaction,
    ...(fallback.size > 0 ? { fallback } : {}),
    closeTiers: closeMap,
    ...(farMap.size > 0 ? { farTiers: farMap } : {}),
  };
}

/** Builds FactionBoxes from readable faction tiers so reveal-tour framing (`framingBoxOf`) stays intact. */
export function factionBoxesOf(
  p: PieceIndex,
  readable: ReadableFactionTiers,
  names: ReadonlyMap<number, string>,
  aspectOf: ReadonlyMap<string, number>,
  params: LayoutParams,
): FactionBoxes {
  const labels = new Map<number, FactionLabel>();
  for (const [faction, pieces] of readable.piecesByFaction) {
    const name = names.get(faction);
    if (name === undefined) continue;
    const primary = readable.tiers.get(faction)?.[0];
    const aspect = aspectOf.get(primary?.text ?? name) ?? 1;
    labels.set(faction, { pieces, aspect, box: primary?.box });
  }
  return { index: p, params: { margin: params.margin, maxHeight: params.maxHeight }, labels, recomputed: [] };
}

/** Builds RoundLabels and ReadableDraw[] (with their tiers attached, zero off-land boxes or leader lines). */
export function readableRoundLabels(
  texts: LabelTexts,
  table: ArrayLike<number>,
  factionsLayout: ReadableFactionTiers,
  territoriesLayout: ReadableTerritoryTiers,
  aspectOf: ReadonlyMap<string, number>,
): { readonly labels: RoundLabels; readonly draws: ReadableDraw[] } {
  const factions: FactionLabelInput[] = [];
  const draws: ReadableDraw[] = [];
  const factionIds = [...factionsLayout.tiers.keys()].sort((a, b) => a - b);
  for (const faction of factionIds) {
    const tiers = factionsLayout.tiers.get(faction);
    const primary = tiers?.[0];
    if (primary === undefined) continue;
    const aspect = aspectOf.get(primary.text) ?? 1;
    factions.push({
      faction,
      text: primary.text,
      box: primary.box,
      ...(primary.frame !== undefined ? { frame: primary.frame } : {}),
      aspect,
    });
    const base = drawFromTier(primary, 'faction', 1);
    if (base !== undefined) {
      draws.push({
        ...base,
        id: faction,
        ...(tiers !== undefined ? { tiers } : {}),
        ...(factionsLayout.fallback?.has(faction) === true ? { fallback: true as const } : {}),
      });
    }
  }
  const territories: TerritoryLabelInput[] = [];
  for (let entry = 1; entry < table.length; entry++) {
    const owner = table[entry]!;
    if (owner <= 0) continue;
    const tiers = territoriesLayout.tiers[entry];
    if (tiers === undefined || tiers.length === 0) continue;
    const primary = tiers[0]!;
    territories.push({
      entry,
      text: primary.text,
      box: primary.box,
      ...(primary.frame !== undefined ? { frame: primary.frame } : {}),
    });
    const base = drawFromTier(primary, 'territory', 1);
    if (base !== undefined) draws.push({ ...base, id: entry, tiers });
  }
  return { labels: { factions, territories }, draws };
}

/** Counts of primary in-land shapes for the debug panel (offLand is always 0 under FR-624). */
export function readableCounts(
  table: ArrayLike<number>,
  factionsLayout: ReadableFactionTiers,
  territoriesLayout: ReadableTerritoryTiers,
): { readonly faction: Counts; readonly territory: Counts } {
  const countOf = (lists: Iterable<readonly LabelTier[] | undefined>): Counts => {
    let horizontal = 0;
    let straight = 0;
    let arc = 0;
    let none = 0;
    for (const tiers of lists) {
      const primary = tiers?.[0];
      if (primary === undefined) none++;
      else if (primary.frame === undefined) horizontal++;
      else if (primary.frame.shape === 'straight') straight++;
      else arc++;
    }
    return { horizontal, straight, arc, offLand: 0, none };
  };
  const territoryLists: (readonly LabelTier[] | undefined)[] = [];
  for (let entry = 1; entry < table.length; entry++) {
    if (table[entry]! > 0 && territoriesLayout.tiers[entry] !== undefined) territoryLists.push(territoriesLayout.tiers[entry]);
  }
  return { faction: countOf(factionsLayout.tiers.values()), territory: countOf(territoryLists) };
}

/**
 * Builds step labels at `scale` using each label's active tier (FR-627): keeps abbreviated labels visible mid-step
 * instead of blinking out on tiers[0], and crossfades smoothly when display forms or unions change between rounds.
 */
export function stepReadableLabels(
  earlier: ReadableFactionTiers,
  later: ReadableFactionTiers,
  territories: ReadableTerritoryTiers,
  table: ArrayLike<number>,
  meta: { readonly eliminated: number; readonly absorber: number },
  aspectOf: ReadonlyMap<string, number>,
  scale: number,
  forward: number,
  minPx: number = READABLE_PARAMS.minPx,
): AnyLabelDraw[] {
  const out: AnyLabelDraw[] = [];
  const earlierMap = earlier.tiers;
  const laterMap = later.tiers;
  const factionIds = [...new Set([...earlierMap.keys(), ...laterMap.keys()])].sort((a, b) => a - b);

  for (const id of factionIds) {
    const bList = earlierMap.get(id);
    const aList = laterMap.get(id);
    const b = bList === undefined ? undefined : selectTier(bList, scale, minPx);
    const a = aList === undefined ? undefined : selectTier(aList, scale, minPx);
    const isFallback = earlier.fallback?.has(id) === true || later.fallback?.has(id) === true;
    const emit = (d: AnyLabelDraw | undefined): void => {
      if (d !== undefined) out.push(isFallback ? Object.assign({}, d, { fallback: true as const }) : d);
    };

    if (id === meta.eliminated) {
      if (b !== undefined && 1 - forward > 0) emit(drawFromTier(b, 'faction', 1 - forward));
      continue;
    }

    if (id === meta.absorber && b !== undefined && a !== undefined && b.text === a.text) {
      const aspect = aspectOf.get(a.text) ?? 1;
      const single = labelsAt(
        {
          earlier: { factions: [{ faction: id, text: b.text, box: b.box, ...(b.frame !== undefined ? { frame: b.frame } : {}), aspect }], territories: [] },
          later: { factions: [{ faction: id, text: a.text, box: a.box, ...(a.frame !== undefined ? { frame: a.frame } : {}), aspect }], territories: [] },
          eliminated: meta.eliminated,
          absorber: meta.absorber,
          transferred: new Set(),
        },
        forward,
      );
      for (const d of single) emit(d);
      continue;
    }

    if (b !== undefined && a !== undefined && b.text === a.text && b.height === a.height && b.box?.x0 === a.box?.x0 && b.box?.y0 === a.box?.y0) {
      emit(drawFromTier(forward < 0.5 ? b : a, 'faction', 1));
      continue;
    }

    // Display form or geometry changed: smooth crossfade.
    if (b !== undefined && 1 - forward > 0) emit(drawFromTier(b, 'faction', 1 - forward));
    if (a !== undefined && forward > 0) emit(drawFromTier(a, 'faction', forward));
  }

  for (let entry = 1; entry < table.length; entry++) {
    if (table[entry]! <= 0) continue;
    const tList = territories.tiers[entry];
    if (tList === undefined) continue;
    const chosen = selectTier(tList, scale, minPx);
    if (chosen === undefined) continue;
    const d = drawFromTier(chosen, 'territory', 1);
    if (d !== undefined) out.push({ ...d, id: entry } as ReadableDraw);
  }
  return out;
}

/**
 * Upgrades tour label draws to their active tier at `scale` while preserving each draw's tour opacity factor
 * (FR-627, spec 037 FR-711). Keys tiers by faction/territory id so duplicate names never mispair during tours.
 */
export function upgradeTourDraws(
  tourDraws: readonly ReadableDraw[],
  currentDraws: readonly ReadableDraw[],
  scale: number,
  minPx: number = READABLE_PARAMS.minPx,
  roundLabels?: RoundLabels,
): AnyLabelDraw[] {
  const byId = new Map<string, readonly LabelTier[]>();
  const byText = new Map<string, readonly LabelTier[]>();
  const fallbackById = new Set<string>();
  const fallbackByText = new Set<string>();
  for (const d of currentDraws) {
    const picked = d.tiers;
    if (picked === undefined || picked.length === 0) continue;
    if (d.id !== undefined) byId.set(`${d.role}:${d.id}`, picked);
    byText.set(`${d.role}:${d.text}`, picked);
    if (d.fallback === true) {
      if (d.id !== undefined) fallbackById.add(`${d.role}:${d.id}`);
      fallbackByText.add(`${d.role}:${d.text}`);
    }
  }
  let orderKeys: string[] | undefined;
  if (roundLabels !== undefined) {
    orderKeys = [];
    for (const l of [...roundLabels.factions].sort((a, b) => a.faction - b.faction)) {
      if (l.frame !== undefined || l.box !== undefined) orderKeys.push(`faction:${l.faction}`);
    }
    for (const l of [...roundLabels.territories].sort((a, b) => a.entry - b.entry)) {
      if (l.frame !== undefined || l.box !== undefined) orderKeys.push(`territory:${l.entry}`);
    }
  }
  const out: AnyLabelDraw[] = [];
  for (let i = 0; i < tourDraws.length; i++) {
    const d = tourDraws[i]!;
    const idKey = d.id !== undefined ? `${d.role}:${d.id}` : orderKeys?.[i];
    const tiers = (idKey !== undefined ? byId.get(idKey) : undefined) ?? byText.get(`${d.role}:${d.text}`);
    if (tiers === undefined) {
      out.push(d);
      continue;
    }
    const chosen = selectTier(tiers, scale, minPx);
    if (chosen === undefined) continue;
    const upgraded = drawFromTier(chosen, d.role, d.factor);
    if (upgraded !== undefined) {
      const fb = (idKey !== undefined && fallbackById.has(idKey)) || fallbackByText.has(`${d.role}:${d.text}`);
      out.push(fb ? Object.assign({}, upgraded, { fallback: true as const }) : upgraded);
    }
  }
  return out;
}
