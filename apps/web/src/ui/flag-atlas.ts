// The flag atlas of a map for the viewer (spec 050 FR-915, FR-916, FR-917, FR-922, NFR-264): asked for only when the presentation
// data declares one, once, and never an error for the caller: it is `undefined` when the map has no flags or the atlas fails.
import type { FlagsDescriptor, PresentationData } from '@mbrg/shared';
import type { MapSource } from '../core/map-source';
import type { LiveNet } from './live-net';

/** A verified atlas: the descriptor of the package and the file's bytes (their sha256 equals `descriptor.sha256`). */
export interface FlagAtlasData {
  readonly descriptor: FlagsDescriptor;
  readonly bytes: Uint8Array;
}

export async function loadFlagAtlas(net: LiveNet, source: MapSource, presentation: PresentationData): Promise<FlagAtlasData | undefined> {
  const descriptor = presentation.flags;
  if (descriptor === undefined) return undefined;
  const bytes = await net.readFlagAtlas(source, descriptor);
  return bytes === undefined ? undefined : { descriptor, bytes };
}
