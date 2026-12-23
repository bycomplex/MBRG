// The checks of the flags of an uploaded package (spec 052 FR-964, FR-982; spec 051 FR-928..FR-932): the atlas bytes against the
// presentation data, the atlas cells against the manifest, the manifest against the licence rules and the catalogues. Runs inside
// the validator child only. What Commons has to confirm is returned, not asked: the child never touches the network.

import { isFlagsDescriptor, checkFlagAtlasHeader, checkFlagProvenance, commonsFileTitle, decodeRgbaPng, flagCellBytes, flagErrorItems, isCatalogueFlag, FLAG_CELL } from '@mbrg/shared';
import type { FlagsDescriptor, Inflate } from '@mbrg/shared';
import type { CommonsCheck } from './commons';
import { sha256Bytes } from './ids';

/** The largest `provenance.json`, in bytes: a full atlas of 1,024 entries fits, a padded one does not. */
export const PROVENANCE_MAX_BYTES = 1_048_576;

/** What a checked atlas gives: its digest, the manifest as stored, and the Commons files still to confirm. */
export interface CheckedFlags {
  readonly sha256: string;
  readonly provenanceJson: string;
  readonly commons: readonly CommonsCheck[];
}

export type FlagsCheck = { readonly ok: true; readonly flags: CheckedFlags } | { readonly ok: false; readonly items: readonly string[] };

const refused = (...items: string[]): { ok: false; items: string[] } => ({ ok: false, items });

/** The descriptor a parsed presentation declares: undefined without a `flags` member, null when the member is not one. */
export function declaredFlags(presentation: unknown): FlagsDescriptor | null | undefined {
  if (typeof presentation !== 'object' || presentation === null || Array.isArray(presentation) || !Object.hasOwn(presentation, 'flags')) return undefined;
  const flags: unknown = (presentation as { flags?: unknown }).flags;
  return isFlagsDescriptor(flags) ? flags : null;
}

/**
 * Before any decode: the files and the descriptor must agree. No `flags` member means no atlas and no manifest; a descriptor
 * means both, a `flags.png` of 64 x 42 cells (`flags.webp` and SVG are not accepted on upload). An invalid descriptor is left to
 * the presentation check, which names it.
 */
export function flagFileItems(descriptor: FlagsDescriptor | null | undefined, hasAtlas: boolean, hasManifest: boolean): readonly string[] {
  if (descriptor === undefined) return hasAtlas || hasManifest ? ['unknown-file'] : [];
  if (descriptor === null) return [];
  if (descriptor.file !== 'flags.png') return ['unsupported-file'];
  if (descriptor.width !== FLAG_CELL.width || descriptor.height !== FLAG_CELL.height) return ['invalid-flags'];
  if (!hasAtlas) return ['missing-file'];
  return hasManifest ? [] : ['invalid-provenance'];
}

/** The atlas and manifest of a package whose presentation data passed. */
export async function checkFlags(descriptor: FlagsDescriptor, atlas: Uint8Array, manifest: Uint8Array, inflate: Inflate): Promise<FlagsCheck> {
  const header = checkFlagAtlasHeader(atlas, descriptor);
  if (!header.ok) return refused(...header.errors.map((e) => e.kind));
  if (sha256Bytes(atlas) !== descriptor.sha256) return refused('atlas-digest-mismatch');
  const { width, height } = header.value;
  const decoded = await decodeRgbaPng(atlas, inflate, { maxSide: Math.max(width, height), maxPixels: width * height }).catch(() => undefined);
  if (decoded === undefined || !decoded.ok) return refused('atlas-invalid-png');

  const cells: string[] = [];
  const slots = descriptor.columns * Math.ceil(descriptor.count / descriptor.columns);
  for (let slot = 0; slot < slots; slot++) {
    const cell = flagCellBytes(decoded.value.data, width, descriptor, slot);
    if (slot < descriptor.count) cells.push(sha256Bytes(cell));
    // A cell past the count has no provenance entry, so it must hold nothing.
    else if (cell.some((byte) => byte !== 0)) return refused('atlas-unused-cell');
  }

  if (manifest.length > PROVENANCE_MAX_BYTES) return refused('invalid-provenance');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest));
  } catch {
    return refused('invalid-provenance');
  }
  const checked = checkFlagProvenance(parsed, { descriptor, cellSha256: cells, isCatalogueFlag });
  if (!checked.ok) return refused(...flagErrorItems(checked.errors));
  const commons: CommonsCheck[] = [];
  for (const entry of checked.value.flags) {
    if (entry.origin === 'wikimedia-commons') commons.push({ slot: entry.slot, title: commonsFileTitle(entry.sourceUrl) as string, sha1: entry.sourceSha1 as string });
  }
  return { ok: true, flags: { sha256: descriptor.sha256, provenanceJson: JSON.stringify(checked.value), commons } };
}
