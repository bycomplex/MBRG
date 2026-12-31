import { describe, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectNoContextInsideInsets } from './helpers/region-raster';

const targets = regionTargets('africa').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: africa (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('draws no grey context land inside region inset rectangles (Africa)', async () => {
    await expectNoContextInsideInsets('africa', 'countries');
  }, 240_000);
});
