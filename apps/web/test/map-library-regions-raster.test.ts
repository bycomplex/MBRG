import { describe, expect, it } from 'vitest';
import { convertMap, parseCuration } from '@mbrg/build-map/importer';
import { rasterize } from '../../../tools/build-map/src/core/rasterize';
import { polygonsOf } from '../../../tools/build-map/src/importer/pixels';
import {
  libraryRegionRequest,
  regionLibraryMap,
} from '../src/core/map-library';
import { contextBlob, readLibrary, readRegion, regionWithParts, rotateContext } from './helpers/library-files';

describe('spec 052 map library regions: context and countries on the raster', () => {
  it(
    'has no grey holes inside selected countries in provinces mode (Slovenia, North Macedonia, Latvia, UK, South Korea, Malta)',
    async () => {
      const cache = new Map<string, { map: ReturnType<typeof regionLibraryMap>; outcome: Extract<ReturnType<typeof convertMap>, { ok: true }> }>();
      const convert = async (regionId: string) => {
        const cached = cache.get(regionId);
        if (cached !== undefined) return cached;
        const regions = regionWithParts(regionId);
        const target = readRegion(regionId);
        const request = libraryRegionRequest(regions, regionId, { name: target.name, mode: 'provinces', context: contextBlob() });
        const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
        if (!curation.ok) throw new Error(`${regionId}: ${JSON.stringify(curation.errors)}`);
        const source = new TextEncoder().encode(await request.file.text());
        const outcome = convertMap({
          curation: curation.value,
          primary: { file: curation.value.primary, bytes: source },
          context: [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }],
        });
        if (!outcome.ok) throw new Error(`${regionId}: conversion failed ${outcome.stage}`);
        const value = { map: regionLibraryMap(regions, regionId, 'provinces'), outcome };
        cache.set(regionId, value);
        return value;
      };
      const cases: [string, string][] = [
        ['europe-south', 'SI'],
        ['europe-south', 'MK'],
        ['europe-north', 'LV'],
        ['europe-north', 'GB'],
        ['asia-east', 'KR'],
        ['europe-south', 'MT'],
      ];
      for (const [regionId, iso] of cases) {
        const { map, outcome } = await convert(regionId);
        const excluded = new Set(map.exclude);
        const zones = map.zones.filter((z) => z.key.startsWith(`${iso}:`) && !excluded.has(z.key));
        expect(zones.length, `${regionId}:${iso} playable zones`).toBeGreaterThan(0);
        const polygons = zones.flatMap((z) =>
          z.polygons.map((p) => ({ outer: { coords: p.outer }, holes: p.holes.map((h) => ({ coords: h })) })),
        );
        const view = outcome.details.views.main;
        const side = map.params.side;
        const crop = map.params.crop ?? { x: 0, y: 0, width: side, height: side };
        const raster = rasterize(side, [{ value: 1, polygons: polygons.flatMap((p) => polygonsOf(view, [p])) }]);
        const zeros: number[] = [];
        for (let cy = 0; cy < outcome.height; cy++) {
          for (let cx = 0; cx < outcome.width; cx++) {
            const full = (cy + crop.y) * side + cx + crop.x;
            const cropped = cy * outcome.width + cx;
            if (raster[full] === 1 && outcome.pixels[cropped] === 0) zeros.push(cropped);
          }
        }
        // Missing provinces would leave territory-sized grey areas; only tiny lake/shore pixels may stay other land.
        expect(zeros.length, `${regionId}:${iso} grey pixels inside country`).toBeLessThanOrEqual(10);
        const pending = new Set(zeros);
        let largest = 0;
        while (pending.size > 0) {
          const start = pending.values().next().value as number;
          pending.delete(start);
          const queue = [start];
          let size = 0;
          while (queue.length > 0) {
            const p = queue.pop()!;
            size++;
            const x = p % outcome.width;
            const y = (p - x) / outcome.width;
            for (const q of [
              x > 0 ? p - 1 : -1,
              x + 1 < outcome.width ? p + 1 : -1,
              y > 0 ? p - outcome.width : -1,
              y + 1 < outcome.height ? p + outcome.width : -1,
            ]) {
              if (q >= 0 && pending.has(q)) {
                pending.delete(q);
                queue.push(q);
              }
            }
          }
          if (size > largest) largest = size;
        }
        expect(largest, `${regionId}:${iso} largest grey component inside country`).toBeLessThanOrEqual(4);
      }
    },
    240_000,
  );

  it(
    'draws no grey context land inside region inset rectangles',
    async () => {
      const cases: [string, 'countries' | 'provinces'][] = [
        ['africa', 'countries'],
        ['europe-south', 'provinces'],
      ];
      for (const [id, mode] of cases) {
        const regions = regionWithParts(id);
        const target = readRegion(id);
        const convert = async (withContext: boolean) => {
          const request = libraryRegionRequest(regions, id, { name: target.name, mode, ...(withContext ? { context: contextBlob() } : {}) });
          const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
          if (!curation.ok) throw new Error(`${id}-${mode}: ${JSON.stringify(curation.errors)}`);
          const source = new TextEncoder().encode(await request.file.text());
          const outcome = convertMap({
            curation: curation.value,
            primary: { file: curation.value.primary, bytes: source },
            context:
              withContext && request.context !== undefined
                ? [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }]
                : [],
          });
          if (!outcome.ok) throw new Error(`${id}-${mode}: conversion failed ${outcome.stage}`);
          return outcome;
        };
        const withContext = await convert(true);
        const withoutContext = await convert(false);
        expect(withContext.details.views.insets.length, `${id}-${mode} insets`).toBe(target.modes[mode]!.insets.length);
        let differences = 0;
        const params = target.modes[mode]!.params;
        const crop = params.crop ?? { x: 0, y: 0, width: withContext.width, height: withContext.height };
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
        let contextPixels = 0;
        for (let i = 0; i < withContext.pixels.length; i++) {
          if (inInset[i] === 0 && withContext.pixels[i] === 0 && withoutContext.pixels[i] !== 0) contextPixels++;
        }
        expect(differences, `${id}-${mode} context inside an inset`).toBe(0);
        expect(contextPixels, `${id}-${mode} grey context outside insets`).toBeGreaterThan(100);
      }
    },
    240_000,
  );
});
