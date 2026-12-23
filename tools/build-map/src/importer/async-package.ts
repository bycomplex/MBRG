// Spec 052 FR-956: the import for a runtime with no synchronous zlib (the browser). Browsers only offer asynchronous
// `CompressionStream`, so the conversion runs first and the id image is encoded and read back here. The PNG bytes are
// not those of the CLI (the compressor differs); its pixels are (DU2).
import { decodeIdPng } from '@mbrg/shared';
import { crc32 } from '../core/crc32';
import { formatJson } from '../core/json';
import { toRgb } from '../core/rgb';
import { checkRoundTrip } from '../core/self-check';
import type { BuildFiles } from '../core/types';
import { convertMap, type ConvertInput, type Converted, type ImportFailure, type ImportOutcome } from './import';

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream, maxOutput: number): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value as Uint8Array;
    length += part.length;
    if (length > maxOutput) {
      await reader.cancel();
      throw new RangeError('stream longer than expected');
    }
    parts.push(part);
  }
  return joined(parts, length);
}

function joined(parts: readonly Uint8Array[], length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The id image as an 8-bit RGB PNG with unfiltered rows (FR-105: IHDR, IDAT, IEND and nothing else). */
export async function encodeIdPng(width: number, height: number, pixels: Uint32Array): Promise<Uint8Array> {
  const rgb = toRgb(pixels);
  const stride = 3 * width;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const data = await pipe(raw, new CompressionStream('deflate'), Infinity);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', new Uint8Array(0))];
  return joined(parts, parts.reduce((n, part) => n + part.length, 0));
}

/** The files of a conversion: the two JSON texts of the CLI, the encoded and re-read id image and the flag atlas. */
export async function encodePackage(converted: Converted): Promise<{ ok: true; files: BuildFiles } | ImportFailure> {
  const { map, presentation, pixels, width, height, flags, preview } = converted;
  const image = await encodeIdPng(width, height, pixels);
  const decoded = await decodeIdPng(image, (zlib, maxOutput) => pipe(zlib as Uint8Array<ArrayBuffer>, new DecompressionStream('deflate'), maxOutput));
  const errors = checkRoundTrip(decoded, width, height, pixels);
  if (errors.length > 0) return { ok: false, stage: 'self-check', errors, preview };
  return { ok: true, files: { map: formatJson(map), presentation: formatJson(presentation), image, ...(flags === undefined ? {} : { flags }) } };
}

/** `buildPackage` without a synchronous PNG codec: `convertMap`, then `encodePackage`. */
export async function buildPackageAsync(input: ConvertInput): Promise<ImportOutcome> {
  const converted = convertMap(input);
  if (!converted.ok) return converted;
  const encoded = await encodePackage(converted);
  if (!encoded.ok) return encoded;
  const { map, presentation, pixels, width, height, details, preview } = converted;
  return { ok: true, map, presentation, pixels, width, height, files: encoded.files, details, preview };
}
