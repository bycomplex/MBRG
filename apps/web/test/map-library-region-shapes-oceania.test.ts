import { describe, expect, it } from 'vitest';
import { checkRegionMaps } from './helpers/region-shapes';

describe('spec 052 region map shapes: oceania', () => {
  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    const { maps, problems } = await checkRegionMaps('oceania');
    expect(maps).toBeGreaterThanOrEqual(5);
    expect(problems).toStrictEqual([]);
  }, 1_800_000);
});
