import { describe, expect, it } from 'vitest';
import { convertMap, parseCuration } from '@mbrg/build-map/importer';
import { libraryRequest, readLibraryCountry, readLibraryIndex } from '../src/core/map-library';
import { CONTINENTS, blobOf, contextBytes, readLibrary, readRegionIndex, regionsOfContinent, rotateContext } from './helpers/region-shapes';

describe('spec 052 region map shapes', () => {
  it('checks every region of the index in exactly one continent file', () => {
    const covered = CONTINENTS.flatMap((continent) => regionsOfContinent(continent).map((entry) => entry.id));
    expect(covered.sort()).toStrictEqual(readRegionIndex().map((entry) => entry.id).sort());
  });

  it(
    'gives single-country island and rotated maps (RU, US, FJ, NZ) sea, grey neighbours and no bridges, compact and visible',
    async () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    // Kiribati (KI) has a single source zone, so it is not in the single-country library; it is checked in the Oceania file.
    expect(index.value.countries.some((c) => c.id === 'KI')).toBe(false);
    for (const id of ['RU', 'US', 'FJ', 'NZ']) {
      const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
      expect(parsed.ok, id).toBe(true);
      if (!parsed.ok) continue;
      const map = parsed.value;
      expect(map.seas?.length ?? 0, id).toBeGreaterThan(0);
      expect(map.rotation, id).toBeDefined();
      const request = libraryRequest(map, { name: id, grouping: 'zones', context: blobOf(contextBytes) });
      expect(request.contextRotation, `${id} rotation in request`).toBe(map.rotation);
      const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
      if (!curation.ok) throw new Error(`${id}: ${JSON.stringify(curation.errors)}`);
      expect(curation.value.context).toStrictEqual(['context.geojson']);
      const source = new TextEncoder().encode(await request.file.text());
      const outcome = convertMap({
        curation: curation.value,
        primary: { file: curation.value.primary, bytes: source },
        context: [{ file: 'context.geojson', bytes: rotateContext(contextBytes, request.contextRotation ?? 0) }],
      });
      expect(outcome.ok, id).toBe(true);
      if (!outcome.ok) continue;
      expect(outcome.details.bridges.length, `${id} bridges`).toBe(0);
      const playable = map.zones.filter((z) => !map.exclude.includes(z.key));
      expect(outcome.map.territories.filter((t) => 'owner' in t).length, id).toBe(playable.length);
      expect(outcome.presentation.factions.length, id).toBe(playable.length);
      expect(outcome.map.territories.length, id).toBeGreaterThan(playable.length);
      const present = new Set<number>();
      for (const value of outcome.pixels) if (value !== 0) present.add(value);
      for (const territory of outcome.map.territories) expect(present.has(territory.id), `${id}:${territory.id}`).toBe(true);
      // No zone polygon wraps the antimeridian into a stripe: each zone's stored longitude span stays under 180 degrees.
      for (const zone of playable) {
        let minLon = Infinity, maxLon = -Infinity;
        for (const polygon of zone.polygons) for (const [lon] of polygon.outer) { minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon); }
        expect(maxLon - minLon, `${id}:${zone.name}`).toBeLessThan(180);
      }
    }
    // Russia is stored unrotated within one contiguous range (the single-country rotation keeps its shape).
    const ru = readLibraryCountry(readLibrary('countries/RU.json'));
    if (!ru.ok) throw new Error(ru.error);
    expect(ru.value.zones.some((z) => z.name === 'Chukotka')).toBe(true);
    expect(ru.value.zones.some((z) => z.name === 'Moscú (región)')).toBe(true);
    },
    180_000,
  );
});
