// The checks of a finished map package on the server (spec 052 FR-964): the same `checkPackage` the viewer runs, plus the
// frame, the size caps and the digest. Runs ONLY inside the validator child process (`validator-child.ts`), never in the
// server's own event loop: the PNG decode and the pixel-contact check of a 4,096 px image are the heavy part.
// The result carries closed items only (error kinds, never a message, a value or a path).

import { inflateSync } from 'node:zlib';
import { UPLOAD_PREFIX_LENGTH, mapDigestBytes, readUploadHeader } from '@mbrg/protocol';
import type { UploadEntry } from '@mbrg/protocol';
import { checkPackage, decodeIdPng, readPngHeader, withinPngLimits } from '@mbrg/shared';
import { sha256Bytes } from './ids';

/** The caps the child applies (the settings' `userMaps` values it needs). */
export interface ValidationLimits {
  /** The largest upload, in bytes. */
  readonly uploadBytes: number;
  /** The largest image side; the pixel count is the square of it. */
  readonly maxSide: number;
  readonly maxTerritories: number;
  readonly maxFactions: number;
}

/** Why a package is refused, besides the kinds `checkPackage` reports (all closed identifiers). */
export const VALIDATION_ITEMS = ['invalid-json', 'invalid-png', 'image-too-large', 'too-many-territories', 'too-many-factions', 'package-too-heavy'] as const;

/** The three files a valid package holds, as stored. */
export interface PackageBytes {
  readonly 'map.json': Uint8Array;
  readonly 'ids.png': Uint8Array;
  readonly 'presentation.json': Uint8Array;
}

export type PackageVerdict =
  | {
      readonly ok: true;
      readonly name: string;
      readonly digest: string;
      readonly territories: number;
      readonly factions: number;
      readonly files: PackageBytes;
    }
  | { readonly ok: false; readonly kind: 'invalid-package'; readonly items: readonly string[] }
  /** The package carries a flag atlas, a provenance manifest or a `flags` descriptor: not accepted until spec 052 M4. */
  | { readonly ok: false; readonly kind: 'flags-not-supported' };

const refused = (...items: string[]): PackageVerdict => ({ ok: false, kind: 'invalid-package', items });

/** The bounded inflate of the decoder: node's zlib stops at `maxOutput` bytes, so a bomb never allocates more. */
export const boundedInflate = async (zlib: Uint8Array, maxOutput: number): Promise<Uint8Array> =>
  new Uint8Array(inflateSync(zlib, { maxOutputLength: Math.max(1, maxOutput) }));

const text = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');

function parse(bytes: Uint8Array): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text(bytes)) as unknown };
  } catch {
    return { ok: false };
  }
}

/** The number of entries of a parsed map and of its distinct owners, or undefined when the shape is not a list of entries. */
function countsOf(map: unknown): { territories: number; factions: number } | undefined {
  if (typeof map !== 'object' || map === null || Array.isArray(map)) return undefined;
  const list = (map as { territories?: unknown }).territories;
  if (!Array.isArray(list)) return undefined;
  const owners = new Set<unknown>();
  for (const entry of list as unknown[]) {
    if (typeof entry === 'object' && entry !== null && !Array.isArray(entry) && Object.hasOwn(entry, 'owner')) owners.add((entry as { owner: unknown }).owner);
  }
  return { territories: list.length, factions: owners.size };
}

const hasOwnFlags = (presentation: unknown): boolean =>
  typeof presentation === 'object' && presentation !== null && !Array.isArray(presentation) && Object.hasOwn(presentation, 'flags');

/** Splits a frame into its files by the header it declares. Errors are the closed frame items of the protocol. */
function split(frame: Uint8Array): { ok: true; name: string; files: Map<string, Uint8Array> } | { ok: false; item: string } {
  const read = readUploadHeader(frame, frame.length);
  if (!read.ok) return { ok: false, item: read.kind === 'refused' ? read.item : 'size-mismatch' };
  const files = new Map<string, Uint8Array>();
  for (const entry of read.files as readonly UploadEntry[]) files.set(entry.name, frame.subarray(entry.offset, entry.offset + entry.size));
  return { ok: true, name: read.name, files };
}

/**
 * Re-validates every byte of an upload frame (FR-964), trusting nothing the client says. The order is the cheap checks first:
 * frame, flags, JSON, header of the image against the side cap, counts, then the decode and `checkPackage`.
 */
export async function validatePackage(frame: Uint8Array, limits: ValidationLimits): Promise<PackageVerdict> {
  if (frame.length > limits.uploadBytes || frame.length < UPLOAD_PREFIX_LENGTH) return refused('size-mismatch');
  const framed = split(frame);
  if (!framed.ok) return refused(framed.item);
  const { files } = framed;
  // Spec 052 M1 accepts the three core files only. A flag atlas or a provenance manifest belongs to M4.
  if (files.has('flags.png') || files.has('provenance.json')) return { ok: false, kind: 'flags-not-supported' };
  const mapBytes = files.get('map.json') as Uint8Array;
  const imageBytes = files.get('ids.png') as Uint8Array;
  const presentationBytes = files.get('presentation.json') as Uint8Array;

  const map = parse(mapBytes);
  const presentation = parse(presentationBytes);
  if (!map.ok || !presentation.ok) return refused('invalid-json');
  if (hasOwnFlags(presentation.value)) return { ok: false, kind: 'flags-not-supported' };

  // The image header decides the size before a single pixel is inflated.
  const header = readPngHeader(imageBytes);
  if (header === undefined) return refused('invalid-png');
  const pixelCap = limits.maxSide * limits.maxSide;
  if (!withinPngLimits(header, { maxSide: limits.maxSide, maxPixels: pixelCap })) return refused('image-too-large');

  const counts = countsOf(map.value);
  if (counts !== undefined) {
    const items: string[] = [];
    if (counts.territories > limits.maxTerritories) items.push('too-many-territories');
    if (counts.factions > limits.maxFactions) items.push('too-many-factions');
    if (items.length > 0) return refused(...items);
  }

  const image = await decodeIdPng(imageBytes, boundedInflate, { maxSide: limits.maxSide, maxPixels: pixelCap }).catch(() => undefined);
  if (image === undefined || !image.ok) return refused('invalid-png');

  const errors = checkPackage(map.value, presentation.value, image.value.width, image.value.height, image.value.values);
  if (errors.length > 0) return refused(...new Set(errors.map((e) => e.kind)));

  const digest = sha256Bytes(mapDigestBytes({ 'map.json': mapBytes, 'ids.png': imageBytes, 'presentation.json': presentationBytes }));
  const factions = countsOf(map.value) as { territories: number; factions: number };
  return {
    ok: true,
    name: framed.name,
    digest,
    territories: factions.territories,
    factions: factions.factions,
    files: { 'map.json': mapBytes, 'ids.png': imageBytes, 'presentation.json': presentationBytes },
  };
}
