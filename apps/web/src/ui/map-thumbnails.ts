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
  readonly mapId: string;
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

async function buildPreview(mapId: string, net: PlayNet): Promise<MapPreviewResult> {
  if (net.mapPreviewData === undefined) {
    const counts = net.mapCounts !== undefined ? await net.mapCounts(mapId) : undefined;
    return { url: undefined, counts };
  }

  const data = await net.mapPreviewData(mapId);
  if (data === undefined) {
    const counts = net.mapCounts !== undefined ? await net.mapCounts(mapId) : undefined;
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
    void buildPreview(next.mapId, next.net)
      .catch((): MapPreviewResult => ({ url: undefined, counts: undefined }))
      .then((result) => {
        activeCount--;
        next.resolve(result);
        pumpQueue();
      });
  }
}

/**
 * Loads and caches the rendered preview + counts for `mapId`.
 * When `priority` is true, queues ahead of background cards (used for the selected map).
 */
export function loadMapPreview(mapId: string, net: PlayNet, priority = false): Promise<MapPreviewResult> {
  const existing = cache.get(mapId);
  if (existing !== undefined) {
    if (priority) {
      const idx = pending.findIndex((item) => item.mapId === mapId);
      if (idx > 0) {
        const [item] = pending.splice(idx, 1);
        pending.unshift(item!);
      }
    }
    return existing;
  }

  const promise = new Promise<MapPreviewResult>((resolve) => {
    const entry: QueueEntry = { mapId, net, resolve };
    if (priority) pending.unshift(entry);
    else pending.push(entry);
    pumpQueue();
  });
  cache.set(mapId, promise);
  return promise;
}
