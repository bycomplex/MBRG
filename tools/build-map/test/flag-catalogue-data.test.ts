import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CATALOGUE_FOLDERS,
  CREDITS_PATH,
  DATA_PATH,
  DIGESTS_PATH,
  REGIONS_COUNTRIES_PATH,
  REGIONS_DIR_PATH,
  REGIONS_LOADERS_PATH,
  REGIONS_FOLDER,
  generateFlagCatalogue,
  generateRegionalFlagCatalogue,
  withRegionalDigests,
} from '../src/catalogue/generate';

// Spec 052 T4.2 (FR-979.1): the server's digests and the viewer's cells are generated from the committed catalogues.
// T4.9 keeps the world/1815 data and digest blocks byte-identical and adds the regional catalogue in its own file.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const data = join(root, 'tools', 'build-map', 'data');
const lf = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const inputs = () =>
  CATALOGUE_FOLDERS.map(({ folder, group }) => ({
    group,
    manifest: lf(join(data, folder, 'manifest.json')),
    png: (file: string) => new Uint8Array(readFileSync(join(data, folder, file))),
  }));
const regionalInput = () => ({
  manifest: lf(join(data, REGIONS_FOLDER, 'manifest.json')),
  png: (file: string) => new Uint8Array(readFileSync(join(data, REGIONS_FOLDER, file))),
  namesEn: lf(join(data, REGIONS_FOLDER, 'names-en.json')),
});

describe('spec 052 T4.2 the generated catalogue data', () => {
  it('FR-979.1 the world/1815 data and the combined digests are exactly what the committed files and manifests give', () => {
    const out = generateFlagCatalogue(inputs());
    const regional = generateRegionalFlagCatalogue(regionalInput());
    expect(out.data).toBe(lf(join(root, DATA_PATH)));
    expect(withRegionalDigests(out.digests, regional)).toBe(lf(join(root, DIGESTS_PATH)));
    expect(regional.loadersData).toBe(lf(join(root, REGIONS_LOADERS_PATH)));
    const countryFiles = readdirSync(join(root, REGIONS_DIR_PATH)).sort();
    expect(countryFiles).toStrictEqual(Object.keys(regional.countryFiles).map((code) => `${code.toLowerCase()}.ts`).sort());
    for (const [code, text] of Object.entries(regional.countryFiles)) expect(text, code).toBe(lf(join(root, REGIONS_DIR_PATH, `${code.toLowerCase()}.ts`)));
    expect(regional.countriesData).toBe(lf(join(root, REGIONS_COUNTRIES_PATH)));
    expect(regional.credits).toBe(lf(join(root, CREDITS_PATH)));
    expect(regional.credits).toContain('CC BY-SA');
    expect(regional.credits).toContain('creativecommons.org/licenses/by-sa/');
    expect(regional.credits).toContain('Flag_of_Queretaro.svg');
    expect(regional.credits).toContain('atribuci');
    expect(regional.credits).toContain('64×42 px');
    expect(regional.credits).not.toContain('Redimensionada a 64×42 px');
    expect(regional.credits).not.toContain('flag-change');
    expect(regional.credits).not.toMatch(/&lt;|&gt;|\[\d+\]|\bOwn work\b|<\/?ref/i);
    expect(regional.countriesData).toContain('"ESP"');
    const countryList = JSON.parse(regional.countriesData.slice(regional.countriesData.indexOf('= {') + 2, regional.countriesData.indexOf('};') + 1)) as Record<string, string>;
    expect(Object.keys(countryList).length).toBeLessThan(150);
    expect(Object.keys(countryList).length).toBeGreaterThan(100);
  }, 120_000);

  it('FR-979.1 T4.9 the world and 1815 digest sets stay byte-identical; only the regional sets are appended', () => {
    const out = generateFlagCatalogue(inputs());
    const regional = generateRegionalFlagCatalogue(regionalInput());
    const combined = withRegionalDigests(out.digests, regional);
    const marker = '/** Whether a built-in catalogue holds a flag with these cell bytes under this licence. */';
    const oldPrefix = out.digests.slice(0, out.digests.indexOf(marker));
    expect(combined.startsWith(oldPrefix)).toBe(true);
    expect(combined.slice(oldPrefix.length)).not.toBe('');
    expect(combined).toContain('REGIONAL_PD');
    expect(combined).toContain('REGIONAL_CC0');
  }, 120_000);

  it('T4.9 the regional data is split into small per-country modules', () => {
    const dir = join(root, REGIONS_DIR_PATH);
    const files = readdirSync(dir).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(30);
    let total = 0;
    for (const file of files) {
      const size = readFileSync(join(dir, file)).length;
      total += size;
      expect(size, file).toBeLessThan(256 * 1024);
    }
    expect(total).toBeGreaterThan(0);
    expect(readdirSync(join(root, 'apps/web/src/core')).filter((file) => file === 'flag-catalogue-regions-data.ts')).toStrictEqual([]);
  });

  it('FR-931 a catalogue flag under another licence stops the generator (world/1815 stays PD/CC0; regional also accepts CC BY and CC BY-SA)', () => {
    const [world, ...rest] = inputs();
    const broken = { ...world!, manifest: world!.manifest.replace('"Public domain"', '"CC BY-SA 4.0"') };
    expect(() => generateFlagCatalogue([broken, ...rest])).toThrow(/not public domain or CC0/);
    const regional = regionalInput();
    expect(() =>
      generateRegionalFlagCatalogue({ ...regional, manifest: regional.manifest.replace('"Public domain"', '"MIT"') }),
    ).toThrow(/not Public domain, CC0, CC BY or CC BY-SA/);
    expect(() =>
      generateRegionalFlagCatalogue({ ...regional, manifest: regional.manifest.replace('"Public domain"', '"CC BY-NC 4.0"') }),
    ).toThrow(/not Public domain, CC0, CC BY or CC BY-SA/);
  });

  it('FR-983 the world/1815 catalogue folders stay byte-identical: generating reads them and writes elsewhere', () => {
    const hash = createHash('sha256');
    for (const { folder } of CATALOGUE_FOLDERS) {
      for (const file of readdirSync(join(data, folder)).sort()) {
        const path = join(data, folder, file);
        hash.update(`${folder}/${file}\n`);
        hash.update(file.endsWith('.png') ? readFileSync(path) : Buffer.from(lf(path)));
      }
    }
    expect(hash.digest('hex')).toBe('1cafdcb4ab98b9f32b48b476faff076471433b4c33357fa12e6fe328c9041efd');
  });
});
