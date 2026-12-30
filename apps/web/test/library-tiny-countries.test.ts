import { describe, expect, it } from 'vitest';
import { readRegion } from './helpers/library-files';

describe('spec 052 tiny territories grow to the minimum instead of being excluded', () => {
  it('keeps uninhabited territories out silently', () => {
    for (const id of ['europe', 'africa-east', 'africa-west', 'oceania']) {
      const region = readRegion(id);
      const ids = region.countries.map((c) => c.id);
      for (const iso of ['TF', 'IO', 'UM']) expect(ids, `${id}:${iso}`).not.toContain(iso);
      for (const zone of region.zones ?? []) expect(zone.key, `${id}:${zone.key}`).not.toMatch(/^(TF|IO|UM|BV):/);
      for (const mode of ['countries', 'provinces'] as const) {
        const plan = region.modes[mode];
        if (plan === undefined) continue;
        expect(plan.leftOut.join(' '), `${id}-${mode}`).not.toMatch(/Bouvet|Territorios Australes|Territorio Británico|Islas menores alejadas|Santa Elena/);
        expect(plan.exclude, `${id}-${mode}`).toStrictEqual([]);
      }
    }
  });
});
