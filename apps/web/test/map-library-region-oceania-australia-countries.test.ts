import { describe, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectRegionCropKeepsCandidates } from './helpers/region-crop';

const targets = regionTargets('oceania-australia').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: oceania-australia (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('keeps every absorption candidate before and after the final crop (Australia)', async () => {
    await expectRegionCropKeepsCandidates('oceania-australia', 'countries');
  }, 600_000);
});
