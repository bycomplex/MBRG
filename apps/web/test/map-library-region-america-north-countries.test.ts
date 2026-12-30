import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';

const targets = regionTargets('america-north').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: america-north (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { centres, candidateNames } = await expectRegionShapesOk(targets);
    const americaNorth = centres['america-north-countries']!;
    expect(americaNorth.CA![1]).toBeLessThan(americaNorth.US![1]);
    expect(americaNorth.US![1]).toBeLessThan(americaNorth.MX![1]);
  }, 1_800_000);
});
