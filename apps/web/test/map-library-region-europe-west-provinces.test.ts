import { describe, expect, it } from 'vitest';
import { regionTargets } from './helpers/region-targets';
import { expectRegionPixelsOk } from './helpers/region-pixels';
import { expectRegionShapesOk } from './helpers/region-shapes';
import { expectRegionCropKeepsCandidates } from './helpers/region-crop';
import { candidatesOf, expectCandidatesAvoid, expectInsetPlacement, insetRectOf, zoneKeyByName } from './helpers/inset-checks';
import { convertRegion } from './helpers/region-converted';

const targets = regionTargets('europe-west').filter((target) => target.mode === 'provinces');

describe('spec 052 region maps: europe-west (provinces)', () => {
  it('keeps every playable pixel, does not grow fitted factions, and grows tiny territories compactly at their real place', async () => {
    await expectRegionPixelsOk(targets);
  }, 1_800_000);

  it('checks every map: visible pixels, relative directions and no half-frame wrapped piece', async () => {
    await expectRegionShapesOk(targets);
  }, 1_800_000);

  it('places Europe West overseas insets on the Atlantic side and the south-east open sea', async () => {
    const west = await convertRegion('current', 'europe-west', 'provinces');
        expectCandidatesAvoid(
          west,
          ['Guayana Francesa', 'Martinica', 'Guadalupe', 'Bonaire'],
          /Córcega|Corse|Alta Córcega|Córcega del Sur|Baleares|Balear|Cerdeña|Sardegna|Gerona|Girona|Bocas del Ródano|Var|Gard|Hérault|Aude|Alpes Marítimos|Pirineos Orientales/,
        );
        for (const name of ['Reunión', 'Mayotte']) {
          expect(candidatesOf(west, name).length, `europe-west ${name} candidates`).toBeGreaterThan(0);
        }
        const keys = zoneKeyByName(west.map);
        const crop = west.map.params.crop!;
        for (const name of ['Guayana Francesa', 'Martinica', 'Guadalupe', 'Bonaire']) {
          const rect = insetRectOf(west, keys.get(name)!);
          expect(rect.x - crop.x, `europe-west:provinces ${name} left border distance`).toBeLessThanOrEqual(
            Math.round(west.map.params.side * 0.06),
          );
        }
  }, 300_000);

  it('puts Europe West insets over open water next to the cropped map border with insetGap between insets, without covering chosen land', async () => {
    expectInsetPlacement('europe-west:provinces', await convertRegion('current', 'europe-west', 'provinces'));
  }, 300_000);

  it('keeps every absorption candidate before and after the final crop (Europe West)', async () => {
    await expectRegionCropKeepsCandidates('europe-west', 'provinces');
  }, 600_000);
});
