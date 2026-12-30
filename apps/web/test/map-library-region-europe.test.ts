import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectEuropeanDependencies } from './helpers/region-tiny';

const targets = regionTargets('europe').filter((target) => target.mode === 'countries');

describe('spec 052 region maps: europe (countries)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    const report = await expectRegionPixelsOk(targets);
    const names = new Set(report.dims.map((d) => d.name));
    expect(names).toContain('Liechtenstein');
    expect(names).toContain('San Marino');
    expect(names).toContain('Vaticano');
    expect(names).toContain('Mónaco');
    expect(report.named.length).toBeGreaterThanOrEqual(5);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { centres, candidateNames } = await expectRegionShapesOk(targets);
    const europe = centres['europe-countries']!;
    expect(europe.FR![0]).toBeLessThan(europe.DE![0]);
    expect(europe.ES![1]).toBeGreaterThan(europe.FR![1]);
  }, 1_800_000);

  it('attaches European dependencies to their sovereign when it plays and hides them silently when it does not', async () => {
    await expectEuropeanDependencies();
  }, 240_000);
});
