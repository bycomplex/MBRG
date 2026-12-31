import { describe, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectRegionCropKeepsCandidates } from './helpers/region-crop';

const targets = regionTargets('africa-south').filter((target) => target.mode === 'provinces');

describe('spec 052 region maps: africa-south (provinces)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('keeps every absorption candidate before and after the final crop (South Africa)', async () => {
    await expectRegionCropKeepsCandidates('africa-south', 'provinces');
  }, 600_000);
});
