// Turning a verified flag atlas into a browser-decoded object URL (spec 050 FR-916, FR-917, FR-927): the HUD and the capture
// caption only receive an atlas URL once its image has decoded. On any failure the URL is revoked and the caller falls back to
// colour swatches.
import type { FlagAtlasData } from './flag-atlas';

/** The object URL of the decoded atlas image, or undefined when the Blob URL or the image decode failed (nothing is left behind). */
export async function prepareFlagAtlas(atlas: FlagAtlasData): Promise<string | undefined> {
  let url: string | undefined;
  try {
    const mime = atlas.descriptor.file === 'flags.webp' ? 'image/webp' : 'image/png';
    url = URL.createObjectURL(new Blob([atlas.bytes as BlobPart], { type: mime }));
    const image = document.createElement('img');
    image.setAttribute('src', url);
    await image.decode();
    return url;
  } catch {
    if (url !== undefined) URL.revokeObjectURL(url);
    return undefined;
  }
}
