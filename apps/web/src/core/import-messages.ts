// Spec 052 FR-957, FR-961, FR-965: what the page and the import worker say to each other, and the browser's limits. Pure;
// the main thread imports only types of the importer, so none of it is in the first page load.
import type { CurationStageError, Extent, ImportError, ImportStage, SourceSummary, ViewerWarning } from '@mbrg/build-map/importer';
import type { MapSourceId } from '@mbrg/shared';
import type { FlagAtlasRequest, FlagAtlasResult } from './flag-atlas-layout';
import type { Lang } from './strings';

/** FR-965: the source caps, checked before the file is read (bytes) and while it is (features, positions). */
export const BROWSER_CAPS = { bytes: 40 * 1024 * 1024, features: 50_000, positions: 2_000_000 } as const;
/** FR-965: the largest image side a map may ask for. */
export const SIDE_MAX = 4096;

/** The stages of a job, in order. `reading` and `encoding` are the browser's; the rest are the importer's. */
export const JOB_STAGES = ['reading', 'sources', 'curation', 'projection', 'pixels', 'self-check', 'encoding'] as const;
export type JobStage = 'reading' | ImportStage | 'encoding';

/** What the page asks. `curation` is the text of a curation file; the worker never fetches anything. */
export type JobRequest =
  | { job: 'inspect'; file: Blob; name: string; lang?: Lang }
  | { job: 'prepare'; file: Blob; name: string; curation: string; context?: Blob; lang?: Lang }
  | { job: 'convert'; file: Blob; name: string; curation: string; context?: Blob; contextRotation?: number; source?: MapSourceId; lang?: Lang };

/** What the worker receives: an import job or the flag atlas packing job (spec 052 FR-978). A worker has its own module copy, so `lang` carries the UI language. */
export type WorkerRequest = JobRequest | (FlagAtlasRequest & { readonly lang?: Lang });

/** Why a job gave no result. */
export type JobFailure =
  | { ok: false; problem: 'file-too-large'; bytes: number; cap: number }
  | { ok: false; problem: 'image-not-supported' }
  | { ok: false; problem: 'side-too-large'; side: number; cap: number }
  | { ok: false; problem: 'import'; stage: ImportStage; errors: ImportError[] }
  | { ok: false; problem: 'worker-failed' }
  | { ok: false; problem: 'cancelled' }
  | { ok: false; problem: 'busy' };

/** The rings of one area as `lon, lat, lon, lat, ...` (simplified for drawing; outer rings and holes alike: fill even-odd). */
export type Rings = Float32Array[];

export interface PreparedTerritory {
  key: string;
  type: 'land' | 'sea';
  /** Absent when nothing names it yet. */
  name?: string;
  /** The keys of its units: a territory's faction is set on every one of them (`units.<key>.faction`). */
  units: string[];
  /** Land only, and absent while it has none. */
  faction?: string;
  rings: Rings;
}

/** FR-959: what the "prepare the map" step lists. `errors` is what still stops a conversion. */
export interface PreparedMap {
  territories: PreparedTerritory[];
  factions: { key: string; name: string; color?: string }[];
  /** The excluded, unselected and unowned land, drawn as background. */
  other: Rings;
  extent: Extent | null;
  /** Only when the request left zones out by name: the same list with their keys, which is what the curation needs. */
  exclude?: string[];
  errors: CurationStageError[];
}

/** FR-961: the finished package, before any upload. */
export interface ConvertedPackage {
  files: { 'map.json': Uint8Array; 'presentation.json': Uint8Array; 'ids.png': Uint8Array };
  width: number;
  height: number;
  territories: number;
  factions: number;
  /** FR-962: the viewer limits the package exceeds. */
  warnings: ViewerWarning[];
}

export type InspectResult = { ok: true; summary: SourceSummary } | JobFailure;
export type PrepareResult = { ok: true; prepared: PreparedMap } | JobFailure;
export type ConvertResult = { ok: true; package: ConvertedPackage } | JobFailure;

export interface JobResults {
  inspect: InspectResult;
  prepare: PrepareResult;
  convert: ConvertResult;
  'flag-atlas': FlagAtlasResult;
}

/** What the worker posts: any number of stages, then one result. */
export type JobMessage =
  | { type: 'stage'; stage: JobStage }
  | { type: 'done'; result: InspectResult | PrepareResult | ConvertResult | FlagAtlasResult };

const IMAGE_NAME = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|svg|heic|avif)$/i;

/** FR-957, FR-965: what is refused before a byte is read: an image (only GeoJSON vectors) or a file over the cap. */
export function refuseFile(file: { name: string; size: number; type?: string }): JobFailure | undefined {
  if (IMAGE_NAME.test(file.name) || (file.type ?? '').startsWith('image/')) return { ok: false, problem: 'image-not-supported' };
  if (file.size > BROWSER_CAPS.bytes) return { ok: false, problem: 'file-too-large', bytes: file.size, cap: BROWSER_CAPS.bytes };
  return undefined;
}

/** A renamed picture: the first bytes of a PNG, JPEG, GIF, WebP or TIFF file. */
export function looksLikeImage(bytes: Uint8Array): boolean {
  const starts = (...head: number[]): boolean => head.every((b, i) => bytes[i] === b);
  return (
    starts(0x89, 0x50, 0x4e, 0x47) ||
    starts(0xff, 0xd8, 0xff) ||
    starts(0x47, 0x49, 0x46, 0x38) ||
    starts(0x52, 0x49, 0x46, 0x46) ||
    starts(0x49, 0x49, 0x2a, 0x00) ||
    starts(0x4d, 0x4d, 0x00, 0x2a)
  );
}
