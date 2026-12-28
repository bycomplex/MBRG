import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidName } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { REGIONAL_FLAG_COUNTRIES, REGIONAL_FLAG_COUNTRIES_EN } from '../../../apps/web/src/core/flag-catalogue-regions-countries';
import { regionalFlagsFromModule } from '../../../apps/web/src/core/flag-catalogue-regions-types';
import * as esp from '../../../apps/web/src/core/flag-catalogue-regions/esp';

const data = join(fileURLToPath(new URL('../data/', import.meta.url)), 'flags-regions');
const read = <T>(file: string): T => JSON.parse(readFileSync(join(data, file), 'utf8')) as T;
const manifest = read<{ flags: { key: string; country: string; name: string }[] }>('manifest.json');
const english = read<{ countries: Record<string, string>; flags: Record<string, string> }>('names-en.json');

describe('English names of the regional flags', () => {
  it('every flag and country has a valid one, and only those', () => {
    expect(Object.keys(english.flags).sort()).toStrictEqual(manifest.flags.map((f) => f.key).sort());
    expect(Object.values(english.flags).every(isValidName)).toBe(true);
    expect(Object.keys(REGIONAL_FLAG_COUNTRIES_EN)).toStrictEqual(Object.keys(REGIONAL_FLAG_COUNTRIES));
    expect([REGIONAL_FLAG_COUNTRIES_EN.ESP, REGIONAL_FLAG_COUNTRIES_EN.DEU]).toStrictEqual(['Spain', 'Germany']);
  });

  it('flags of one country with different names keep different English names', () => {
    const seen = new Map<string, string>();
    for (const flag of manifest.flags) {
      const key = `${flag.country}|${english.flags[flag.key]}`;
      expect(seen.get(key) ?? flag.name, key).toBe(flag.name);
      seen.set(key, flag.name);
    }
  });

  it('the viewer rows carry it where it differs', () => {
    const flags = regionalFlagsFromModule(esp);
    expect(flags.find((f) => f.name === 'Cataluña')?.nameEn).toBe('Catalonia');
    expect(Object.hasOwn(flags.find((f) => f.name === 'Galicia')!, 'nameEn')).toBe(false);
  });
});
