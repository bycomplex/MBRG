// Faction flags in the viewer (spec 050 FR-918, FR-921, FR-922, NFR-261). Pure: the presentation data comes in, slot arithmetic and the
// icon mode come out. The atlas bytes, the Blob URL and the DOM live in `ui/`.
import { FLAG_CELL, type FlagsDescriptor, type PresentationData } from '@mbrg/shared';

/** The atlas cells are 64 x 42 (about 3:2); the icon frame keeps this aspect. */
export const FLAG_CELL_ASPECT = 64 / 42;

/** Spec 052 FR-979: contain-fit of a source image of `width` x `height` into the 64 x 42 cell, centred with transparent padding. */
export interface FlagFitBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function flagFitBox(width: number, height: number): FlagFitBox {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return { x: 0, y: 0, width: FLAG_CELL.width, height: FLAG_CELL.height };
  }
  const scale = Math.min(FLAG_CELL.width / width, FLAG_CELL.height / height);
  const fitWidth = Math.max(1, Math.min(FLAG_CELL.width, Math.round(width * scale)));
  const fitHeight = Math.max(1, Math.min(FLAG_CELL.height, Math.round(height * scale)));
  return {
    x: Math.floor((FLAG_CELL.width - fitWidth) / 2),
    y: Math.floor((FLAG_CELL.height - fitHeight) / 2),
    width: fitWidth,
    height: fitHeight,
  };
}

/** FR-922: whether the package declares a flag atlas at all (a flagless map makes no flag request and keeps its swatches). */
export const hasFlags = (presentation: PresentationData): boolean => presentation.flags !== undefined;

const isSlot = (value: unknown, count: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count;

/** FR-902: faction id -> slot, for every faction whose `flag` is a slot of the descriptor. Empty on a flagless map. */
export function flagSlotMap(presentation: PresentationData): ReadonlyMap<number, number> {
  const slots = new Map<number, number>();
  const flags = presentation.flags;
  if (flags === undefined) return slots;
  for (const faction of presentation.factions) if (isSlot(faction.flag, flags.count)) slots.set(faction.id, faction.flag);
  return slots;
}

/** The slot of one faction, or undefined (no flag, or a flagless map). For many factions build `flagSlotMap` once. */
export const flagSlotOf = (presentation: PresentationData, factionId: number): number | undefined => flagSlotMap(presentation).get(factionId);

/**
 * FR-918: the CSS background of one slot rendered `w` x `h` px: the whole atlas scaled so that a cell is `w` x `h`, shifted by the
 * column (`slot mod columns`) and row (`floor(slot / columns)`) of the slot. Never `-0px`.
 */
export function flagSlotBox(descriptor: FlagsDescriptor, slot: number, w: number, h: number): { readonly bgSize: string; readonly bgPos: string } {
  const column = slot % descriptor.columns;
  const row = Math.floor(slot / descriptor.columns);
  const rows = Math.ceil(descriptor.count / descriptor.columns);
  const at = (cells: number, size: number): string => (cells === 0 ? '0px' : `${-cells * size}px`);
  return { bgSize: `${descriptor.columns * w}px ${rows * h}px`, bgPos: `${at(column, w)} ${at(row, h)}` };
}

/** Spec 050 amendment (user, 2026-12-16): opaque pixel rectangle of one atlas cell, in cell pixel coordinates. */
export interface FlagBounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * FR-918 amendment: the opaque bounding box of `slot` in a decoded RGBA atlas (`atlasWidth` pixels wide). The border of the
 * viewer frame hugs this box so a square, 2:1 or pennant flag is not framed as a 3:2 cell; a fully transparent cell falls
 * back to the whole cell.
 */
export function flagCellBounds(rgba: ArrayLike<number>, atlasWidth: number, descriptor: FlagsDescriptor, slot: number): FlagBounds {
  const cellX = (slot % descriptor.columns) * descriptor.width;
  const cellY = Math.floor(slot / descriptor.columns) * descriptor.height;
  let x0 = descriptor.width;
  let y0 = descriptor.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < descriptor.height; y++) {
    const row = ((cellY + y) * atlasWidth + cellX) * 4;
    for (let x = 0; x < descriptor.width; x++) {
      if ((rgba[row + x * 4 + 3] ?? 0) > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? { x: 0, y: 0, w: descriptor.width, h: descriptor.height } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The opaque bounds of every slot of a decoded RGBA atlas (one pass per cell). */
export function flagAtlasBounds(rgba: ArrayLike<number>, descriptor: FlagsDescriptor): FlagBounds[] {
  const atlasWidth = descriptor.columns * descriptor.width;
  const out: FlagBounds[] = [];
  for (let slot = 0; slot < descriptor.count; slot++) out.push(flagCellBounds(rgba, atlasWidth, descriptor, slot));
  return out;
}

export interface FlagFrameBox {
  readonly width: string;
  readonly height: string;
  readonly bgSize: string;
  readonly bgPos: string;
}

const px = (value: number): string => {
  const rounded = Number(value.toFixed(3));
  return `${Object.is(rounded, -0) ? 0 : rounded}px`;
};

/**
 * FR-918 amendment: the frame box of one slot whose visible flag is `bounds` in its cell, fitted in `maxW` x `maxH` CSS px
 * with its own aspect ratio (contain, centred by the slot wrapper). The background shows exactly the cell region of `bounds`,
 * mapped into that box from the whole atlas, so transparent padding is never inside the border.
 */
export function flagFrameBox(descriptor: FlagsDescriptor, slot: number, bounds: FlagBounds, maxW: number, maxH: number): FlagFrameBox {
  const bw = bounds.w > 0 ? bounds.w : 1;
  const bh = bounds.h > 0 ? bounds.h : 1;
  const scale = Math.min(maxW / bw, maxH / bh);
  const column = slot % descriptor.columns;
  const row = Math.floor(slot / descriptor.columns);
  const rows = Math.ceil(descriptor.count / descriptor.columns);
  const offsetX = (column * descriptor.width + bounds.x) * scale;
  const offsetY = (row * descriptor.height + bounds.y) * scale;
  return {
    width: px(bw * scale),
    height: px(bh * scale),
    bgSize: `${px(descriptor.columns * descriptor.width * scale)} ${px(rows * descriptor.height * scale)}`,
    bgPos: `${px(-offsetX)} ${px(-offsetY)}`,
  };
}

/** What the icon slot of a faction shows. */
export type FlagIconMode = 'flag' | 'aligned-swatch' | 'legacy-swatch';

/**
 * FR-918, FR-921, FR-922, FR-917: `flag` for a flagged faction once the atlas is loaded; `aligned-swatch` (a colour block as wide as the
 * icon, so names stay aligned) for an unflagged faction of a map that has flags; `legacy-swatch` (the unchanged 12 x 12 square) on a
 * flagless map and, when the atlas could not be loaded, for every faction.
 */
export function flagIconMode(presentation: PresentationData, factionId: number, atlasLoaded: boolean, slots?: ReadonlyMap<number, number>): FlagIconMode {
  if (!hasFlags(presentation) || !atlasLoaded) return 'legacy-swatch';
  return (slots ?? flagSlotMap(presentation)).has(factionId) ? 'flag' : 'aligned-swatch';
}
