import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_FOLDERS, DATA_PATH, DIGESTS_PATH, generateFlagCatalogue } from '../src/catalogue/generate';

// Spec 052 T4.2 (FR-979.1): the server's digests and the viewer's cells are generated from the committed catalogues.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const data = join(root, 'tools', 'build-map', 'data');
const lf = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const inputs = () =>
  CATALOGUE_FOLDERS.map(({ folder, group }) => ({
    group,
    manifest: lf(join(data, folder, 'manifest.json')),
    png: (file: string) => new Uint8Array(readFileSync(join(data, folder, file))),
  }));

describe('spec 052 T4.2 the generated catalogue data', () => {
  it('FR-979.1 both committed files are exactly what the committed PNGs and manifests give', () => {
    const out = generateFlagCatalogue(inputs());
    expect(out.digests).toBe(lf(join(root, DIGESTS_PATH)));
    expect(out.data).toBe(lf(join(root, DATA_PATH)));
  });

  it('FR-931 a catalogue flag under another licence stops the generator', () => {
    const [world, ...rest] = inputs();
    const broken = { ...world!, manifest: world!.manifest.replace('"Public domain"', '"CC BY-SA 4.0"') };
    expect(() => generateFlagCatalogue([broken, ...rest])).toThrow(/not public domain or CC0/);
  });

  it('FR-983 the catalogue folders are byte-identical: generating reads them and writes elsewhere', () => {
    const hash = createHash('sha256');
    for (const { folder } of CATALOGUE_FOLDERS) {
      for (const file of readdirSync(join(data, folder)).sort()) {
        const path = join(data, folder, file);
        hash.update(`${folder}/${file}\n`);
        hash.update(file.endsWith('.png') ? readFileSync(path) : Buffer.from(lf(path)));
      }
    }
    expect(hash.digest('hex')).toBe('f34f885106277901ad9da693222617b290101bb59f8905b95f03f5efb35403c8');
  });
});
