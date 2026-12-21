// Own PNG decoder for the map package images (viewer FR-134 and spec 052 FR-964). Pure: the inflate step is injected.
// Two files are accepted and nothing else: the id image (8-bit RGB, colour type 2) and the flag atlas (8-bit RGBA, colour
// type 6); both non-interlaced, made only of IHDR, consecutive IDAT chunks and IEND. Chunk and header checks, and the size
// limits, run before any inflate or pixel work: a header that declares a large image is refused while the file is still
// a few bytes in memory, and the inflate step is told the exact size it may produce.
import { decodePixel } from './pixel-codec';
import type { Result } from './types';

/** Error kind of this module (English identifier, listed in the language tests). */
export interface InvalidPng {
  kind: 'invalid-png';
}

export interface DecodedImage {
  width: number;
  height: number;
  /** Row-major 24-bit values, as decoded by the 003a FR-106 decode function. */
  values: Uint32Array;
}

export interface DecodedRgba {
  width: number;
  height: number;
  /** Row-major RGBA, four bytes per pixel. */
  data: Uint8Array;
}

/**
 * Inflates a zlib stream (the PNG compression method 0). May reject on corrupt data. `maxOutput` is the exact size the
 * decoder expects: an implementation must stop and reject as soon as it would produce more, so a small file that declares a
 * huge stream never allocates it. One-argument functions (they ignore the bound) stay valid, at their own risk.
 */
export type Inflate = (zlib: Uint8Array, maxOutput: number) => Promise<Uint8Array>;

/** Optional size limits, checked from the header before anything is inflated. */
export interface PngLimits {
  /** Largest width and largest height, in pixels. */
  maxSide?: number;
  /** Largest `width * height`. */
  maxPixels?: number;
}

/** The header facts of a PNG file: its size and colour type (no chunk past IHDR is read). */
export interface PngHeader {
  width: number;
  height: number;
  colorType: number;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_DIMENSION = 0x7fffffff;
/** Raw scanline data larger than this cannot be held in one typed array. */
const MAX_RAW_BYTES = 0x7fffffff;

const COLOR_RGB = 2;
const COLOR_RGBA = 6;

const fail = (): { ok: false; errors: InvalidPng[] } => ({ ok: false, errors: [{ kind: 'invalid-png' }] });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, from: number, to: number): number {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

const typeAt = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);

/**
 * Reads only the signature and the IHDR chunk (length, type, data and CRC): the size and colour type of an 8-bit,
 * non-interlaced PNG. Undefined when the file is not one. Costs a few bytes of work whatever the file size.
 */
export function readPngHeader(bytes: Uint8Array): PngHeader | undefined {
  if (bytes.length < 8 + 12 + 13) return undefined;
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) return undefined;
  const length = u32(bytes, 8);
  if (length !== 13 || typeAt(bytes, 12) !== 'IHDR') return undefined;
  if (crc32(bytes, 12, 12 + 4 + 13) !== u32(bytes, 12 + 4 + 13)) return undefined;
  const data = 16;
  const width = u32(bytes, data);
  const height = u32(bytes, data + 4);
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION) return undefined;
  // depth 8, compression 0, filter method 0, no interlacing
  if (bytes[data + 8] !== 8 || bytes[data + 10] !== 0 || bytes[data + 11] !== 0 || bytes[data + 12] !== 0) return undefined;
  return { width, height, colorType: bytes[data + 9]! };
}

/** Whether the header fits the limits (an unset limit is no limit). */
export function withinPngLimits(header: PngHeader, limits: PngLimits = {}): boolean {
  if (limits.maxSide !== undefined && (header.width > limits.maxSide || header.height > limits.maxSide)) return false;
  if (limits.maxPixels !== undefined && header.width * header.height > limits.maxPixels) return false;
  return true;
}

interface Layout {
  width: number;
  height: number;
  idat: Uint8Array[];
}

/** Chunk walk and header checks (no pixel work). Undefined when the file is not acceptable. */
function readLayout(bytes: Uint8Array, colorType: number, limits: PngLimits): Layout | undefined {
  const header = readPngHeader(bytes);
  if (header === undefined || header.colorType !== colorType || !withinPngLimits(header, limits)) return undefined;
  const { width, height } = header;

  let pos = 8;
  const idat: Uint8Array[] = [];
  let seenHeader = false;
  for (;;) {
    if (pos + 12 > bytes.length) return undefined;
    const length = u32(bytes, pos);
    const end = pos + 12 + length;
    if (length > MAX_DIMENSION || end > bytes.length) return undefined;
    const type = typeAt(bytes, pos + 4);
    if (crc32(bytes, pos + 4, pos + 8 + length) !== u32(bytes, pos + 8 + length)) return undefined;
    const data = pos + 8;

    if (!seenHeader) {
      if (type !== 'IHDR' || length !== 13) return undefined;
      seenHeader = true;
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(data, data + length));
    } else if (type === 'IEND') {
      // Exactly one IEND, empty, last, and at least one IDAT before it.
      if (length !== 0 || idat.length === 0 || end !== bytes.length) return undefined;
      return { width, height, idat };
    } else {
      return undefined; // any other chunk, including a repeated IHDR or a gap between IDAT chunks
    }
    pos = end;
  }
}

function joinParts(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Undoes the row filters (PNG filter types 0 to 4, `bpp` bytes per pixel). Undefined on an unknown type. */
function unfilter(lines: Uint8Array, width: number, height: number, bpp: number): Uint8Array | undefined {
  const stride = width * bpp;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const type = lines[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    const prev = row - stride;
    if (type > 4) return undefined;
    for (let x = 0; x < stride; x++) {
      const value = lines[src + x]!;
      const left = x >= bpp ? raw[row + x - bpp]! : 0;
      const up = y > 0 ? raw[prev + x]! : 0;
      let add = 0;
      if (type === 1) add = left;
      else if (type === 2) add = up;
      else if (type === 3) add = (left + up) >> 1;
      else if (type === 4) {
        const upLeft = y > 0 && x >= bpp ? raw[prev + x - bpp]! : 0;
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      raw[row + x] = (value + add) & 255;
    }
  }
  return raw;
}

/** Layout, inflate (bounded to the exact expected size) and unfilter: the raw pixel bytes, or undefined. */
async function decodeRaw(
  bytes: Uint8Array,
  inflate: Inflate,
  colorType: number,
  bpp: number,
  limits: PngLimits,
): Promise<{ width: number; height: number; raw: Uint8Array } | undefined> {
  const layout = readLayout(bytes, colorType, limits);
  if (layout === undefined) return undefined;
  const { width, height } = layout;
  const expected = height * (1 + bpp * width);
  if (!Number.isSafeInteger(expected) || expected > MAX_RAW_BYTES) return undefined;

  let lines: Uint8Array;
  try {
    lines = await inflate(joinParts(layout.idat), expected);
  } catch {
    return undefined;
  }
  if (lines.length !== expected) return undefined;
  const raw = unfilter(lines, width, height, bpp);
  return raw === undefined ? undefined : { width, height, raw };
}

/**
 * Decodes the id image PNG (8-bit RGB) to its 24-bit values. Any file outside the 003b FR-105 format or malformed
 * is `invalid-png` with no values. `inflate` is injected (a browser or Node `DecompressionStream`, or `zlib`).
 */
export async function decodeIdPng(bytes: Uint8Array, inflate: Inflate, limits: PngLimits = {}): Promise<Result<DecodedImage, InvalidPng>> {
  const decoded = await decodeRaw(bytes, inflate, COLOR_RGB, 3, limits);
  if (decoded === undefined) return fail();
  const { width, height, raw } = decoded;
  const values = new Uint32Array(width * height);
  for (let i = 0; i < values.length; i++) {
    const d = decodePixel(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]);
    if (!d.ok) return fail();
    values[i] = d.value;
  }
  return { ok: true, value: { width, height, values } };
}

/** Decodes an 8-bit RGBA PNG (the flag atlas of spec 050) to its bytes. Same rules and limits as `decodeIdPng`. */
export async function decodeRgbaPng(bytes: Uint8Array, inflate: Inflate, limits: PngLimits = {}): Promise<Result<DecodedRgba, InvalidPng>> {
  const decoded = await decodeRaw(bytes, inflate, COLOR_RGBA, 4, limits);
  if (decoded === undefined) return fail();
  return { ok: true, value: { width: decoded.width, height: decoded.height, data: decoded.raw } };
}
