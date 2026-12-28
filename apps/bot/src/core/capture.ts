// What a map image is (spec 038 FR-717 to FR-724, NFR-191). Pure: the address of the capture page, the size of each image kind and the
// bounded cache. Nothing here names a member, a server of Discord or a community key: a capture is told apart by (match, round, kind,
// language) only.
import type { Lang } from './language';

/** The round image zoomed on the annexation, the whole map, or the finished match (FR-716). */
export type CaptureFrame = 'round' | 'full' | 'final';

export interface CaptureJob {
  readonly matchId: string;
  readonly mapId: string;
  readonly round: number;
  readonly frame: CaptureFrame;
  /** The language of the server the image is for: each server gets its own image. */
  readonly lang: Lang;
}

/** FR-723: the round image is 1600 x 900; the full map is capped at 4096 px on its longer side; a file must stay under 10 MB. */
export const ROUND_SIZE = Object.freeze({ width: 1600, height: 900 });
export const FULL_LONGER_SIDE = 4096;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** FR-724, FR-725, FR-718: cache entries, idle time before the browser closes, time allowed to one capture. */
export const CACHE_ENTRIES = 32;
export const IDLE_MS = 10_000;
export const CAPTURE_TIMEOUT_MS = 20_000;
/** Spec 041 FR-754: the most a round announcement waits for its image, counted from the receipt of the event. */
export const IMAGE_WAIT_MS = 6_000;

/** Why a capture request gave no image (spec 045 FR-791). */
export type Missed = 'timeout' | 'failed' | 'refused' | 'oversize' | 'closed';

/** Why a round announcement ends without its image: the capture's reason, or Discord's refusal of the post or of the late edit. */
export type ImageMissReason = Missed | 'post-refused' | 'edit-failed';

/** The log lines of a round image (spec 045 FR-791, NFR-221): a round, the public map id, a closed reason and the time since the event. */
export const imageLateLine = (round: number, mapId: string, ms: number): string => `image-late round=${round} map=${mapId} ms=${ms}`;
export const imageMissingLine = (round: number, mapId: string, reason: ImageMissReason, ms: number): string => `image-missing round=${round} map=${mapId} reason=${reason} ms=${ms}`;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The pixel size of a capture: the round and final images are fixed; the full map keeps the map's aspect with its longer side at most 4096 (never enlarged). */
export function captureSize(frame: CaptureFrame, map: Size | undefined): Size | undefined {
  if (frame === 'round' || frame === 'final') return ROUND_SIZE;
  if (map === undefined || !(map.width > 0) || !(map.height > 0)) return undefined;
  const longer = Math.max(map.width, map.height);
  const k = Math.min(1, FULL_LONGER_SIDE / longer);
  return { width: Math.max(1, Math.round(map.width * k)), height: Math.max(1, Math.round(map.height * k)) };
}

/** The same size at half (FR-723: the one retry of an image that is over 10 MB). */
export const halfSize = (size: Size): Size => ({ width: Math.max(1, Math.floor(size.width / 2)), height: Math.max(1, Math.floor(size.height / 2)) });

/**
 * The address the capturing browser opens (FR-713): the viewer's own address with the capture parameters and the server language,
 * and nothing else, so no member, server or key can be in it (NFR-191). None when the viewer address is not an address.
 */
export function captureUrl(viewer: string, job: Pick<CaptureJob, 'matchId' | 'round' | 'frame' | 'lang'>): string | undefined {
  try {
    const url = new URL(viewer);
    url.search = '';
    url.hash = '';
    url.searchParams.set('capture', '1');
    url.searchParams.set('match', job.matchId);
    url.searchParams.set('round', String(job.round));
    url.searchParams.set('frame', job.frame);
    url.searchParams.set('lang', job.lang);
    return url.toString();
  } catch {
    return undefined;
  }
}

/** The pixel size of a PNG file from its header, or none when it is not one. */
export function pngSize(bytes: Uint8Array): Size | undefined {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** The key of a capture in the cache (FR-724): match, round, kind and language, nothing about who asked (NFR-191). */
export const cacheKey = (job: Pick<CaptureJob, 'matchId' | 'round' | 'frame' | 'lang'>): string => `${job.matchId}:${job.round}:${job.frame}:${job.lang}`;

/** A cache of at most `max` entries; reading or writing an entry makes it the most recent, and the least recent is dropped first (FR-724). */
export interface Lru<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  readonly size: number;
}

export function createLru<V>(max: number): Lru<V> {
  const entries = new Map<string, V>();
  return {
    get(key) {
      const value = entries.get(key);
      if (value === undefined) return undefined;
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > max) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
    },
    get size() {
      return entries.size;
    },
  };
}
