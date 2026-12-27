import { describe, expect, it } from 'vitest';
import { checkRegionMaps } from './helpers/region-shapes';

describe('spec 052 region map shapes: africa', () => {
  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { maps, problems, candidateNames } = await checkRegionMaps('africa');
    expect(maps).toBeGreaterThanOrEqual(11);
    expect(problems).toStrictEqual([]);
    expect(candidateNames.get('africa-east')!['Madagascar']).toContain('Comoras');
    expect(candidateNames.get('africa-east')!['Comoras']).toContain('Mozambique');
    expect(candidateNames.get('africa-east')!['Mauricio']).toContain('Madagascar');
  }, 1_800_000);
});
