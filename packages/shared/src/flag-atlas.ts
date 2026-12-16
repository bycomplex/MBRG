import type { FlagFileName, FlagsDescriptor } from './package-types';
import type { Result } from './types';

/** Spec 050 FR-901, FR-913: the two fixed names of a flag atlas file (never SVG, never a path). */
export const FLAG_FILE_NAMES: readonly FlagFileName[] = ['flags.png', 'flags.webp'];
const FLAGS_FIELDS: readonly string[] = ['file', 'width', 'height', 'columns', 'count', 'sha256'];
const SHA256_HEX = /^[0-9a-f]{64}$/;

const intIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * Spec 050 FR-906: whether `v` is a `flags` descriptor with exactly its six own members, each within the bounds (file name,
 * cell size, grid, count, digest). The one reading of the descriptor: `checkPresentation` and the server's package load use it.
 */
export function isFlagsDescriptor(v: unknown): v is FlagsDescriptor {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  for (const field of Object.keys(o)) if (!FLAGS_FIELDS.includes(field)) return false;
  const own = (k: string): unknown => (Object.hasOwn(v, k) ? o[k] : undefined);
  const file = own('file');
  if (typeof file !== 'string' || !(FLAG_FILE_NAMES as readonly string[]).includes(file)) return false;
  const width = own('width');
  const height = own('height');
  const columns = own('columns');
  const count = own('count');
  if (!intIn(width, 16, 128) || !intIn(height, 12, 96) || !intIn(columns, 1, 64) || !intIn(count, 1, 1024)) return false;
  if (columns * width > 4096 || Math.ceil(count / columns) * height > 4096) return false;
  const sha = own('sha256');
  return typeof sha === 'string' && SHA256_HEX.test(sha);
}

/** Spec 050 FR-907: the largest flag atlas file, in bytes (2 MiB). */
export const FLAG_ATLAS_MAX_BYTES = 2_097_152;

/** Spec 050 FR-907: why a flag atlas file is refused. `expected` is the grid size the descriptor asks for. */
export type FlagAtlasError =
  | { kind: 'atlas-too-large' }
  | { kind: 'atlas-bad-type' }
  | { kind: 'atlas-truncated' }
  | { kind: 'atlas-bad-dimensions'; expected: { width: number; height: number } };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_LENGTH_AND_TYPE = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
const VP8_CHUNK = [0x56, 0x50, 0x38, 0x20];
const VP8L_CHUNK = [0x56, 0x50, 0x38, 0x4c];
const VP8X_CHUNK = [0x56, 0x50, 0x38, 0x58];
const VP8_START_CODE = [0x9d, 0x01, 0x2a];

/** True when a byte that exists differs from `want` at `offset`; bytes past the end are not compared (that is truncation). */
function differs(bytes: Uint8Array, offset: number, want: readonly number[]): boolean {
  for (let i = 0; i < want.length; i += 1) {
    const at = offset + i;
    if (at < bytes.length && bytes[at] !== want[i]) return true;
  }
  return false;
}

const u32be = (b: Uint8Array, at: number): number => ((b[at] as number) * 0x1000000) + (((b[at + 1] as number) << 16) | ((b[at + 2] as number) << 8) | (b[at + 3] as number));
const u32le = (b: Uint8Array, at: number): number => ((b[at + 3] as number) * 0x1000000) + (((b[at + 2] as number) << 16) | ((b[at + 1] as number) << 8) | (b[at] as number));
const u24le = (b: Uint8Array, at: number): number => (b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16);

type Size = { width: number; height: number };
type Read = { kind: 'size'; size: Size } | { kind: 'bad-type' } | { kind: 'truncated' };

const badType: Read = { kind: 'bad-type' };
const truncated: Read = { kind: 'truncated' };

/** PNG: the 8-byte signature, then a 13-byte IHDR chunk whose first fields are width and height (big endian). */
function readPng(bytes: Uint8Array): Read {
  if (differs(bytes, 0, PNG_SIGNATURE) || differs(bytes, 8, IHDR_LENGTH_AND_TYPE)) return badType;
  if (bytes.length < 24) return truncated;
  return { kind: 'size', size: { width: u32be(bytes, 16), height: u32be(bytes, 20) } };
}

/** WebP: `RIFF <size> WEBP`, then the first chunk (VP8, VP8L or VP8X) carries the image or canvas size. */
function readWebp(bytes: Uint8Array): Read {
  if (differs(bytes, 0, RIFF) || differs(bytes, 8, WEBP)) return badType;
  if (bytes.length < 20) return truncated;
  // A first chunk that is none of the three image headers (an animation, an unknown chunk) is not an atlas.
  const first = bytes.subarray(12, 16);
  const is = (want: readonly number[]): boolean => !differs(first, 0, want);
  if (!is(VP8_CHUNK) && !is(VP8L_CHUNK) && !is(VP8X_CHUNK)) return badType;
  // The RIFF size counts the bytes after its own field: a file shorter than it declares was cut.
  if (u32le(bytes, 4) + 8 > bytes.length) return truncated;
  if (is(VP8_CHUNK)) {
    // Frame tag (3 bytes), start code, then two 16-bit little-endian words: 14 bits of size, 2 bits of scale (ignored).
    if (differs(bytes, 23, VP8_START_CODE)) return badType;
    if (bytes.length < 30) return truncated;
    return { kind: 'size', size: { width: (bytes[26] as number) | (((bytes[27] as number) & 0x3f) << 8), height: (bytes[28] as number) | (((bytes[29] as number) & 0x3f) << 8) } };
  }
  if (is(VP8L_CHUNK)) {
    // Signature 0x2f, then 14 bits of width - 1 and 14 bits of height - 1 (little endian bit fields).
    if (bytes.length < 25) return truncated;
    if (bytes[20] !== 0x2f) return badType;
    const bits = u32le(bytes, 21);
    return { kind: 'size', size: { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 } };
  }
  // VP8X: flags (1 byte), 3 reserved, then canvas width - 1 and height - 1 as 24-bit little-endian numbers.
  if (bytes.length < 30) return truncated;
  return { kind: 'size', size: { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 } };
}

/**
 * Spec 050 FR-907, NFR-266. The header checks of a flag atlas file, from its bytes and the `flags` descriptor of the
 * presentation data: the size is at most 2 MiB; the magic bytes are those of `descriptor.file` (a PNG for `flags.png`, a
 * WebP for `flags.webp`; SVG, HTML and every other medium are `atlas-bad-type`); and the image size read from the header is
 * exactly `columns * width` by `ceil(count / columns) * height`. Only the header is read: the SHA-256 of the bytes is the
 * caller's check (FR-904). The descriptor must already have passed `checkPresentation`. Pure; reads its inputs only.
 */
export function checkFlagAtlasHeader(bytes: Uint8Array, descriptor: FlagsDescriptor): Result<Size, FlagAtlasError> {
  const fail = (error: FlagAtlasError): { ok: false; errors: FlagAtlasError[] } => ({ ok: false, errors: [error] });
  if (bytes.length > FLAG_ATLAS_MAX_BYTES) return fail({ kind: 'atlas-too-large' });
  const read = descriptor.file === 'flags.png' ? readPng(bytes) : readWebp(bytes);
  if (read.kind === 'bad-type') return fail({ kind: 'atlas-bad-type' });
  if (read.kind === 'truncated') return fail({ kind: 'atlas-truncated' });
  const expected = { width: descriptor.columns * descriptor.width, height: Math.ceil(descriptor.count / descriptor.columns) * descriptor.height };
  if (read.size.width !== expected.width || read.size.height !== expected.height) return fail({ kind: 'atlas-bad-dimensions', expected });
  return { ok: true, value: read.size };
}
