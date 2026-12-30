import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';

const targets = regionTargets('africa-east').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: africa-east (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { centres, candidateNames } = await expectRegionShapesOk(targets);
    const east = candidateNames.get('africa-east')!;
    expect(east['Madagascar']).toContain('Comoras');
    expect(east['Comoras']).toContain('Mozambique');
    expect(east['Mauricio']).toContain('Madagascar');
  }, 1_800_000);
});
