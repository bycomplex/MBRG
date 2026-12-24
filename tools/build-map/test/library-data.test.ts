import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCountry, LIBRARY_DEFAULTS } from '../src/library/country';
import { buildLibraryContext, readContextPolygons } from '../src/library/context';
import { appendHoleFills, extractHoleFills } from '../src/library/fills';
import { applyZoneOverrides, extractZones } from '../src/library/zones';

const LIBRARY = new URL('../../../apps/web/public/library/', import.meta.url);
const DATA = new URL('../data/library/', import.meta.url);
const WORLD = new URL('../data/world-countries/natural-earth/', import.meta.url);

function expectedParamKeys(params: Record<string, unknown>): string[] {
  const keys = Object.keys(LIBRARY_DEFAULTS);
  if (Object.hasOwn(params, 'enclosedReach')) keys.push('enclosedReach');
  if (Object.hasOwn(params, 'crop')) keys.push('crop');
  return keys;
}

describe('spec 052 library data comes from the committed generator', () => {
  it('stores every params object in the order and with the fields the generator produces, with crop last', () => {
    const checked: string[] = [];
    const countryDir = new URL('countries/', LIBRARY);
    for (const name of readdirSync(countryDir).filter((entry) => entry.endsWith('.json')).sort()) {
      const raw = JSON.parse(readFileSync(new URL(name, countryDir), 'utf8')) as { params: Record<string, unknown> };
      expect(Object.keys(raw.params), `countries/${name} params order`).toStrictEqual(expectedParamKeys(raw.params));
      if (Object.hasOwn(raw.params, 'crop')) {
        expect(Object.keys(raw.params.crop as Record<string, unknown>), `countries/${name} crop keys`).toStrictEqual([
          'x',
          'y',
          'width',
          'height',
        ]);
      }
      checked.push(`countries/${name}`);
    }
    const regionDir = new URL('regions/', LIBRARY);
    for (const name of readdirSync(regionDir).filter((entry) => entry.endsWith('.json')).sort()) {
      const raw = JSON.parse(readFileSync(new URL(name, regionDir), 'utf8')) as {
        modes: Record<string, { params: Record<string, unknown> }>;
      };
      for (const [mode, value] of Object.entries(raw.modes)) {
        expect(Object.keys(value.params), `regions/${name} ${mode} params order`).toStrictEqual(expectedParamKeys(value.params));
        if (Object.hasOwn(value.params, 'crop')) {
          expect(Object.keys(value.params.crop as Record<string, unknown>), `regions/${name} ${mode} crop keys`).toStrictEqual([
            'x',
            'y',
            'width',
            'height',
          ]);
        }
        checked.push(`regions/${name}:${mode}`);
      }
    }
    expect(checked.length).toBeGreaterThanOrEqual(245);
  });

  it('stores one minimum piece size for every map and excludes no zone', () => {
    const countryDir = new URL('countries/', LIBRARY);
    for (const name of readdirSync(countryDir).filter((entry) => entry.endsWith('.json'))) {
      const raw = JSON.parse(readFileSync(new URL(name, countryDir), 'utf8')) as { params: { minPieceSize: number }; exclude: string[] };
      expect(raw.params.minPieceSize, `countries/${name}`).toBe(40);
      expect(raw.exclude, `countries/${name}`).toStrictEqual([]);
    }
    const regionDir = new URL('regions/', LIBRARY);
    for (const name of readdirSync(regionDir).filter((entry) => entry.endsWith('.json'))) {
      const raw = JSON.parse(readFileSync(new URL(name, regionDir), 'utf8')) as { modes: Record<string, { params: { minPieceSize: number }; exclude: string[] }> };
      for (const [mode, plan] of Object.entries(raw.modes)) {
        expect(plan.params.minPieceSize, `regions/${name}:${mode}`).toBe(40);
        expect(plan.exclude, `regions/${name}:${mode}`).toStrictEqual([]);
      }
    }
  });

  const source = process.env.MBRG_LIBRARY_SOURCE;
  it.skipIf(source === undefined || !existsSync(source))(
    'rebuilds a small country byte-identically from the Natural Earth source (set MBRG_LIBRARY_SOURCE to enable)',
    () => {
      const sourcePath = source!;
      const sourceJson = JSON.parse(readFileSync(sourcePath, 'utf8')) as unknown;
      const groups = JSON.parse(readFileSync(new URL('region-groups.json', DATA), 'utf8')) as {
        zoneOverrides?: Record<string, { zones: string[]; adm0: string; note?: string }>;
      };
      const names = JSON.parse(readFileSync(new URL('countries.json', DATA), 'utf8')) as Record<string, string>;
      const regions = JSON.parse(readFileSync(new URL('regions.json', DATA), 'utf8')) as Record<string, Record<string, string>>;
      const provinces = JSON.parse(readFileSync(new URL('provinces.json', WORLD), 'utf8')) as unknown;
      const other = JSON.parse(readFileSync(new URL('other-land.json', WORLD), 'utf8')) as unknown;
      const zonesByIso = extractZones(sourceJson, 4);
      appendHoleFills(zonesByIso, extractHoleFills(sourceJson));
      applyZoneOverrides(zonesByIso, groups.zoneOverrides);
      const built = buildLibraryContext(provinces, other);
      const context = { bytes: built.bytes, polygons: readContextPolygons(built.bytes) };
      for (const id of ['CY', 'MT']) {
        const zones = zonesByIso.get(id);
        expect(zones, `${id} source zones`).toBeDefined();
        const outcome = buildCountry({ id, name: names[id] ?? id, zones: zones! }, { regions: regions[id] ?? {}, context });
        expect(outcome.ok, `${id} rebuild`).toBe(true);
        if (!outcome.ok) continue;
        const saved = new Uint8Array(readFileSync(new URL(`countries/${id}.json`, LIBRARY)));
        expect(Buffer.from(outcome.bytes).equals(Buffer.from(saved)), `${id} rebuild matches saved bytes`).toBe(true);
      }
    },
    120_000,
  );
});
