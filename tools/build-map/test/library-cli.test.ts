import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runLibrary } from '../src/cli/library';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('spec 052 library CLI', () => {
  it('exits with an error when any country is left out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-library-cli-'));
    dirs.push(dir);
    const source = join(dir, 'empty.geojson');
    const names = join(dir, 'names.json');
    const out = join(dir, 'out');
    writeFileSync(source, JSON.stringify({ type: 'FeatureCollection', features: [] }));
    writeFileSync(names, JSON.stringify({ ZZ: 'Zeta' }));
    let stdout = '';
    let stderr = '';
    const status = await runLibrary([`--source=${source}`, `--names=${names}`, `--out=${out}`, '--workers=1'], {
      root: process.cwd(),
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });
    expect(stderr).toBe('');
    expect(status).toBe(1);
    expect(stdout).toContain('0 countries included, 1 left out');
    expect(stdout).toContain('left out: ZZ Zeta: source-has-no-country');
  }, 60_000);
});
