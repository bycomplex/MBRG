import { convertMap, parseCuration, rotateContextBytes, type Curation } from '@mbrg/build-map/importer';
import {
  libraryRegionRequest,
  libraryRequest,
  readLibraryCountry,
  regionLibraryMap,
  type LibraryMap,
} from '../../src/core/map-library';
import { contextBlob, readLibrary, regionWithParts } from './library-files';

export type Converted = {
  map: LibraryMap;
  outcome: Extract<ReturnType<typeof convertMap>, { ok: true }>;
};
const cache = new Map<string, Converted>();

export async function loadConverted(spec: string, withoutCrop = false): Promise<Converted> {
  const key = `${spec}:${withoutCrop ? 'full' : 'cropped'}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const [id, mode] = spec.split(':') as [string, 'countries' | 'provinces' | 'c'];
  let map: LibraryMap;
  let request: ReturnType<typeof libraryRegionRequest> | ReturnType<typeof libraryRequest>;
  if (mode === 'c') {
    const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
    if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
    map = parsed.value;
    request = libraryRequest(map, { name: id, grouping: 'zones', context: contextBlob() });
  } else {
    const parts = regionWithParts(id);
    map = regionLibraryMap(parts, id, mode);
    request = libraryRegionRequest(parts, id, { name: id, mode, context: contextBlob() });
  }
  const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
  if (!curation.ok) throw new Error(`${spec}: ${JSON.stringify(curation.errors)}`);
  let parsedCuration = curation.value as Curation;
  if (withoutCrop && parsedCuration.params.crop !== undefined) {
    const { crop: _crop, ...params } = parsedCuration.params;
    parsedCuration = { ...parsedCuration, params };
  }
  const rotated = rotateContextBytes(readLibrary('context.geojson'), request.contextRotation ?? 0);
  if (!rotated.ok) throw new Error(`${spec}: ${JSON.stringify(rotated.errors)}`);
  const outcome = convertMap({
    curation: parsedCuration,
    primary: { file: parsedCuration.primary, bytes: new TextEncoder().encode(await request.file.text()) },
    context: [{ file: 'context.geojson', bytes: rotated.value }],
  });
  if (!outcome.ok) throw new Error(`${spec}: conversion failed ${outcome.stage}`);
  const value = { map, outcome };
  cache.set(key, value);
  return value;
}
