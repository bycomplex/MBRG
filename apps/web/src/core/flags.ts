// Faction flags in the viewer (spec 050 FR-918, FR-921, FR-922, NFR-261). Pure: the presentation data comes in, slot arithmetic and the
// icon mode come out. The atlas bytes, the Blob URL and the DOM live in `ui/`.
import type { FlagsDescriptor, PresentationData } from '@mbrg/shared';

/** The atlas cells are 64 x 42 (about 3:2); the icon frame keeps this aspect. */
export const FLAG_CELL_ASPECT = 64 / 42;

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
