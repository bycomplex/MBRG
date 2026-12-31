import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';

const targets = regionTargets('europe-north').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: europe-north (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { centres, candidateNames } = await expectRegionShapesOk(targets);
    const north = candidateNames.get('europe-north')!;
    expect(north['Islandia']).toEqual(expect.arrayContaining(['Noruega', 'Reino Unido']));
    expect(north['Islandia']).not.toContain('Alemania');
    expect(north['Irlanda']).toContain('Reino Unido');
  }, 1_800_000);
});
