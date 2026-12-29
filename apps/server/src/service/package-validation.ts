// The checks of a finished map package on the server (spec 052 FR-964): the same `checkPackage` the viewer runs, plus the
// frame, the size caps and the digest. Runs ONLY inside the validator child process (`validator-child.ts`), never in the
// server's own event loop: the PNG decode and the pixel-contact check of a 4,096 px image are the heavy part.
// The result carries closed items only (error kinds, never a message, a value or a path).

import { inflateSync } from 'node:zlib';
import { UPLOAD_PREFIX_LENGTH, mapDigestBytes, readUploadHeader } from '@mbrg/protocol';
import type { UploadEntry } from '@mbrg/protocol';
import type { PresentationData } from '@mbrg/shared';
import { checkPackage, decodeIdPng, englishNameProblems, isMapSourceId, readPngHeader, shortNameProblems, withinPngLimits } from '@mbrg/shared';
import { checkFlags, declaredFlags, flagFileItems } from './flag-package';
import type { CheckedFlags } from './flag-package';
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
export const VALIDATION_ITEMS = ['invalid-json', 'invalid-png', 'image-too-large', 'too-many-territories', 'too-many-factions', 'package-too-heavy', 'invalid-source', 'invalid-short-name', 'duplicate-short-name', 'invalid-english-name', 'duplicate-english-name'] as const;

/** The files of a valid package, as stored: the three core ones, and the atlas of a flagged map. */
export interface PackageBytes {
  readonly 'map.json': Uint8Array;
  readonly 'ids.png': Uint8Array;
  readonly 'presentation.json': Uint8Array;
  readonly 'flags.png'?: Uint8Array;
}

export type PackageVerdict =
  | {
      readonly ok: true;
      readonly name: string;
      readonly digest: string;
      readonly territories: number;
      readonly factions: number;
      readonly files: PackageBytes;
      /** Present for a flagged map only. */
      readonly flags?: CheckedFlags;
    }
  | { readonly ok: false; readonly kind: 'invalid-package'; readonly items: readonly string[] };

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
 * frame, JSON, the flag files against the descriptor, header of the image against the side cap, counts, then the decode,
 * `checkPackage` and, for a flagged map, the atlas and its provenance.
 */
export async function validatePackage(frame: Uint8Array, limits: ValidationLimits): Promise<PackageVerdict> {
  if (frame.length > limits.uploadBytes || frame.length < UPLOAD_PREFIX_LENGTH) return refused('size-mismatch');
  const framed = split(frame);
  if (!framed.ok) return refused(framed.item);
  const { files } = framed;
  const mapBytes = files.get('map.json') as Uint8Array;
  const imageBytes = files.get('ids.png') as Uint8Array;
  const presentationBytes = files.get('presentation.json') as Uint8Array;

  const map = parse(mapBytes);
  const presentation = parse(presentationBytes);
  if (!map.ok || !presentation.ok) return refused('invalid-json');
  // FR-987: the data source is a code of the closed list or nothing: no user writes an attribution of their own.
  const named = presentation.value;
  if (typeof named === 'object' && named !== null && Object.hasOwn(named, 'source') && !isMapSourceId((named as { source?: unknown }).source)) return refused('invalid-source');
  const descriptor = declaredFlags(presentation.value);
  const atlas = files.get('flags.png');
  const manifest = files.get('provenance.json');
  const flagItems = flagFileItems(descriptor, atlas !== undefined, manifest !== undefined);
  if (flagItems.length > 0) return refused(...flagItems);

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
  // FR-989: `checkPackage` leaves short names alone (a viewer must not stop over one), so an upload is judged here.
  const shortNames = shortNameProblems((presentation.value as PresentationData).factions);
  if (shortNames.length > 0) return refused(...new Set(shortNames.map((p) => `${p.problem}-short-name`)));
  // The optional English names likewise: a viewer falls back to the original name, an upload is refused.
  const { factions: factionEntries, territories: territoryEntries } = presentation.value as PresentationData;
  const english = englishNameProblems(factionEntries, territoryEntries);
  if (english.length > 0) return refused(...new Set(english.map((p) => `${p.problem}-english-name`)));

  // A descriptor that is not one was refused by `checkPackage`; a declared one has both its files (`flagFileItems`).
  const flags = descriptor === undefined || descriptor === null ? undefined : await checkFlags(descriptor, atlas as Uint8Array, manifest as Uint8Array, boundedInflate);
  if (flags !== undefined && !flags.ok) return refused(...flags.items);

  const digest = sha256Bytes(mapDigestBytes({ 'map.json': mapBytes, 'ids.png': imageBytes, 'presentation.json': presentationBytes }));
  const factions = countsOf(map.value) as { territories: number; factions: number };
  return {
    ok: true,
    name: framed.name,
    digest,
    territories: factions.territories,
    factions: factions.factions,
    files: { 'map.json': mapBytes, 'ids.png': imageBytes, 'presentation.json': presentationBytes, ...(flags === undefined ? {} : { 'flags.png': atlas as Uint8Array }) },
    ...(flags === undefined ? {} : { flags: flags.flags }),
  };
}
