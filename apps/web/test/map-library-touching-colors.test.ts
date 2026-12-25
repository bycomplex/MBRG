import { describe, expect, it } from 'vitest';
import { convertMap, parseCuration } from '@mbrg/build-map/importer';
import { convertedTouching, okLabDistance, touchingAdjacency, type ColorFaction } from '../../../tools/build-map/src/library/colors';
import {
  libraryRequest,
  readLibraryCountry,
} from '../src/core/map-library';
import { contextBlob, readLibrary, rotateContext } from './helpers/library-files';

describe('spec 052 stored colours of touching factions', () => {
  it(
    'keeps touching factions clearly different in stored colours across several countries',
    async () => {
      for (const id of ['ES', 'PT', 'FR', 'DE', 'US']) {
        const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
        if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
        const map = parsed.value;
        const request = libraryRequest(map, { name: id, grouping: 'zones', context: contextBlob() });
        const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
        if (!curation.ok) throw new Error(`${id}: ${JSON.stringify(curation.errors)}`);
        const source = new TextEncoder().encode(await request.file.text());
        const outcome = convertMap({
          curation: curation.value,
          primary: { file: curation.value.primary, bytes: source },
          context: [{ file: 'context.geojson', bytes: rotateContext(readLibrary('context.geojson'), request.contextRotation ?? 0) }],
        });
        if (!outcome.ok) throw new Error(`${id}: conversion failed ${outcome.stage}`);
        const excluded = new Set(map.exclude);
        const playable = map.zones.filter((z) => !excluded.has(z.key));
        expect(playable.every((z) => typeof z.color === 'string'), `${id} stored colours`).toBe(true);
        expect(new Set(playable.map((z) => z.color)).size, `${id} unique colours`).toBe(playable.length);
        const factions: ColorFaction[] = playable.map((z) => ({
          key: z.key,
          polygons: z.polygons.map((p) => ({ outer: p.outer })),
        }));
        const adjacency = touchingAdjacency(factions, convertedTouching(outcome));
        let min = Infinity;
        for (let i = 0; i < factions.length; i++) {
          for (const j of adjacency[i]!) {
            if (j > i) min = Math.min(min, okLabDistance(playable[i]!.color!, playable[j]!.color!));
          }
        }
        expect(min, `${id} minimum OKLab distance between touching factions`).toBeGreaterThanOrEqual(0.11);
      }
    },
    240_000,
  );
});
