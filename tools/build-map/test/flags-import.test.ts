import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkFlagAtlasHeader, checkPresentation, type FlagsDescriptor, type PresentationData } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { realImportFs, runImportMode } from '../src/cli/import';
import { FLAG_SOURCE_MAX_BYTES } from '../src/core/flag-atlas';
import { pngRgbaCodec } from '../src/io/png-codec';
import { bytesOf, collection, feat } from './helpers/geo-fixture';

// Spec 050 T10: optional `flags` in the importer curation (catalogue folder + faction key -> flag key), packed once with the
// other artifacts, and its validation errors reported like the other source errors.

const solid = (r: number, g: number, b: number): Uint8Array => {
  const rgba = new Uint8Array(64 * 42 * 4);
  for (let i = 0; i < 64 * 42; i++) rgba.set([r, g, b, 255], i * 4);
  return pngRgbaCodec.encode(64, 42, rgba);
};
const RED = solid(255, 0, 0);
const GREEN = solid(0, 255, 0);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="42"></svg>');
const ARTIFACTS = ['ids.png', 'map.json', 'presentation.json'];
const rect = (x0: number, y0: number, x1: number, y1: number): unknown => ({
  type: 'Polygon',
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

interface World {
  features: unknown[];
  context: unknown;
  curation: Record<string, unknown>;
}

function world(): World {
  const features: unknown[] = [
    feat({ code: 'A', name: 'Alfa', adm: 'X' }, rect(0, 0, 2, 2)),
    feat({ code: 'B', name: 'Beta', adm: 'X' }, rect(2, 0, 4, 2)),
    feat({ code: 'C', name: 'Gamma', adm: 'Y' }, rect(4, 0, 6, 2)),
    feat({ code: 'D', name: 'North Gulf' }, rect(0, 2, 6, 3.5)),
  ];
  const context = collection([feat({ name: 'Strip' }, rect(0, -1.5, 6, -1.2))]);
  const curation: Record<string, unknown> = {
    primary: 'primary.geojson',
    context: ['context.geojson'],
    columns: { key: 'code', name: ['name'] },
    params: { side: 96, margin: 0.02, minPieceSize: 4, projection: 'laea', tiling: false },
    factionBy: { property: 'adm' },
    factions: [{ key: 'X', name: 'Xland' }, { key: 'Y', name: 'Yland' }],
    units: { D: { kind: 'sea' } },
    seas: [{ name: 'South Sea', lon: 3, lat: -0.7 }],
  };
  return { features, context, curation };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mbrg-flags-import-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function put(name: string, content: Uint8Array | string): string {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

function write(w: World, name = 'in'): string {
  put(`${name}/primary.geojson`, bytesOf(collection(w.features)));
  put(`${name}/context.geojson`, bytesOf(w.context));
  put(`${name}/flags/red.png`, RED);
  put(`${name}/flags/green.png`, GREEN);
  return put(`${name}/curation.json`, JSON.stringify(w.curation));
}

function withFlags(mapping: Record<string, string>, catalogue = 'flags'): World {
  const w = world();
  w.curation.flags = { catalogue, mapping };
  return w;
}

function run(args: string[]): { status: number; stdout: string; stderr: string } {
  let stdout = '';
  let stderr = '';
  const status = runImportMode(args, { fs: realImportFs, root: dir, stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) });
  return { status, stdout, stderr };
}

const errorsOf = (stderr: string): Record<string, unknown>[] =>
  stderr
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

function presentationOf(path: string): PresentationData & { flags?: FlagsDescriptor } {
  return JSON.parse(readFileSync(path, 'utf8')) as PresentationData & { flags?: FlagsDescriptor };
}

describe('FR-909 FR-912 importer flag mapping', () => {
  it('FR-909 packs the curated flags once, writes flags.png with the three core artifacts and emits slots + descriptor', () => {
    const curation = write(withFlags({ X: 'red', Y: 'green' }));
    const out = join(dir, 'pkg');
    const r = run([`--curation=${curation}`, `--out=${out}`]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(readdirSync(out).sort()).toStrictEqual(['flags.png', 'ids.png', 'map.json', 'presentation.json']);
    const presentation = presentationOf(join(out, 'presentation.json'));
    expect(presentation.factions).toStrictEqual([
      { id: 1, name: 'Xland', flag: 0 },
      { id: 2, name: 'Yland', flag: 1 },
    ]);
    expect(presentation.flags).toMatchObject({ file: 'flags.png', width: 64, height: 42, columns: 2, count: 2 });
    const atlas = new Uint8Array(readFileSync(join(out, 'flags.png')));
    expect(checkFlagAtlasHeader(atlas, presentation.flags!).ok).toBe(true);
    expect(checkPresentation(JSON.parse(readFileSync(join(out, 'map.json'), 'utf8')), presentation).ok).toBe(true);
    const decoded = pngRgbaCodec.decode(atlas);
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect(Array.from(decoded.value.rgba.subarray(0, 4))).toStrictEqual([255, 0, 0, 255]);
    expect(Array.from(decoded.value.rgba.subarray(64 * 4, 64 * 4 + 4))).toStrictEqual([0, 255, 0, 255]);
    // Deterministic: a second import gives identical bytes for every artifact.
    const second = join(dir, 'pkg2');
    expect(run([`--curation=${curation}`, `--out=${second}`]).status).toBe(0);
    for (const name of ['flags.png', 'ids.png', 'map.json', 'presentation.json']) {
      expect(readFileSync(join(out, name)).equals(readFileSync(join(second, name))), name).toBe(true);
    }
  });

  it('FR-909 FR-921 a partial mapping flags only its factions and flags a shared key once', () => {
    const out = join(dir, 'pkg');
    expect(run([`--curation=${write(withFlags({ X: 'red' }))}`, `--out=${out}`]).status).toBe(0);
    const presentation = presentationOf(join(out, 'presentation.json'));
    expect(presentation.factions.map((f) => f.flag)).toStrictEqual([0, undefined]);
    const shared = join(dir, 'shared');
    expect(run([`--curation=${write(withFlags({ X: 'red', Y: 'red' }), 'in2')}`, `--out=${shared}`]).status).toBe(0);
    const same = presentationOf(join(shared, 'presentation.json'));
    expect(same.flags).toMatchObject({ columns: 1, count: 1 });
    expect(same.factions.map((f) => f.flag)).toStrictEqual([0, 0]);
  });

  it('FR-909 an empty mapping keeps the three-file package unchanged', () => {
    const out = join(dir, 'pkg');
    expect(run([`--curation=${write(withFlags({}))}`, `--out=${out}`]).status).toBe(0);
    expect(readdirSync(out).sort()).toStrictEqual(ARTIFACTS);
    const presentation = presentationOf(join(out, 'presentation.json'));
    expect(presentation.flags).toBeUndefined();
    expect(presentation.factions.every((f) => f.flag === undefined)).toBe(true);
  });

  it('FR-592 invalid flags schema is invalid-curation naming the member path', () => {
    const bad = withFlags({ X: 'red' });
    bad.curation.flags = { catalogue: '', mapping: { X: '../escape' }, extra: true };
    const r = run([`--curation=${write(bad)}`, `--out=${join(dir, 'pkg')}`]);
    expect(r.status).toBe(1);
    expect(errorsOf(r.stderr)).toStrictEqual([
      { kind: 'invalid-curation', path: 'flags.extra' },
      { kind: 'invalid-curation', path: 'flags.catalogue' },
      { kind: 'invalid-curation', path: 'flags.mapping.X' },
    ]);
  });

  it('FR-909 missing, SVG, oversized or unknown-faction flags fail before any package is created', () => {
    const missing = withFlags({ X: 'absent' });
    const first = run([`--curation=${write(missing, 'm1')}`, `--out=${join(dir, 'o1')}`]);
    expect(first.status).toBe(1);
    expect(errorsOf(first.stderr)).toStrictEqual([{ kind: 'invalid-source', file: 'flags/absent.png', reason: 'unreadable' }]);

    const svgCuration = write(withFlags({ X: 'red' }), 'm2');
    writeFileSync(join(dir, 'm2', 'flags', 'red.png'), SVG);
    const second = run([`--curation=${svgCuration}`, `--out=${join(dir, 'o2')}`]);
    expect(second.status).toBe(1);
    expect(errorsOf(second.stderr)).toStrictEqual([{ kind: 'invalid-source', file: 'red.png', reason: 'not-png' }]);

    const third = run([`--curation=${write(withFlags({ Q: 'red' }), 'm3')}`, `--out=${join(dir, 'o3')}`]);
    expect(third.status).toBe(1);
    expect(errorsOf(third.stderr)).toStrictEqual([{ kind: 'invalid-curation', path: 'flags.mapping.Q' }]);

    const bigCuration = write(withFlags({ X: 'big' }), 'm4');
    writeFileSync(join(dir, 'm4', 'flags', 'big.png'), new Uint8Array(FLAG_SOURCE_MAX_BYTES + 1));
    const fourth = run([`--curation=${bigCuration}`, `--out=${join(dir, 'o4')}`]);
    expect(fourth.status).toBe(1);
    expect(errorsOf(fourth.stderr)).toStrictEqual([
      { kind: 'source-too-large', file: 'flags/big.png', what: 'bytes', cap: FLAG_SOURCE_MAX_BYTES, found: FLAG_SOURCE_MAX_BYTES + 1 },
    ]);
    for (const name of ['o1', 'o2', 'o3', 'o4']) expect(existsSync(join(dir, name)), name).toBe(false);
  });
});
