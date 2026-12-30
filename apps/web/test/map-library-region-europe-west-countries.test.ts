import { describe, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectMonaco } from './helpers/region-tiny';

const targets = regionTargets('europe-west').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: europe-west (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('keeps Monaco on the coast, still touching France and the sea', async () => {
    await expectMonaco();
  }, 240_000);
});
