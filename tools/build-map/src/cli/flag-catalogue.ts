// Writes the generated files of the built-in flag catalogues (see `catalogue/generate.ts`). Run from anywhere:
//   npm run flag-catalogue -w @mbrg/build-map
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATALOGUE_FOLDERS,
  CREDITS_PATH,
  DATA_PATH,
  DIGESTS_PATH,
  REGIONS_COUNTRIES_PATH,
  REGIONS_DATA_PATH,
  REGIONS_FOLDER,
  generateFlagCatalogue,
  generateRegionalFlagCatalogue,
  withRegionalDigests,
} from '../catalogue/generate';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const data = join(root, 'tools', 'build-map', 'data');

const legacy = generateFlagCatalogue(
  CATALOGUE_FOLDERS.map(({ folder, group }) => ({
    group,
    manifest: readFileSync(join(data, folder, 'manifest.json'), 'utf8'),
    png: (file: string) => new Uint8Array(readFileSync(join(data, folder, file))),
  })),
);
const regions = generateRegionalFlagCatalogue({
  manifest: readFileSync(join(data, REGIONS_FOLDER, 'manifest.json'), 'utf8'),
  png: (file: string) => new Uint8Array(readFileSync(join(data, REGIONS_FOLDER, file))),
});
writeFileSync(join(root, DIGESTS_PATH), withRegionalDigests(legacy.digests, regions));
writeFileSync(join(root, DATA_PATH), legacy.data);
writeFileSync(join(root, REGIONS_DATA_PATH), regions.data);
writeFileSync(join(root, REGIONS_COUNTRIES_PATH), regions.countriesData);
writeFileSync(join(root, CREDITS_PATH), regions.credits);
console.log(`written ${DIGESTS_PATH}, ${DATA_PATH}, ${REGIONS_DATA_PATH}, ${REGIONS_COUNTRIES_PATH} and ${CREDITS_PATH}`);
