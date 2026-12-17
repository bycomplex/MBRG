// Deterministic 64 x 42 PNG flag atlas packer (spec 050 FR-909, FR-910, FR-912, NFR-260, NFR-261). Pure: source bytes and an
// injected RGBA PNG codec come in; RGBA cells, the atlas bytes, the descriptor and the key -> slot map come out.
import type { FlagsDescriptor, Result } from '@mbrg/shared';
import { sha256Hex } from '../importer/sha256';

export const FLAG_CELL_WIDTH = 64;
export const FLAG_CELL_HEIGHT = 42;
export const FLAG_ATLAS_COLUMNS = 16;
/** FR-907, FR-910: source files are capped at 2 MiB (the atlas file limit). */
export const FLAG_SOURCE_MAX_BYTES = 2_097_152;
/** Descriptor count limit (FR-906). */
export const FLAG_ATLAS_MAX_COUNT = 1024;

export interface FlagImage {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA bytes, four per pixel. */
  readonly rgba: Uint8Array;
}

export interface RgbaCodec {
  encode(width: number, height: number, rgba: Uint8Array): Uint8Array;
  decode(bytes: Uint8Array): Result<FlagImage, { kind: 'invalid-png' }>;
}

export interface FlagSource {
  readonly key: string;
  readonly bytes: Uint8Array;
}

export interface FlagAtlas {
  readonly bytes: Uint8Array;
  readonly descriptor: FlagsDescriptor;
  /** Flag key -> zero-based slot, in first-use order. */
  readonly slots: ReadonlyMap<string, number>;
}

export type FlagPackerError =
  | { kind: 'empty-flag-atlas' }
  | { kind: 'flag-too-many'; count: number }
  | { kind: 'flag-too-large'; flag: string; bytes: number }
  | { kind: 'flag-bad-format'; flag: string }
  | { kind: 'flag-invalid-png'; flag: string }
  | { kind: 'flag-atlas-too-large'; bytes: number };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const isPng = (bytes: Uint8Array): boolean => bytes.length >= 8 && PNG_SIGNATURE.every((value, i) => bytes[i] === value);

/** Validates a source flag file (cap, PNG magic, decode) without touching the file system. */
export function decodeFlagSource(flag: string, bytes: Uint8Array, codec: RgbaCodec): Result<FlagImage, FlagPackerError> {
  if (bytes.length > FLAG_SOURCE_MAX_BYTES) return { ok: false, errors: [{ kind: 'flag-too-large', flag, bytes: bytes.length }] };
  if (!isPng(bytes)) return { ok: false, errors: [{ kind: 'flag-bad-format', flag }] };
  let image: FlagImage;
  try {
    const decoded = codec.decode(bytes);
    if (!decoded.ok) return { ok: false, errors: [{ kind: 'flag-invalid-png', flag }] };
    image = decoded.value;
  } catch {
    return { ok: false, errors: [{ kind: 'flag-invalid-png', flag }] };
  }
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1 || image.rgba.length !== image.width * image.height * 4) {
    return { ok: false, errors: [{ kind: 'flag-invalid-png', flag }] };
  }
  return { ok: true, value: image };
}

/**
 * FR-910: contains the source in a `cellW` x `cellH` RGBA cell, preserving its aspect ratio and centering it with transparent
 * padding (never stretching). An exact-size source is copied unchanged; sampling is nearest-neighbour with deterministic centers.
 */
export function fitFlagRgba(image: FlagImage, cellW: number = FLAG_CELL_WIDTH, cellH: number = FLAG_CELL_HEIGHT): Uint8Array {
  const out = new Uint8Array(cellW * cellH * 4);
  if (image.width < 1 || image.height < 1) return out;
  const scale = Math.min(cellW / image.width, cellH / image.height);
  const width = Math.max(1, Math.min(cellW, Math.round(image.width * scale)));
  const height = Math.max(1, Math.min(cellH, Math.round(image.height * scale)));
  const left = Math.floor((cellW - width) / 2);
  const top = Math.floor((cellH - height) / 2);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor(((y + 0.5) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor(((x + 0.5) * image.width) / width));
      const from = (sy * image.width + sx) * 4;
      const to = ((top + y) * cellW + (left + x)) * 4;
      out[to] = image.rgba[from]!;
      out[to + 1] = image.rgba[from + 1]!;
      out[to + 2] = image.rgba[from + 2]!;
      out[to + 3] = image.rgba[from + 3]!;
    }
  }
  return out;
}

/**
 * FR-909, FR-912: packs the referenced flags into one deterministic RGBA PNG (at most 16 columns, 64 x 42 cells, row-major).
 * Sources sharing a key share one slot (the first occurrence is used); the returned `slots` maps every key to its slot.
 */
export function packFlagAtlas(
  sources: readonly FlagSource[],
  codec: RgbaCodec,
  options: { readonly cellWidth?: number; readonly cellHeight?: number; readonly columns?: number } = {},
): Result<FlagAtlas, FlagPackerError> {
  if (sources.length === 0) return { ok: false, errors: [{ kind: 'empty-flag-atlas' }] };
  const slots = new Map<string, number>();
  const unique: FlagSource[] = [];
  for (const source of sources) {
    if (slots.has(source.key)) continue;
    slots.set(source.key, unique.length);
    unique.push(source);
  }
  if (unique.length > FLAG_ATLAS_MAX_COUNT) return { ok: false, errors: [{ kind: 'flag-too-many', count: unique.length }] };
  const cellW = options.cellWidth ?? FLAG_CELL_WIDTH;
  const cellH = options.cellHeight ?? FLAG_CELL_HEIGHT;
  const columns = Math.min(options.columns ?? FLAG_ATLAS_COLUMNS, unique.length);
  const rows = Math.ceil(unique.length / columns);
  const width = columns * cellW;
  const height = rows * cellH;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < unique.length; i++) {
    const source = unique[i]!;
    const decoded = decodeFlagSource(source.key, source.bytes, codec);
    if (!decoded.ok) return decoded;
    const cell = fitFlagRgba(decoded.value, cellW, cellH);
    const col = i % columns;
    const row = Math.floor(i / columns);
    for (let y = 0; y < cellH; y++) {
      const from = y * cellW * 4;
      const to = ((row * cellH + y) * width + col * cellW) * 4;
      rgba.set(cell.subarray(from, from + cellW * 4), to);
    }
  }
  const bytes = codec.encode(width, height, rgba);
  if (bytes.length > FLAG_SOURCE_MAX_BYTES) return { ok: false, errors: [{ kind: 'flag-atlas-too-large', bytes: bytes.length }] };
  const descriptor: FlagsDescriptor = {
    file: 'flags.png',
    width: cellW,
    height: cellH,
    columns,
    count: unique.length,
    sha256: sha256Hex(bytes),
  };
  return { ok: true, value: { bytes, descriptor, slots } };
}
