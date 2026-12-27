import { describe, expect, it } from 'vitest';
import { checkRegionPixels } from './helpers/region-pixels';

describe('spec 052 tiny territory pixels: oceania', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    const report = await checkRegionPixels('oceania');
    expect(report.checkedMaps).toBeGreaterThanOrEqual(5);
    expect(report.failures).toStrictEqual([]);
    expect(report.lostPixels).toBe(0);
  }, 1_800_000);
});
