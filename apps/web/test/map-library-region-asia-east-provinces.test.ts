import { describe, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectNoGreyHolesInProvinces } from './helpers/region-raster';

const targets = regionTargets('asia-east').filter((target) => target.mode === 'provinces');

describe('spec 052 region maps: asia-east (provinces)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('has no grey holes inside selected countries in provinces mode (South Korea)', async () => {
    await expectNoGreyHolesInProvinces('asia-east', ['KR']);
  }, 240_000);
});
