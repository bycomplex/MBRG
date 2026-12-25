import { describe, expect, it } from 'vitest';
import { checkPackage } from '@mbrg/shared';
import { convertMap, parseCuration } from '@mbrg/build-map/importer';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import {
  libraryRequest,
  readLibraryCountry,
  type LibraryMap,
} from '../src/core/map-library';
import { inventedMap } from '../src/core/invented-map';
import { parsePackage } from '../src/core/package';
import { inflateStream } from '../src/ui/load';
import { contextBlob, readLibrary, rotateContext } from './helpers/library-files';

async function convertToPackage(request: Extract<JobRequest, { job: 'convert' }>): Promise<Extract<JobResults['convert'], { ok: true }>> {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined) throw new Error('the convert job produced no result');
  if (!done.ok) throw new Error(`convert failed: ${JSON.stringify(done)}`);
  return done;
}

async function expectValidPackage(request: Extract<JobRequest, { job: 'convert' }>): Promise<{ territories: number; land: number; factions: number; width: number; height: number }> {
  const result = await convertToPackage(request);
  const files = result.package.files;
  const decoded = await parsePackage(
    {
      map: new TextDecoder().decode(files['map.json']),
      presentation: new TextDecoder().decode(files['presentation.json']),
      image: files['ids.png'],
    },
    inflateStream,
  );
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) throw new Error(JSON.stringify(decoded));
  const errors = checkPackage(decoded.value.map, decoded.value.presentation, decoded.value.width, decoded.value.height, decoded.value.values);
  expect(errors).toStrictEqual([]);
  const map = JSON.parse(new TextDecoder().decode(files['map.json'])) as { territories: { owner?: number }[] };
  const land = map.territories.filter((t) => t.owner !== undefined).length;
  return {
    territories: result.package.territories,
    land,
    factions: result.package.factions,
    width: result.package.width,
    height: result.package.height,
  };
}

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
    'gives coastal single-country maps sea, grey context, scaled insets and rotation-safe neighbours; AZ and MW fall back',
    async () => {
      for (const id of ['ES', 'US', 'AR', 'ID', 'FR']) {
        const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
        expect(parsed.ok, id).toBe(true);
        if (!parsed.ok) continue;
        const map = parsed.value;
        expect(map.seas?.length ?? 0, `${id} seas`).toBeGreaterThan(0);
        expect(map.params.tiling, `${id} tiling`).not.toBe(false);
        expect(map.params.enclosedReach, `${id} enclosed reach`).toBe(1);
        const playable = map.zones.filter((zone) => !map.exclude.includes(zone.key));
        const request = libraryRequest(map, { name: id, grouping: 'zones', context: contextBlob() });
        expect(request.context, `${id} context blob`).toBeDefined();
        if (map.rotation !== undefined) expect(request.contextRotation, `${id} rotation`).toBe(map.rotation);
        const result = await expectValidPackage(request);
        expect(result.factions, id).toBe(playable.length);
        expect(result.land, id).toBe(playable.length);
        expect(result.territories, id).toBeGreaterThan(playable.length);
        expect(result.width, id).toBe(map.params.crop!.width);
        expect(result.height, id).toBe(map.params.crop!.height);
      }
      const us = readLibraryCountry(readLibrary('countries/US.json'));
      if (!us.ok) throw new Error(us.error);
      expect(us.value.rotation).toBeDefined();
      expect(us.value.insets.length).toBeGreaterThan(0);
      const es = readLibraryCountry(readLibrary('countries/ES.json'));
      if (!es.ok) throw new Error(es.error);
      expect(es.value.insets.some((inset) => inset.scale !== undefined && inset.scale < 1)).toBe(true);
      // Unsafe sea candidates (they needed bridge lines) keep their old land-only map and are reported by the CLI.
      for (const id of ['AZ', 'MW']) {
        const fallback = readLibraryCountry(readLibrary(`countries/${id}.json`));
        expect(fallback.ok, id).toBe(true);
        if (!fallback.ok) continue;
        expect(fallback.value.seas, `${id} fallback seas`).toBeUndefined();
        expect(fallback.value.params.tiling, `${id} fallback tiling`).toBe(false);
      }
    },
    180_000,
  );

  it(
    'draws no grey context land inside inset rectangles (single countries, with rotation)',
    async () => {
      for (const id of ['ES', 'FR', 'US']) {
        const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
        if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
        const map = parsed.value;
        expect(map.insets.length, `${id} insets`).toBeGreaterThan(0);
        const convert = async (withContext: boolean) => {
          const request = libraryRequest(map, { name: id, grouping: 'zones', ...(withContext ? { context: contextBlob() } : {}) });
          const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
          if (!curation.ok) throw new Error(`${id}: ${JSON.stringify(curation.errors)}`);
          const source = new TextEncoder().encode(await request.file.text());
          const outcome = convertMap({
            curation: curation.value,
            primary: { file: curation.value.primary, bytes: source },
            context:
              withContext && request.context !== undefined
                ? [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }]
                : [],
          });
          if (!outcome.ok) throw new Error(`${id}: conversion failed ${outcome.stage}`);
          return outcome;
        };
        const withContext = await convert(true);
        const withoutContext = await convert(false);
        expect(withContext.details.views.insets).toHaveLength(map.insets.length);
        let differences = 0;
        let contextPixels = 0;
        const crop = map.params.crop ?? { x: 0, y: 0, width: withContext.width, height: withContext.height };
        const inInset = new Uint8Array(withContext.pixels.length);
        for (const inset of withContext.details.views.insets) {
          const { x, y, w, h } = inset.rect;
          for (let row = 0; row < h; row++) {
            const cy = y + row - crop.y;
            if (cy < 0 || cy >= withContext.height) continue;
            for (let col = 0; col < w; col++) {
              const cx = x + col - crop.x;
              if (cx < 0 || cx >= withContext.width) continue;
              const i = cy * withContext.width + cx;
              inInset[i] = 1;
              if ((withContext.pixels[i] === 0) !== (withoutContext.pixels[i] === 0)) differences++;
            }
          }
        }
        for (let i = 0; i < withContext.pixels.length; i++) {
          if (inInset[i] === 0 && withContext.pixels[i] === 0 && withoutContext.pixels[i] !== 0) contextPixels++;
        }
        expect(differences, `${id} context drawn inside an inset`).toBe(0);
        expect(contextPixels, `${id} grey context outside insets`).toBeGreaterThan(100);
      }
    },
    240_000,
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
