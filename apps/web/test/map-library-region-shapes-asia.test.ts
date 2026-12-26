import { describe, expect, it } from 'vitest';
import { checkRegionMaps } from './helpers/region-shapes';

describe('spec 052 region map shapes: asia', () => {
  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { maps, problems, centres, candidateNames } = await checkRegionMaps('asia');
    expect(maps).toBeGreaterThanOrEqual(11);
    expect(problems).toStrictEqual([]);
    expect(candidateNames.get('asia-west')!['Chipre']).toContain('Turquía');
    expect(candidateNames.get('asia-south')!['Sri Lanka']).toContain('India');
    expect(candidateNames.get('asia-east')!['Japón']).toEqual(expect.arrayContaining(['Corea del Sur', 'Corea del Norte']));
    // Enclosed waters stay lakes or their own sea, never crossing the continent.
    const asiaCentral = candidateNames.get('asia-central')!;
    expect(Object.values(asiaCentral).flat()).not.toContain('Rusia');
    const asia = centres['asia-countries']!;
    expect(asia.RU![1]).toBeLessThan(asia.CN![1]);
    expect(asia.MN![1]).toBeLessThan(asia.CN![1]);
  }, 1_800_000);
});
