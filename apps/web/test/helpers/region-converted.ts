import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { convertMap, parseCuration, rotateContextBytes, type Curation } from '@mbrg/build-map/importer';
import {
  libraryRegionRequest,
  parseLibraryRegion,
  readLibraryRegion,
  regionLibraryMap,
  type LibraryMap,
  type LibraryRegion,
  type LibraryRegionMode,
} from '../../src/core/map-library';
import { contextBlob, readLibrary, regionWithParts } from './library-files';

const LIBRARY = new URL('../../public/library/', import.meta.url);
const MAIN_FIXTURE =
  process.env.MBRG_PIXELS_BEFORE === undefined
    ? new URL('../fixtures/library-main-regions.json.gz', import.meta.url)
    : new URL(`file:///${process.env.MBRG_PIXELS_BEFORE.replace(/\\/g, '/')}`);

let mainRaw: Record<string, unknown> | undefined;
function mainRegionsRaw(): Record<string, unknown> {
  if (mainRaw === undefined) {
    mainRaw = JSON.parse(gunzipSync(readFileSync(MAIN_FIXTURE)).toString('utf8')) as Record<string, unknown>;
  }
  return mainRaw;
}

function readRegionFrom(root: 'main' | 'current', id: string): LibraryRegion {
  if (root === 'main') {
    const parsed = parseLibraryRegion(mainRegionsRaw()[id]);
    if (!parsed.ok) throw new Error(`main ${id}: ${parsed.error}`);
    return parsed.value;
  }
  const parsed = readLibraryRegion(new Uint8Array(readFileSync(new URL(`regions/${id}.json`, LIBRARY))));
  if (!parsed.ok) throw new Error(`current ${id}: ${parsed.error}`);
  return parsed.value;
}

function regionsWithParts(root: 'main' | 'current', id: string): LibraryRegion[] {
  const target = readRegionFrom(root, id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map((p) => readRegionFrom(root, p))];
}

export interface ConvertedRegion {
  readonly outcome: Extract<ReturnType<typeof convertMap>, { ok: true }>;
  readonly map: LibraryMap;
  readonly mapSide: number;
  readonly cropX: number;
  readonly cropY: number;
}

const cache = new Map<string, Promise<ConvertedRegion>>();
export type { ConvertedRegion as RegionConverted };

/** One real library conversion per region, mode and root, shared between the tests of this file. */
export function convertRegion(
  root: 'main' | 'current',
  id: string,
  mode: LibraryRegionMode,
  options: { context?: boolean; withoutCrop?: boolean } = {},
): Promise<ConvertedRegion> {
  const withContext = options.context ?? true;
  const withoutCrop = options.withoutCrop ?? false;
  const key = `${root}:${id}:${mode}:${withContext ? 'context' : 'bare'}:${withoutCrop ? 'full' : 'crop'}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const pending = (async (): Promise<ConvertedRegion> => {
    const regions = regionsWithParts(root, id);
    const target = regions[0]!;
    const map = regionLibraryMap(regions, id, mode);
    const request = libraryRegionRequest(regions, id, {
      name: target.name,
      mode,
      ...(withContext ? { context: contextBlob() } : {}),
    });
    const parsed = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
    if (!parsed.ok) throw new Error(`${root} ${id}:${mode}: ${JSON.stringify(parsed.errors)}`);
    let curation = parsed.value as Curation;
    if (withoutCrop && curation.params.crop !== undefined) {
      const { crop: _crop, ...params } = curation.params;
      curation = { ...curation, params };
    }
    const source = new TextEncoder().encode(await request.file.text());
    const context: { file: string; bytes: Uint8Array }[] = [];
    if (withContext && request.context !== undefined) {
      const rotated = rotateContextBytes(new Uint8Array(readFileSync(new URL('context.geojson', LIBRARY))), request.contextRotation ?? 0);
      if (!rotated.ok) throw new Error(`${root} ${id}:${mode}: ${JSON.stringify(rotated.errors)}`);
      context.push({ file: 'context.geojson', bytes: rotated.value });
    }
    const outcome = convertMap({
      curation,
      primary: { file: curation.primary, bytes: source },
      context,
    });
    if (!outcome.ok) throw new Error(`${root} ${id}:${mode}: ${outcome.stage} ${JSON.stringify(outcome.errors).slice(0, 300)}`);
    const crop = curation.params.crop;
    return { outcome, map, mapSide: curation.params.side, cropX: crop?.x ?? 0, cropY: crop?.y ?? 0 };
  })();
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  return pending;
}
