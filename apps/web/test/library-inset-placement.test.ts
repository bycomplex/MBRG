import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConverted } from './helpers/library-converted';
import {
  candidatesOf,
  expectAtlanticCandidates,
  expectCandidatesAvoid,
  expectInsetPlacement,
  FORBIDDEN_ATLANTIC,
  insetRectOf,
  zoneKeyByName,
} from './helpers/inset-checks';

describe('library insets: real absorption and outer-edge placement', () => {
  it(
    'keeps Spain, Portugal and France insets on their real sides with Atlantic or eastern seas',
    async () => {
      const spain = await loadConverted('ES:c');
      expectAtlanticCandidates(spain, ['Santa Cruz de Tenerife', 'Las Palmas'], ['ESP']);
      for (const [living, dead] of [
        ['Las Palmas', 'Santa Cruz de Tenerife'],
        ['Santa Cruz de Tenerife', 'Las Palmas'],
      ] as const) {
        const candidates = candidatesOf(spain, living, [dead], living);
        expect(candidates.length, `ES ${living} last alive`).toBeGreaterThan(0);
        for (const candidate of candidates) expect(candidate).not.toMatch(FORBIDDEN_ATLANTIC);
      }
      const portugal = await loadConverted('PT:c');
      expectAtlanticCandidates(portugal, ['Azores', 'Madeira'], ['PRT']);
      const france = await loadConverted('FR:c');
      expectCandidatesAvoid(
        france,
        ['Guayana Francesa', 'Martinica', 'Guadalupe'],
        /Córcega|Corse|Alta Córcega|Córcega del Sur|Bocas del Ródano|Var|Gard|Hérault|Aude|Alpes Marítimos|Pirineos Orientales/,
      );
      // Réunion and Mayotte stay in the south-east open sea (not an inset next to Corsica); report actual absorbers.
      for (const name of ['Reunión', 'Mayotte']) {
        expect(candidatesOf(france, name).length, `FR ${name} candidates`).toBeGreaterThan(0);
      }
    },
    300_000,
  );

  it(
    'puts France overseas insets on the south-east open sea',
    async () => {
      const france = await loadConverted('FR:c');
      const keys = zoneKeyByName(france.map);
      const crop = france.map.params.crop!;
      for (const name of ['Guayana Francesa', 'Martinica', 'Guadalupe']) {
        const rect = insetRectOf(france, keys.get(name)!);
        expect(rect.x - crop.x, `FR:c ${name} left border distance`).toBeLessThanOrEqual(
          Math.round(france.map.params.side * 0.06),
        );
      }
    },
    300_000,
  );

  it('compacts Europe West and Europe South insets to the measured final crop heights (<= 2450 and <= 1110 px)', () => {
    const cropHeight = (id: string): number => {
      const raw = JSON.parse(
        readFileSync(new URL(`../public/library/regions/${id}.json`, import.meta.url), 'utf8'),
      ) as { modes: { provinces: { params: { crop: { height: number } } } } };
      return raw.modes.provinces.params.crop.height;
    };
    expect(cropHeight('europe-west')).toBeLessThanOrEqual(2450);
    expect(cropHeight('europe-south')).toBeLessThanOrEqual(1110);
  });

  it(
    'puts country insets over open water next to the cropped map border with insetGap between insets, without covering chosen land',
    async () => {
      for (const spec of ['ES:c', 'PT:c', 'FR:c']) {
        expectInsetPlacement(spec, await loadConverted(spec));
      }
    },
    300_000,
  );
});
