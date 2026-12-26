// Lazy-loaded, cached, non-blocking map thumbnail & background rasterizer for the Create Match screen.
// Fetches map.json + ids.png via PlayNet (never calling fetch directly), decodes off-thread with
// createImageBitmap, nearest-neighbor downsamples so 24-bit territory ids stay exact, and yields
// between stages so huge maps (e.g. spain-municipios with 8,778 territories) never block the UI.
import type { MapCounts } from '../core/map-catalog';
import {
  buildThumbnailColors,
  fitPreviewDimensions,
  parseThumbnailMap,
  rasterizeThumbnail,
} from '../core/map-thumbnail';
import type { MapSource } from '../core/map-source';
import type { PlayNet } from './live-net';
import { after } from './live-timer';

export interface MapPreviewResult {
  readonly url: string | undefined;
  readonly counts: MapCounts | undefined;
}

const MAX_PREVIEW_WIDTH = 840;
const MAX_PREVIEW_HEIGHT = 480;
const MAX_CONCURRENCY = 2;

const cache = new Map<string, Promise<MapPreviewResult>>();

interface QueueEntry {
  readonly key: string;
  readonly source: MapSource;
  readonly net: PlayNet;
  readonly resolve: (result: MapPreviewResult) => void;
}

const pending: QueueEntry[] = [];
let activeCount = 0;

const yieldMain = (): Promise<void> => new Promise((resolve) => { after(0, resolve); });

async function decodeIdsToRgba(
  blob: Blob,
): Promise<{ readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number } | undefined> {
  if (typeof createImageBitmap !== 'function') return undefined;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      bitmap = undefined;
    }
  }
  if (bitmap === undefined) return undefined;

  try {
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (srcW < 1 || srcH < 1) return undefined;
    const { width, height } = fitPreviewDimensions(srcW, srcH, MAX_PREVIEW_WIDTH, MAX_PREVIEW_HEIGHT);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return undefined;
    // Nearest-neighbor keeps exact 24-bit RGB territory IDs without blending adjacent borders.
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    return { rgba: data, width, height };
  } finally {
    bitmap.close();
  }
}

async function encodeRgbaToUrl(width: number, height: number, rgba: Uint8ClampedArray): Promise<string | undefined> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return undefined;
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(rgba);
  ctx.putImageData(imageData, 0, 0);

  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.88));
    if (blob !== null) return URL.createObjectURL(blob);
  }
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

async function buildPreview(source: MapSource, net: PlayNet): Promise<MapPreviewResult> {
  if (net.mapPreviewData === undefined) {
    const counts = net.mapCounts !== undefined ? await net.mapCounts(source) : undefined;
    return { url: undefined, counts };
  }

  const data = await net.mapPreviewData(source);
  if (data === undefined) {
    const counts = net.mapCounts !== undefined ? await net.mapCounts(source) : undefined;
    return { url: undefined, counts };
  }

  const parsed = parseThumbnailMap(data.mapJson);
  if (parsed === undefined) return { url: undefined, counts: undefined };

  // Yield before coloring & rasterizing so large maps never stall input or scrolling.
  await yieldMain();
  const lookup = buildThumbnailColors(parsed);

  await yieldMain();
  const sampled = await decodeIdsToRgba(data.idsBlob);
  if (sampled === undefined) return { url: undefined, counts: parsed.counts };

  await yieldMain();
  const raster = rasterizeThumbnail(sampled.rgba, sampled.width, sampled.height, lookup);
  if (raster === undefined) return { url: undefined, counts: parsed.counts };

  const url = await encodeRgbaToUrl(raster.width, raster.height, raster.rgba);
  return { url, counts: parsed.counts };
}

function pumpQueue(): void {
  while (activeCount < MAX_CONCURRENCY && pending.length > 0) {
    const next = pending.shift()!;
    activeCount++;
    void buildPreview(next.source, next.net)
      .catch((): MapPreviewResult => ({ url: undefined, counts: undefined }))
      .then((result) => {
        activeCount--;
        next.resolve(result);
        pumpQueue();
      });
  }
}

/** A private map is cached by the match that plays it: two matches on one map may be bound to different versions of it. */
const cacheKey = (source: MapSource): string => ('matchId' in source ? `match:${source.matchId}` : `map:${source.mapId}`);

/**
 * Loads and caches the rendered preview + counts of the map at `source`.
 * When `priority` is true, queues ahead of background cards (used for the selected map).
 */
export function loadMapPreview(source: MapSource, net: PlayNet, priority = false): Promise<MapPreviewResult> {
  const key = cacheKey(source);
  const existing = cache.get(key);
  if (existing !== undefined) {
    if (priority) {
      const idx = pending.findIndex((item) => item.key === key);
      if (idx > 0) {
        const [item] = pending.splice(idx, 1);
        pending.unshift(item!);
      }
    }
    return existing;
  }

  const promise = new Promise<MapPreviewResult>((resolve) => {
    const entry: QueueEntry = { key, source, net, resolve };
    if (priority) pending.unshift(entry);
    else pending.push(entry);
    pumpQueue();
  });
  cache.set(key, promise);
  void promise.then((result) => {
    if (result.url === undefined && cache.get(key) === promise) cache.delete(key);
  });
  return promise;
}

const ownCache = new Map<string, Promise<MapPreviewResult>>();

/** Loads and caches the thumbnail of an owner's private map (`GET /account/maps/:id/files/...`). */
export function loadOwnMapPreview(mapId: string, version: number, net: PlayNet): Promise<MapPreviewResult> {
  const key = `own:${mapId}:${version}`;
  const existing = ownCache.get(key);
  if (existing !== undefined) return existing;
  const promise = (async (): Promise<MapPreviewResult> => {
    const data = await net.ownMapPreviewData(mapId);
    if (data === undefined) return { url: undefined, counts: undefined };
    const parsed = parseThumbnailMap(data.mapJson);
    if (parsed === undefined) return { url: undefined, counts: undefined };
    await yieldMain();
    const lookup = buildThumbnailColors(parsed);
    await yieldMain();
    const sampled = await decodeIdsToRgba(data.idsBlob);
    if (sampled === undefined) return { url: undefined, counts: parsed.counts };
    await yieldMain();
    const raster = rasterizeThumbnail(sampled.rgba, sampled.width, sampled.height, lookup);
    if (raster === undefined) return { url: undefined, counts: parsed.counts };
    const url = await encodeRgbaToUrl(raster.width, raster.height, raster.rgba);
    return { url, counts: parsed.counts };
  })().catch((): MapPreviewResult => ({ url: undefined, counts: undefined }));
  ownCache.set(key, promise);
  void promise.then((result) => {
    if (result.url === undefined && ownCache.get(key) === promise) ownCache.delete(key);
  });
  return promise;
}
