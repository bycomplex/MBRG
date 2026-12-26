// Spec 052 FR-978, FR-979, FR-982: atlas packing for the browser. Runs inside the import worker (and directly in tests):
// lays the 64 x 42 RGBA cells out, encodes flags.png with the platform compressor, hashes the atlas and every cell.
import { FLAG_ATLAS_MAX_BYTES, FLAG_CELL, type FlagsDescriptor } from '@mbrg/shared';
import {
  layoutFlagAtlas,
  type FlagAtlasError,
  type FlagAtlasRequest,
  type FlagAtlasResult,
  type FlagAtlasSlotInfo,
  type FlagCellInput,
  type PackedFlagAtlas,
} from '../core/flag-atlas-layout';
import type { JobMessage } from '../core/import-messages';
import { encodeRgbaPng } from './flag-png';
import { sha256Hex } from './web-crypto';

/**
 * FR-978, FR-979, FR-982: packs the given flag cells into one `flags.png` atlas (only IHDR, IDAT and IEND), leaving unused
 * cells zero, and returns its descriptor plus the slot and cell digest of every key. Cell digests are SHA-256 over the
 * exact 10,752 RGBA bytes in the cell's own `FlagCell` bytes (never re-encoded through a canvas).
 */
export async function packFlagAtlas(flags: readonly FlagCellInput[]): Promise<FlagAtlasResult> {
  const layout = layoutFlagAtlas(flags);
  if (!layout.ok) return { ok: false, errors: layout.errors };
  let bytes: Uint8Array;
  try {
    bytes = await encodeRgbaPng(layout.value.width, layout.value.height, layout.value.rgba);
  } catch {
    return { ok: false, errors: [{ kind: 'flag-atlas-encode-failed' }] };
  }
  if (bytes.length > FLAG_ATLAS_MAX_BYTES) {
    return { ok: false, errors: [{ kind: 'flag-atlas-too-large', bytes: bytes.length, cap: FLAG_ATLAS_MAX_BYTES }] };
  }
  const descriptor: FlagsDescriptor = {
    file: 'flags.png',
    width: FLAG_CELL.width,
    height: FLAG_CELL.height,
    columns: layout.value.columns,
    count: layout.value.count,
    sha256: await sha256Hex(bytes),
  };
  const slots: FlagAtlasSlotInfo[] = [];
  for (const slot of layout.value.slots) {
    const cell = layout.value.unique[slot.slot]!;
    slots.push({ key: slot.key, slot: slot.slot, cellSha256: await sha256Hex(cell.bytes) });
  }
  return { ok: true, atlas: { bytes, descriptor, slots } };
}

/** One run of the `flag-atlas` job in the import worker: posts one done message and transfers the atlas buffer. */
export async function runFlagAtlasJob(
  request: FlagAtlasRequest,
  post: (message: JobMessage, transfer?: ArrayBuffer[]) => void,
): Promise<void> {
  let result: FlagAtlasResult;
  try {
    result = await packFlagAtlas(request.flags);
  } catch {
    const errors: FlagAtlasError[] = [{ kind: 'flag-atlas-encode-failed' }];
    result = { ok: false, errors };
  }
  const transfers = result.ok ? [result.atlas.bytes.buffer as ArrayBuffer] : [];
  post({ type: 'done', result }, transfers);
}

export type { PackedFlagAtlas };
