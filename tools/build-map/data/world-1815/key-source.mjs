// Derives `source/world_1815.keyed.geojson` from the pinned upstream `world_1815.geojson`: each feature gets a stable
// `fid` property ("f000", "f001", ... in file order) that the curation uses as the unit key (`columns.key`).
// usage: node key-source.mjs <world_1815.geojson> <world_1815.keyed.geojson>
import { readFileSync, writeFileSync } from 'node:fs';

const [from, to] = process.argv.slice(2);
if (from === undefined || to === undefined) throw new Error('usage: node key-source.mjs <in.geojson> <out.geojson>');
const geo = JSON.parse(readFileSync(from, 'utf8'));
geo.features.forEach((feature, i) => {
  feature.properties = { fid: 'f' + String(i).padStart(3, '0'), ...feature.properties };
});
writeFileSync(to, JSON.stringify(geo));
