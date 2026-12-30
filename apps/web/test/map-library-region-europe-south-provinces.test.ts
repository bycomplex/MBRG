import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectNoContextInsideInsets, expectNoGreyHolesInProvinces } from './helpers/region-raster';
import { expectRegionCropKeepsCandidates } from './helpers/region-crop';
import { candidatesOf, expectAtlanticCandidates, expectInsetPlacement, FORBIDDEN_ATLANTIC, zoneKeyByName } from './helpers/inset-checks';
import { convertRegion } from './helpers/region-converted';

const targets = regionTargets('europe-south').filter((target) => target.mode === 'provinces');

describe('spec 052 region maps: europe-south (provinces)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('has no grey holes inside selected countries in provinces mode (Slovenia, North Macedonia, Malta)', async () => {
    await expectNoGreyHolesInProvinces('europe-south', ['SI', 'MK', 'MT']);
  }, 240_000);

  it('draws no grey context land inside region inset rectangles (Europe South)', async () => {
    await expectNoContextInsideInsets('europe-south', 'provinces');
  }, 240_000);

  it('keeps Canary, Madeira and Azores on Atlantic seas, including the last surviving Canary', async () => {
    const converted = await convertRegion('current', 'europe-south', 'provinces');
        expectAtlanticCandidates(converted, ['Santa Cruz de Tenerife', 'Las Palmas', 'Madeira', 'Azores'], ['ES:', 'PT:']);
        for (const [living, dead] of [
          ['Las Palmas', 'Santa Cruz de Tenerife'],
          ['Santa Cruz de Tenerife', 'Las Palmas'],
          ['Madeira', 'Santa Cruz de Tenerife'],
        ] as const) {
          const candidates = candidatesOf(converted, living, [dead], living);
          expect(candidates.length, `${living} last alive`).toBeGreaterThan(0);
          const keys = zoneKeyByName(converted.map);
          for (const candidate of candidates) {
            expect(candidate, `${living} -> ${candidate}`).not.toMatch(FORBIDDEN_ATLANTIC);
            const key = keys.get(candidate)!;
            expect(key.startsWith('ES:') || key.startsWith('PT:'), `${living} -> ${candidate}`).toBe(true);
          }
        }
  }, 240_000);

  it('puts Europe South insets over open water next to the cropped map border with insetGap between insets, without covering chosen land', async () => {
    expectInsetPlacement('europe-south:provinces', await convertRegion('current', 'europe-south', 'provinces'));
  }, 300_000);

  it('keeps every absorption candidate before and after the final crop (Europe South)', async () => {
    await expectRegionCropKeepsCandidates('europe-south', 'provinces');
  }, 600_000);
});
