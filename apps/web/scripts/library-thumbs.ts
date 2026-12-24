// Spec 052 map library: renders one PNG thumbnail per region (countries mode) from the real converted
// raster, using flat viewer-palette fills, dark country borders, dark sea and grey neighbours.
// Run: npx tsx apps/web/scripts/library-thumbs.ts [libraryDir] [id,id,...]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodePalettePng, encodeRgbPng } from '../../../tools/build-map/src/io/palette-png';
import { renderRegionThumb } from '../../../tools/build-map/src/library/thumb';
import {
  parseLibraryIndex,
  parseLibraryRegion,
  type LibraryRegion,
} from '../src/core/map-library';
import { regionThumbnailOutcome } from './library-thumb-raster';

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
  const modes: ('countries' | 'provinces')[] = entry.modes.provinces === undefined ? ['countries'] : ['countries', 'provinces'];
  for (const mode of modes) {
    const outcome = regionThumbnailOutcome(regions, entry.id, target.name, contextBytes, mode);
    const thumb = renderRegionThumb({
      width: outcome.width,
      pixels: outcome.pixels,
      territories: outcome.map.territories,
      factions: outcome.presentation.factions,
    });
    const bytes = thumb.palette.length <= 256 ? encodePalettePng(thumb.width, thumb.height, thumb.indices, thumb.palette) : encodeRgbPng(thumb.width, thumb.height, thumb.rgb);
    writeFileSync(join(outDir, `${entry.id}-${mode}.png`), bytes);
    count++;
    maxBytes = Math.max(maxBytes, bytes.length);
    console.log(`${entry.id}-${mode}.png ${bytes.length} B colours=${thumb.distinctColors} land=${(thumb.landShare * 100).toFixed(1)}% sourceLand=${(thumb.sourceLandShare * 100).toFixed(1)}%`);
  }
}
console.log(`thumbs: ${count} PNGs, max ${maxBytes} bytes`);
