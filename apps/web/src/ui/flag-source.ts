// Spec 052 FR-978, FR-979, FR-980 (D5, D8): browser flag sources. A picked SVG, PNG or WebP up to 2 MiB is hashed with
// SHA-1 over its original bytes first, decoded only as a detached image from a blob: URL and drawn into a 64 x 42 RGBA
// cell. Catalogue cells are decoded straight to RGBA and never pass through a canvas. No source is uploaded.
import {
  FLAG_ATLAS_MAX_BYTES,
  FLAG_CELL,
  decodeRgbaPng,
  type FlagProvenanceEntry,
  type Result,
} from '@mbrg/shared';
import { FLAG_CELL_BYTES } from '../core/flag-atlas-layout';
export { FLAG_CELL_BYTES };
import type { CatalogueFlag } from '../core/flag-catalogue';
import { flagFitBox } from '../core/flags';
import { prepareSvgForImage, type SvgScanError } from '../core/flag-source-scan';
import { stripeCell, type StripeFlagError, type StripeFlagSpec } from '../core/flag-stripe';
import { sha1Hex, sha256Hex } from './web-crypto';

/** FR-979 (D8): the largest picked source file (2 MiB). */
export const FLAG_SOURCE_MAX_BYTES = FLAG_ATLAS_MAX_BYTES;

export type FlagSourceFormat = 'svg' | 'png' | 'webp';

export interface FlagCell {
  /** Raw row-major 64 x 42 RGBA bytes (10,752 bytes). */
  readonly bytes: Uint8Array;
  /** SHA-256 over those 10,752 bytes (the server's cellSha256). */
  readonly sha256: string;
}

export interface RasterisedFlag {
  readonly format: FlagSourceFormat;
  /** SHA-1 of the original picked bytes, computed before rasterising (Commons original-file hash). */
  readonly sourceSha1: string;
  readonly cell: FlagCell;
}

export type FlagSourceError =
  | SvgScanError
  | { readonly kind: 'flag-too-large'; readonly bytes: number; readonly cap: number }
  | { readonly kind: 'flag-decode-failed' }
  | { readonly kind: 'flag-tainted-canvas' };

const fail = <E>(error: E): Result<never, E> => ({ ok: false, errors: [error] });

async function inflateBounded(zlib: Uint8Array, maxOutput: number): Promise<Uint8Array> {
  const reader = new Blob([zlib as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value as Uint8Array;
    total += part.length;
    if (total > maxOutput) {
      await reader.cancel();
      throw new RangeError('inflated flag cell is larger than expected');
    }
    parts.push(part);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function isPng(bytes: Uint8Array): boolean {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return bytes.length >= signature.length && signature.every((value, i) => bytes[i] === value);
}

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

async function drawToCell(bytes: Uint8Array, mime: string, format: FlagSourceFormat, sourceSha1: string): Promise<Result<RasterisedFlag, FlagSourceError>> {
  let url: string | undefined;
  try {
    url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
    // Detached image: never appended to the DOM and decoded strictly as an image (no scripts, no external loads).
    const image = document.createElement('img');
    image.setAttribute('src', url);
    try {
      await image.decode();
    } catch {
      return fail({ kind: 'flag-decode-failed' } as const);
    }
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) {
      return fail({ kind: 'flag-decode-failed' } as const);
    }
    const fit = flagFitBox(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = FLAG_CELL.width;
    canvas.height = FLAG_CELL.height;
    const context = canvas.getContext('2d');
    if (context === null) return fail({ kind: 'flag-decode-failed' } as const);
    context.clearRect(0, 0, FLAG_CELL.width, FLAG_CELL.height);
    try {
      context.drawImage(image, fit.x, fit.y, fit.width, fit.height);
    } catch {
      return fail({ kind: 'flag-decode-failed' } as const);
    }
    let pixels: Uint8ClampedArray;
    try {
      pixels = context.getImageData(0, 0, FLAG_CELL.width, FLAG_CELL.height).data;
    } catch {
      return fail({ kind: 'flag-tainted-canvas' } as const);
    }
    if (pixels.length !== FLAG_CELL_BYTES) return fail({ kind: 'flag-decode-failed' } as const);
    const cellBytes = new Uint8Array(FLAG_CELL_BYTES);
    cellBytes.set(pixels);
    const sha256 = await sha256Hex(cellBytes);
    return { ok: true, value: { format, sourceSha1, cell: { bytes: cellBytes, sha256 } } };
  } catch {
    return fail({ kind: 'flag-decode-failed' } as const);
  } finally {
    if (url !== undefined) URL.revokeObjectURL(url);
  }
}

/**
 * FR-979 (D8): turns SVG, PNG or WebP bytes (at most 2 MiB) into a 64 x 42 RGBA cell. The SHA-1 of the original bytes is
 * computed first. SVG is never inserted in the DOM and never parsed with DOMParser: its root tag is scanned purely for
 * width/height or viewBox, the size is written into the render copy when missing, and only a detached blob: image is
 * decoded before drawing to the canvas. Errors are closed kinds mapped to Spanish by the strings module.
 */
export async function rasteriseFlagSource(bytes: Uint8Array): Promise<Result<RasterisedFlag, FlagSourceError>> {
  if (bytes.length > FLAG_SOURCE_MAX_BYTES) {
    return fail({ kind: 'flag-too-large', bytes: bytes.length, cap: FLAG_SOURCE_MAX_BYTES });
  }
  let sourceSha1: string;
  try {
    sourceSha1 = await sha1Hex(bytes);
  } catch {
    return fail({ kind: 'flag-decode-failed' });
  }
  if (isPng(bytes)) return drawToCell(bytes, 'image/png', 'png', sourceSha1);
  if (isWebp(bytes)) return drawToCell(bytes, 'image/webp', 'webp', sourceSha1);
  const prepared = prepareSvgForImage(bytes);
  if (!prepared.ok) return { ok: false, errors: prepared.errors };
  return drawToCell(prepared.value.bytes, 'image/svg+xml', 'svg', sourceSha1);
}

/** Checks the 2 MiB cap before reading a picked file, then rasterises its original bytes. */
export async function readFlagSourceFile(file: Blob): Promise<Result<RasterisedFlag, FlagSourceError>> {
  if (file.size > FLAG_SOURCE_MAX_BYTES) {
    return fail({ kind: 'flag-too-large', bytes: file.size, cap: FLAG_SOURCE_MAX_BYTES });
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return fail({ kind: 'flag-decode-failed' });
  }
  return rasteriseFlagSource(bytes);
}

/**
 * FR-979.1, FR-982: decodes one built-in catalogue cell with the shared PNG decoder into its exact 10,752 RGBA bytes and
 * digest. No canvas is involved: canvas premultiplied alpha would alter the bytes and fail the server's digest check.
 */
export async function catalogueFlagCell(flag: CatalogueFlag): Promise<Result<FlagCell, FlagSourceError>> {
  let pngBytes: Uint8Array;
  try {
    pngBytes = Uint8Array.from(atob(flag.png), (c) => c.charCodeAt(0));
  } catch {
    return fail({ kind: 'flag-decode-failed' });
  }
  const decoded = await decodeRgbaPng(pngBytes, inflateBounded, {
    maxSide: Math.max(FLAG_CELL.width, FLAG_CELL.height),
    maxPixels: FLAG_CELL.width * FLAG_CELL.height,
  }).catch(() => undefined);
  if (
    decoded === undefined ||
    !decoded.ok ||
    decoded.value.width !== FLAG_CELL.width ||
    decoded.value.height !== FLAG_CELL.height ||
    decoded.value.data.length !== FLAG_CELL_BYTES
  ) {
    return fail({ kind: 'flag-decode-failed' });
  }
  return { ok: true, value: { bytes: decoded.value.data, sha256: await sha256Hex(decoded.value.data) } };
}

/** FR-979.3: the stripe tool's cell and digest (own work, CC0). Invalid specs give `invalid-stripe-flag`. */
export async function stripeFlag(spec: StripeFlagSpec): Promise<Result<FlagCell, StripeFlagError>> {
  const cell = stripeCell(spec);
  if (!cell.ok) return cell;
  return { ok: true, value: { bytes: cell.value, sha256: await sha256Hex(cell.value) } };
}

/** Provenance fields of a built-in catalogue flag, ready to combine with `slot` and `cellSha256` in provenance.json. */
export type FlagProvenanceFields = Omit<FlagProvenanceEntry, 'slot' | 'cellSha256'>;

export function catalogueFlagProvenance(flag: CatalogueFlag): FlagProvenanceFields {
  return {
    origin: 'catalogue',
    licence: flag.licence,
    ...(flag.licenceUrl === undefined ? {} : { licenceUrl: flag.licenceUrl }),
    ...(flag.sourceUrl === undefined ? {} : { sourceUrl: flag.sourceUrl }),
    author: flag.author,
  };
}
