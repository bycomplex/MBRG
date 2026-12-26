import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Spec 052 T4.9 A: a failed regional catalogue load must not stay cached; the next call retries.
const state = vi.hoisted(() => ({ fail: true, png: '' }));

vi.mock('../src/core/flag-catalogue-regions-data', () => ({
  REGIONAL_CATALOGUE_FLAGS: [
    {
      id: 'region:esp:canarias',
      group: 'region',
      country: 'ESP',
      name: 'Canarias',
      nameLocal: 'Canarias',
      licence: 'PD',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Flag_of_the_Canary_Islands.svg',
      author: 'Test',
      get png() {
        if (state.fail) throw new Error('network down');
        return state.png;
      },
    },
  ],
}));

describe('spec 052 T4.9 regional catalogue retry', () => {
  it('a failed load is forgotten so the next call retries and succeeds', async () => {
    const generated = readFileSync(new URL('../src/core/flag-catalogue-regions-data.ts', import.meta.url), 'utf8');
    const eq = generated.indexOf('= ', generated.indexOf('const ROWS')) + 2;
    const end = generated.indexOf('];', eq);
    const rows = JSON.parse(generated.slice(eq, end + 1)) as string[][];
    state.png = rows[0]![7]!;
    const { loadRegionalFlagCatalogue } = await import('../src/core/flag-catalogue');
    await expect(loadRegionalFlagCatalogue()).rejects.toThrow('network down');
    state.fail = false;
    const flags = await loadRegionalFlagCatalogue();
    expect(flags).toHaveLength(1);
    expect(flags[0]!.id).toBe('region:esp:canarias');
    expect(flags[0]!.png).not.toBe(state.png);
  });
});
