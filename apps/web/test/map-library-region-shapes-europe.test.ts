import { describe, expect, it } from 'vitest';
import { checkRegionMaps } from './helpers/region-shapes';

describe('spec 052 region map shapes: europe', () => {
  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { maps, problems, centres, candidateNames } = await checkRegionMaps('europe');
    expect(maps).toBeGreaterThanOrEqual(9);
    expect(problems).toStrictEqual([]);
    const north = candidateNames.get('europe-north')!;
    expect(north['Islandia']).toEqual(expect.arrayContaining(['Noruega', 'Reino Unido']));
    expect(north['Islandia']).not.toContain('Alemania');
    expect(north['Irlanda']).toContain('Reino Unido');
    expect(candidateNames.get('europe-south')!['Malta']).toContain('Italia');
    const europe = centres['europe-countries']!;
    expect(europe.FR![0]).toBeLessThan(europe.DE![0]);
    expect(europe.ES![1]).toBeGreaterThan(europe.FR![1]);
  }, 1_800_000);
});
