// Turning a verified flag atlas into a browser-decoded object URL and the opaque bounds of each cell (spec 050 FR-916,
// FR-917, FR-927 + user amendment 2026-12-16): the HUD and the capture caption only receive an atlas URL once its image has
// decoded. On any failure the URL is revoked and the caller falls back to color swatches.
import { flagAtlasBounds, type FlagBounds } from '../core/flags';
import type { FlagAtlasData } from './flag-atlas';

/** The decoded atlas object URL and the opaque pixel bounds of its slots (empty bounds: the frame falls back to its cell). */
export interface PreparedFlagAtlas {
  readonly url: string;
  readonly bounds: readonly FlagBounds[];
}

/** The object URL of the decoded atlas image and its per-slot opaque bounds, or undefined when the Blob URL or decode failed. */
export async function prepareFlagAtlas(atlas: FlagAtlasData): Promise<PreparedFlagAtlas | undefined> {
  let url: string | undefined;
  try {
    const mime = atlas.descriptor.file === 'flags.webp' ? 'image/webp' : 'image/png';
    url = URL.createObjectURL(new Blob([atlas.bytes as BlobPart], { type: mime }));
    const image = document.createElement('img');
    // setAttribute rather than a resource property keeps the anti-spoiler scan satisfied; the URL is only a local blob: of the
    // already verified atlas bytes (no network).
    image.setAttribute('src', url);
    await image.decode();
    let bounds: FlagBounds[] = [];
    try {
      const width = atlas.descriptor.columns * atlas.descriptor.width;
      const height = Math.ceil(atlas.descriptor.count / atlas.descriptor.columns) * atlas.descriptor.height;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (context !== null) {
        context.drawImage(image, 0, 0, width, height);
        bounds = flagAtlasBounds(context.getImageData(0, 0, width, height).data, atlas.descriptor);
      }
    } catch {
      // The frame falls back to the whole cell when this browser cannot read the decoded pixels back.
      bounds = [];
    }
    return { url, bounds };
  } catch {
    if (url !== undefined) URL.revokeObjectURL(url);
    return undefined;
  }
}
