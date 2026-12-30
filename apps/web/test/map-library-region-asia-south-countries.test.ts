import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectMaldives } from './helpers/region-tiny';

const targets = regionTargets('asia-south').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: asia-south (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { centres, candidateNames } = await expectRegionShapesOk(targets);
    expect(candidateNames.get('asia-south')!['Sri Lanka']).toContain('India');
  }, 1_800_000);

  it('grows the Maldives as an island without joining any land', async () => {
    await expectMaldives();
  }, 240_000);
});
