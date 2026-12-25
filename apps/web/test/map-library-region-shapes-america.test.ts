import { describe, expect, it } from 'vitest';
import { checkRegionMaps } from './helpers/region-shapes';

describe('spec 052 region map shapes: america', () => {
  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { maps, problems, centres, candidateNames } = await checkRegionMaps('america');
    expect(maps).toBeGreaterThanOrEqual(9);
    expect(problems).toStrictEqual([]);
    expect(candidateNames.get('america-caribbean')!['Cuba']).toEqual(expect.arrayContaining(['Haití', 'Jamaica', 'Bahamas']));
    const america = centres['america-countries']!;
    expect(america.CA![1]).toBeLessThan(america.US![1]);
    expect(america.US![1]).toBeLessThan(america.MX![1]);
    const americaNorth = centres['america-north-countries']!;
    expect(americaNorth.CA![1]).toBeLessThan(americaNorth.US![1]);
    expect(americaNorth.US![1]).toBeLessThan(americaNorth.MX![1]);
  }, 1_800_000);
});
