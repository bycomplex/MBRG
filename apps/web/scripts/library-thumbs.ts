// Spec 052 map library: renders one PNG thumbnail per region (countries mode) from the real converted
// raster, using flat viewer-palette fills, dark country borders, dark sea and grey neighbours.
// Run: npx tsx apps/web/scripts/library-thumbs.ts [libraryDir] [id,id,...]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convertMap } from '../../../tools/build-map/src/importer/import';
import { parseCuration } from '../../../tools/build-map/src/importer/curation';
import { rotateContextBytes } from '../../../tools/build-map/src/importer/rotate-context';
import { encodePalettePng } from '../../../tools/build-map/src/io/palette-png';
import { renderRegionThumb } from '../../../tools/build-map/src/library/thumb';
import {
  libraryRegionRequest,
  parseLibraryIndex,
  parseLibraryRegion,
  type LibraryRegion,
} from '../src/core/map-library';

const libDir = process.argv[2] ?? 'apps/web/public/library';
const only = process.argv[3] === undefined ? undefined : new Set(process.argv[3].split(','));
const contextBytes = new Uint8Array(readFileSync(join(libDir, 'context.geojson')));
const indexRaw = JSON.parse(readFileSync(join(libDir, 'index.json'), 'utf8')) as unknown;
const index = parseLibraryIndex(indexRaw);
if (!index.ok) throw new Error(index.error);
const readRegion = (id: string): LibraryRegion => {
  const parsed = parseLibraryRegion(JSON.parse(readFileSync(join(libDir, 'regions', `${id}.json`), 'utf8')));
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  return parsed.value;
};

const outDir = join(libDir, 'thumbs');
const contextBlob = (): Blob => {
  const copy = new ArrayBuffer(contextBytes.length);
  new Uint8Array(copy).set(contextBytes);
  return new Blob([copy]);
};
if (only === undefined) {
  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

let count = 0;
let maxBytes = 0;
for (const entry of index.value.regions) {
  if (only !== undefined && !only.has(entry.id)) continue;
  const target = readRegion(entry.id);
  const regions = target.parts.length === 0 ? [target] : [target, ...target.parts.map(readRegion)];
  const request = libraryRegionRequest(regions, entry.id, { name: target.name, mode: 'countries', context: contextBlob() });
  const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
  if (!curation.ok) throw new Error(`${entry.id}: ${JSON.stringify(curation.errors)}`);
  const source = new TextEncoder().encode(await request.file.text());
  const context = request.context === undefined ? [] : [{ file: 'context.geojson', bytes: rotateContextBytes(contextBytes, request.contextRotation ?? 0) }];
  const outcome = convertMap({ curation: curation.value, primary: { file: curation.value.primary, bytes: source }, context });
  if (!outcome.ok) throw new Error(`${entry.id}: conversion failed ${outcome.stage} ${JSON.stringify(outcome.errors).slice(0, 300)}`);
  if (outcome.details.bridges.length > 0) throw new Error(`${entry.id}: ${outcome.details.bridges.length} bridges`);
  const thumb = renderRegionThumb({
    width: outcome.width,
    pixels: outcome.pixels,
    territories: outcome.map.territories,
    factions: outcome.presentation.factions,
  });
  const bytes = encodePalettePng(thumb.width, thumb.height, thumb.indices, thumb.palette);
  writeFileSync(join(outDir, `${entry.id}-countries.png`), bytes);
  count++;
  maxBytes = Math.max(maxBytes, bytes.length);
  console.log(`${entry.id}-countries.png ${bytes.length} B colours=${thumb.distinctColors} land=${(thumb.landShare * 100).toFixed(1)}% sourceLand=${(thumb.sourceLandShare * 100).toFixed(1)}%`);
}
console.log(`thumbs: ${count} PNGs, max ${maxBytes} bytes`);
