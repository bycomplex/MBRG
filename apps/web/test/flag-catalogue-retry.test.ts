import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Spec 052 T4.9: per-country lazy regional chunks; a failed country is forgotten so the next call retries,
// and one broken country never hides the flags of the others.
const state = vi.hoisted(() => ({
  failEsp: true,
  failFra: true,
  espRows: [] as unknown[],
  espUrls: {} as Record<string, string>,
  fraRows: [] as unknown[],
  fraUrls: {} as Record<string, string>,
}));

vi.mock('../src/core/flag-catalogue-regions/esp', () => ({
  get LICENCE_URLS() {
    return state.espUrls;
  },
  get REGIONAL_CATALOGUE_ROWS() {
    if (state.failEsp) throw new Error('network down');
    return state.espRows;
  },
}));

vi.mock('../src/core/flag-catalogue-regions/fra', () => ({
  get LICENCE_URLS() {
    if (state.failFra) throw new Error('network down');
    return state.fraUrls;
  },
  get REGIONAL_CATALOGUE_ROWS() {
    if (state.failFra) throw new Error('network down');
    return state.fraRows;
  },
}));

function readCountry(code: string): { rows: unknown[]; urls: Record<string, string> } {
  const text = readFileSync(new URL(`../src/core/flag-catalogue-regions/${code}.ts`, import.meta.url), 'utf8');
  const rows = JSON.parse(/export const REGIONAL_CATALOGUE_ROWS: readonly RegionalCatalogueRow\[\] = (.*);\n?$/.exec(text)![1]!) as unknown[];
  const urls = JSON.parse(/export const LICENCE_URLS: Readonly<Record<string, string>> = (.*);\n/.exec(text)![1]!) as Record<string, string>;
  return { rows, urls };
}

describe('spec 052 T4.9 regional catalogue per-country loading', () => {
  it('a failed country is forgotten so the next call retries and succeeds', async () => {
    const esp = readCountry('esp');
    state.espRows = esp.rows;
    state.espUrls = esp.urls;
    const { loadRegionalFlagCountry } = await import('../src/core/flag-catalogue');
    await expect(loadRegionalFlagCountry('ESP')).rejects.toThrow('network down');
    state.failEsp = false;
    const flags = await loadRegionalFlagCountry('ESP');
    expect(flags).toHaveLength(esp.rows.length);
    expect(flags.every((flag) => flag.country === 'ESP')).toBe(true);
    expect(flags[0]!.png).not.toBe((esp.rows[0] as string[])[7]);
  });

  it('one country failing does not leave the others without flags, and a retry loads only the failed one', async () => {
    const esp = readCountry('esp');
    const fra = readCountry('fra');
    state.espRows = esp.rows;
    state.espUrls = esp.urls;
    state.fraRows = fra.rows;
    state.fraUrls = fra.urls;
    state.failEsp = false;
    state.failFra = true;
    const { loadRegionalFlagCountries } = await import('../src/core/flag-catalogue');
    const first = await loadRegionalFlagCountries(['ESP', 'FRA']);
    expect(first.failed).toStrictEqual(['FRA']);
    expect(first.flags.some((flag) => flag.country === 'ESP')).toBe(true);
    expect(first.flags.some((flag) => flag.country === 'FRA')).toBe(false);
    state.failFra = false;
    const retry = await loadRegionalFlagCountries(['FRA']);
    expect(retry.failed).toStrictEqual([]);
    expect(retry.flags).toHaveLength(fra.rows.length);
    expect(retry.flags.every((flag) => flag.country === 'FRA')).toBe(true);
  });

  it('loads only the requested countries and ignores unknown codes', async () => {
    const { loadRegionalFlagCountries } = await import('../src/core/flag-catalogue');
    const loaded = await loadRegionalFlagCountries(['ESP', 'ZZZ']);
    expect(loaded.failed).toStrictEqual([]);
    expect(loaded.flags.every((flag) => flag.country === 'ESP')).toBe(true);
  });
});
