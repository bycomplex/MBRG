import { describe, expect, it } from 'vitest';
import { convertMap, parseCuration } from '@mbrg/build-map/importer';
import { libraryRequest, readLibraryCountry } from '../src/core/map-library';
import { contextBlob, readLibrary, rotateContext } from './helpers/library-files';

describe('spec 052 real conversions with and without grey context', () => {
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
});
