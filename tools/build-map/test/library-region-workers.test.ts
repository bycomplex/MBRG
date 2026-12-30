import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  active: 0,
  maxActive: 0,
}));

vi.mock('node:child_process', () => ({
  spawn: (_command: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter & { setEncoding(encoding: string): void };
      stderr: EventEmitter & { setEncoding(encoding: string): void };
    };
    child.stdout = Object.assign(new EventEmitter(), { setEncoding: (_encoding: string) => {} });
    child.stderr = Object.assign(new EventEmitter(), { setEncoding: (_encoding: string) => {} });
    const continent = args.find((arg) => arg.startsWith('--continent='))?.slice('--continent='.length);
    if (continent !== undefined) {
      state.active++;
      if (state.active > state.maxActive) state.maxActive = state.active;
      const region = (id: string, name: string): Record<string, unknown> => ({
        kind: 'region',
        ms: 1,
        report: {
          id,
          name,
          continent: 'Continente',
          ok: true,
          countries: 1,
          provinces: 0,
          countriesZones: 1,
          provincesZones: 0,
          omitted: 0,
          excludedCountries: 0,
          excludedProvinces: 0,
          leftOut: [],
          bytes: 10,
        },
      });
      setTimeout(() => {
        child.stdout.emit('data', JSON.stringify(region(`${continent}-uno`, 'Uno')) + '\n');
        child.stdout.emit('data', JSON.stringify(region(continent, 'Continente')) + '\n');
        state.active--;
        child.emit('close', 0);
      }, 20);
    } else {
      setTimeout(() => child.emit('close', 0), 5);
    }
    return child;
  },
}));

import { runLibrary } from '../src/cli/library';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  state.active = 0;
  state.maxActive = 0;
});

function writeInputs(): { dir: string; source: string; names: string; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'mbrg-region-workers-'));
  dirs.push(dir);
  const source = join(dir, 'source.geojson');
  const names = join(dir, 'names.json');
  writeFileSync(source, JSON.stringify({ type: 'FeatureCollection', features: [] }));
  writeFileSync(names, '{}');
  const continents = ['aa', 'bb', 'cc'].map((id) => ({
    id,
    name: id,
    subregions: [{ id: `${id}-uno`, name: 'Uno', countries: { AA: 'Alfa' } }],
  }));
  writeFileSync(join(dir, 'region-groups.json'), JSON.stringify({ v: 1, continents }));
  return { dir, source, names, out: join(dir, 'out') };
}

async function run(workers: number): Promise<string> {
  const { source, names, out } = writeInputs();
  let stdout = '';
  const status = await runLibrary([`--source=${source}`, `--names=${names}`, `--out=${out}`, `--workers=${workers}`], {
    root: process.cwd(),
    stdout: (text) => {
      stdout += text;
    },
    stderr: () => {},
  });
  expect(status).toBe(0);
  return stdout;
}

describe('spec 052 library CLI region workers', () => {
  it('never runs more regions than --workers allows and keeps the same output order', async () => {
    const sequential = await run(1);
    expect(state.maxActive).toBe(1);
    expect(sequential).toContain('regions: 6 included, 0 left out');

    const parallel = await run(2);
    expect(state.maxActive).toBeLessThanOrEqual(2);
    expect(parallel).toBe(sequential);
  }, 60_000);
});
