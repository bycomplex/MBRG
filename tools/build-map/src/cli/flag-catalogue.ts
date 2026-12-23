// Writes the two generated files of the built-in flag catalogues (see `catalogue/generate.ts`). Run from anywhere:
//   npm run flag-catalogue -w @mbrg/build-map
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE_FOLDERS, DATA_PATH, DIGESTS_PATH, generateFlagCatalogue } from '../catalogue/generate';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const data = join(root, 'tools', 'build-map', 'data');

const out = generateFlagCatalogue(
  CATALOGUE_FOLDERS.map(({ folder, group }) => ({
    group,
    manifest: readFileSync(join(data, folder, 'manifest.json'), 'utf8'),
    png: (file: string) => new Uint8Array(readFileSync(join(data, folder, file))),
  })),
);
writeFileSync(join(root, DIGESTS_PATH), out.digests);
writeFileSync(join(root, DATA_PATH), out.data);
console.log(`written ${DIGESTS_PATH} and ${DATA_PATH}`);
