import { describe, expect, it } from 'vitest';
import { checkRegionPixels } from './helpers/region-pixels';

describe('spec 052 tiny territory pixels: europe', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    const report = await checkRegionPixels('europe');
    expect(report.checkedMaps).toBeGreaterThanOrEqual(9);
    expect(report.failures).toStrictEqual([]);
    expect(report.lostPixels).toBe(0);
    const names = new Set(report.dims.map((d) => d.name));
    for (const name of ['Liechtenstein', 'San Marino', 'Vaticano', 'Mónaco']) expect(names, name).toContain(name);
    expect(report.named.length).toBeGreaterThanOrEqual(10);
    for (const entry of report.named) {
      const label = `${entry.region}:${entry.mode}:${entry.name}`;
      if (entry.mainArea >= 40) {
        // A territory that already fitted keeps its exact pixel count.
        expect(entry.area, label).toBe(entry.mainArea);
      } else {
        expect(entry.area, label).toBeGreaterThanOrEqual(40);
        expect(entry.area, label).toBeLessThanOrEqual(60);
      }
    }
  }, 1_800_000);
});
