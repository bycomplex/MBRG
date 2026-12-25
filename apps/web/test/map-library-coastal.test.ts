import { describe, expect, it } from 'vitest';
import { libraryRequest, readLibraryCountry } from '../src/core/map-library';
import { contextBlob, readLibrary } from './helpers/library-files';
import { expectValidPackage } from './helpers/valid-package';

describe('spec 052 real conversions of coastal countries', () => {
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
});
