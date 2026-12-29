// Loads the committed dev map package from the viewer's own origin (FR-132). The only network code.
// The three files are Vite asset URLs of `maps/dev`: served from the repository in development and
// copied byte-identical into the build. No other address appears in the viewer sources.
import type { Result } from '@mbrg/shared';
import { parsePackage } from '../core/package';
import type { Artifact, PackageData, ReadError } from '../core/package';
import { MAP_NAMES_TIMEOUT_MS } from '../core/map-names';
import mapUrl from '../../../../maps/dev/map.json?url';
import presentationUrl from '../../../../maps/dev/presentation.json?url';
import imageUrl from '../../../../maps/dev/ids.png?url';
import namesEnUrl from '../../../../maps/dev/names-en.json?url';

/** The part of `fetch` the loader uses. */
export type FetchLike = (url: string) => Promise<{
  ok: boolean;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

/**
 * Inflates a zlib stream with the platform decompressor (browsers and Node 24 have it). `maxOutput` bounds the result: the
 * stream is cancelled and the call rejects as soon as it would produce more (spec 052 T1.1), so a small hostile file never
 * allocates a large one.
 */
export async function inflateStream(zlib: Uint8Array, maxOutput = Infinity): Promise<Uint8Array> {
  const stream = new Blob([zlib as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxOutput) {
      await reader.cancel();
      throw new RangeError('inflated data exceeds the bound');
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function readText(fetchImpl: FetchLike, url: string, artifact: Artifact): Promise<Result<string, ReadError>> {
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return { ok: false, errors: [{ kind: 'read-failed', artifact }] };
    return { ok: true, value: await response.text() };
  } catch {
    return { ok: false, errors: [{ kind: 'read-failed', artifact }] };
  }
}

async function readBytes(fetchImpl: FetchLike, url: string, artifact: Artifact): Promise<Result<Uint8Array, ReadError>> {
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return { ok: false, errors: [{ kind: 'read-failed', artifact }] };
    return { ok: true, value: new Uint8Array(await response.arrayBuffer()) };
  } catch {
    return { ok: false, errors: [{ kind: 'read-failed', artifact }] };
  }
}

/** Fetches the three files (same origin) and decodes them. The package checks of FR-133 come next. */
export async function loadPackage(fetchImpl: FetchLike = (url) => fetch(url)): Promise<Result<PackageData, ReadError>> {
  const [map, presentation, image] = await Promise.all([
    readText(fetchImpl, mapUrl, 'map'),
    readText(fetchImpl, presentationUrl, 'presentation'),
    readBytes(fetchImpl, imageUrl, 'image'),
  ]);
  if (!map.ok) return map;
  if (!presentation.ok) return presentation;
  if (!image.ok) return image;
  return parsePackage({ map: map.value, presentation: presentation.value, image: image.value }, inflateStream);
}

/** Fetches the optional English names file of the dev map with a timeout; returns undefined on any error or timeout. */
export async function loadDevEnglishNames(
  fetchImpl: (url: string, init?: RequestInit) => Promise<{ ok: boolean; text(): Promise<string> }> = (url, init) => fetch(url, init),
  timeoutMs = MAP_NAMES_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timed = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(undefined);
      }, timeoutMs);
    });
    const load = (async (): Promise<unknown> => {
      try {
        const response = await fetchImpl(namesEnUrl, { signal: controller.signal });
        if (!response.ok) return undefined;
        return JSON.parse(await response.text()) as unknown;
      } catch {
        return undefined;
      }
    })();
    return await Promise.race([load, timed]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
