// Spec 052 FR-978, FR-979, FR-982: pure layout of a browser flag atlas (64 x 42 RGBA cells, up to 16 columns and 1024
// flags). The RGBA grid is zeroed, so unused cells of a partly filled last row stay completely transparent.
import { FLAG_CELL, type FlagsDescriptor, type Result } from '@mbrg/shared';

export const FLAG_ATLAS_MAX_COLUMNS = 16;
export const FLAG_ATLAS_MAX_COUNT = 1024;
export const FLAG_CELL_BYTES = FLAG_CELL.width * FLAG_CELL.height * 4;

export interface FlagCellInput {
  readonly key: string;
  /** Row-major 64 x 42 RGBA bytes (10,752 bytes). */
  readonly bytes: Uint8Array;
}

export interface FlagAtlasSlot {
  readonly key: string;
  readonly slot: number;
}

export interface FlagAtlasSlotInfo {
  readonly key: string;
  readonly slot: number;
  /** SHA-256 over this slot's 10,752 RGBA bytes. */
  readonly cellSha256: string;
}

export interface FlagAtlasLayout {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly count: number;
  readonly rgba: Uint8Array;
  readonly slots: readonly FlagAtlasSlot[];
  readonly unique: readonly FlagCellInput[];
}

export interface PackedFlagAtlas {
  /** The flags.png bytes (IHDR, IDAT, IEND only). */
  readonly bytes: Uint8Array;
  readonly descriptor: FlagsDescriptor;
  readonly slots: readonly FlagAtlasSlotInfo[];
}

export type FlagAtlasError =
  | { readonly kind: 'empty-flag-atlas' }
  | { readonly kind: 'flag-too-many'; readonly count: number; readonly cap: number }
  | { readonly kind: 'invalid-flag-cell'; readonly key: string }
  | { readonly kind: 'flag-atlas-too-large'; readonly bytes: number; readonly cap: number }
  | { readonly kind: 'flag-atlas-encode-failed' };

export type FlagAtlasLayoutResult = Result<FlagAtlasLayout, FlagAtlasError>;
export type FlagAtlasResult =
  | { readonly ok: true; readonly atlas: PackedFlagAtlas }
  | { readonly ok: false; readonly errors: readonly FlagAtlasError[] };

/** The event of the flag atlas job inside the import worker. */
export interface FlagAtlasRequest {
  readonly job: 'flag-atlas';
  readonly flags: readonly FlagCellInput[];
}

export type FlagAtlasMessage = { readonly type: 'done'; readonly result: FlagAtlasResult };

/**
 * FR-978, FR-912: places flag cells in row-major order, sharing a slot for repeated keys (the first cell wins), up to
 * 16 columns and 1024 flags. Pure: no encoding; the bytes stay exactly the cells given.
 */
export function layoutFlagAtlas(flags: readonly FlagCellInput[]): FlagAtlasLayoutResult {
  const seen = new Set<string>();
  const unique: FlagCellInput[] = [];
  for (const flag of flags) {
    if (seen.has(flag.key)) continue;
    seen.add(flag.key);
    unique.push(flag);
  }
  if (unique.length === 0) return { ok: false, errors: [{ kind: 'empty-flag-atlas' }] };
  if (unique.length > FLAG_ATLAS_MAX_COUNT) {
    return { ok: false, errors: [{ kind: 'flag-too-many', count: unique.length, cap: FLAG_ATLAS_MAX_COUNT }] };
  }
  for (const flag of unique) {
    if (flag.key === '' || !(flag.bytes instanceof Uint8Array) || flag.bytes.length !== FLAG_CELL_BYTES) {
      return { ok: false, errors: [{ kind: 'invalid-flag-cell', key: flag.key }] };
    }
  }
  const count = unique.length;
  const columns = Math.min(FLAG_ATLAS_MAX_COLUMNS, count);
  const rows = Math.ceil(count / columns);
  const width = columns * FLAG_CELL.width;
  const height = rows * FLAG_CELL.height;
  const rgba = new Uint8Array(width * height * 4);
  const slots: FlagAtlasSlot[] = [];
  for (let slot = 0; slot < count; slot++) {
    const flag = unique[slot]!;
    slots.push({ key: flag.key, slot });
    const column = slot % columns;
    const row = Math.floor(slot / columns);
    for (let y = 0; y < FLAG_CELL.height; y++) {
      const from = y * FLAG_CELL.width * 4;
      const to = ((row * FLAG_CELL.height + y) * width + column * FLAG_CELL.width) * 4;
      rgba.set(flag.bytes.subarray(from, from + FLAG_CELL.width * 4), to);
    }
  }
  return { ok: true, value: { width, height, columns, count, rgba, slots, unique } };
}
