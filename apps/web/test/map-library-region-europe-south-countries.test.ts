import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectEuropeanTinyTerritories } from './helpers/region-tiny';

const targets = regionTargets('europe-south').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: europe-south (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { centres, candidateNames } = await expectRegionShapesOk(targets);
    expect(candidateNames.get('europe-south')!['Malta']).toContain('Italia');
  }, 1_800_000);

  it('keeps the enclaves San Marino and Vatican playable inside Italy, and Malta as an island', async () => {
    await expectEuropeanTinyTerritories();
  }, 240_000);
});
