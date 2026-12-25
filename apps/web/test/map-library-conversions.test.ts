import { describe, expect, it } from 'vitest';
import { runJob } from '../src/core/import-engine';
import {
  libraryRequest,
  readLibraryCountry,
  type LibraryMap,
} from '../src/core/map-library';
import { inventedMap } from '../src/core/invented-map';
import { contextBlob, readLibrary } from './helpers/library-files';
import { expectValidPackage } from './helpers/valid-package';

function validMap(): LibraryMap {
  const bytes = readLibrary('countries/ES.json');
  const parsed = readLibraryCountry(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

describe('spec 052 real conversions through runJob', () => {
  it(
    'converts Spain (zones and regions) and checks the package',
    async () => {
      const es = validMap();
      const zones = await expectValidPackage(libraryRequest(es, { name: 'España', grouping: 'zones', context: contextBlob() }));
      expect(zones.factions).toBe(52);
      expect(zones.land).toBe(52);
      expect(zones.territories).toBeGreaterThan(52);
      expect(zones.width).toBe(es.params.crop!.width);
      expect(zones.height).toBe(es.params.crop!.height);
      const regions = await expectValidPackage(libraryRequest(es, { name: 'España regiones', grouping: 'regions', context: contextBlob() }));
      expect(regions.factions).toBe(19);
      expect(regions.land).toBe(52);
      expect(regions.territories).toBeGreaterThan(52);
      expect(regions.width).toBe(es.params.crop!.width);
      expect(regions.height).toBe(es.params.crop!.height);
    },
    120_000,
  );

  it(
    'converts an island country with an inset (Indonesia) and checks the package',
    async () => {
      const id = readLibraryCountry(readLibrary('countries/ID.json'));
      if (!id.ok) throw new Error(id.error);
      const result = await expectValidPackage(libraryRequest(id.value, { name: 'Indonesia', grouping: 'zones', context: contextBlob() }));
      expect(result.factions).toBe(33);
      expect(result.land).toBe(33);
      expect(result.territories).toBeGreaterThan(33);
      expect(result.width).toBe(id.value.params.crop!.width);
      expect(result.height).toBe(id.value.params.crop!.height);
    },
    120_000,
  );

  it(
    'converts an invented map and checks the package',
    async () => {
      const invented = inventedMap(4821, 36);
      const result = await expectValidPackage(libraryRequest(invented, { name: 'Inventado 4821', grouping: 'zones' }));
      expect(result).toStrictEqual({ territories: 36, land: 36, factions: 36, width: 2048, height: 2048 });
    },
    120_000,
  );
});
