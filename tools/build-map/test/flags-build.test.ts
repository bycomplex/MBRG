import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkFlagAtlasHeader, checkPresentation, type FlagsDescriptor, type PresentationData } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runBuild } from '../src/cli/build';
import { buildInMemory } from '../src/core/build';
import type { BuildFiles, BuildInputs, InputName, PackageArtifact } from '../src/core/types';
import { realFs, type FsOps } from '../src/io/fs-ops';
import { pngCodec, pngRgbaCodec } from '../src/io/png-codec';
import { writePackage } from '../src/io/write-package';
import { inputTexts, miniInputs } from './helpers/fixtures';

// Spec 050 T10: optional flag mapping in the map builder, its presentation output, atomic flags.png writing and CLI reading.

const solid = (r: number, g: number, b: number): Uint8Array => {
  const rgba = new Uint8Array(64 * 42 * 4);
  for (let i = 0; i < 64 * 42; i++) rgba.set([r, g, b, 255], i * 4);
  return pngRgbaCodec.encode(64, 42, rgba);
};
const RED = solid(255, 0, 0);
const GREEN = solid(0, 255, 0);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="42"></svg>');

function withFlags(mapping: Record<string, string>, sources: readonly { key: string; bytes: Uint8Array }[]): BuildInputs {
  return { ...miniInputs(), flags: { mapping, sources } };
}

function presentationOf(bytes: Uint8Array): PresentationData & { flags?: FlagsDescriptor } {
  return JSON.parse(new TextDecoder().decode(bytes)) as PresentationData & { flags?: FlagsDescriptor };
}

describe('FR-909 FR-912 builder flag mapping', () => {
  it('FR-909 packs the mapped flags, emits flags + per-faction slots and leaves unflagged factions without flag', () => {
    const outcome = buildInMemory(withFlags({ AAA: 'red', BBB: 'green' }, [{ key: 'red', bytes: RED }, { key: 'green', bytes: GREEN }]), pngCodec);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    expect(outcome.files.flags).toBeDefined();
    const presentation = presentationOf(outcome.files.presentation);
    expect(presentation.factions).toStrictEqual([
      { id: 1, name: 'Alfa', flag: 0 },
      { id: 2, name: 'Breta\u00f1a', flag: 1 },
      { id: 3, name: 'Cielo' },
    ]);
    expect(presentation.flags).toMatchObject({ file: 'flags.png', width: 64, height: 42, columns: 2, count: 2 });
    expect(checkFlagAtlasHeader(outcome.files.flags!, presentation.flags!).ok).toBe(true);
    expect(checkPresentation(outcome.map, presentation).ok).toBe(true);
    const decoded = pngRgbaCodec.decode(outcome.files.flags!);
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect(Array.from(decoded.value.rgba.subarray(0, 4))).toStrictEqual([255, 0, 0, 255]);
    expect(Array.from(decoded.value.rgba.subarray(64 * 4, 64 * 4 + 4))).toStrictEqual([0, 255, 0, 255]);
  });

  it('FR-902 two factions mapped to the same flag key share one atlas slot', () => {
    const outcome = buildInMemory(withFlags({ AAA: 'red', BBB: 'red' }, [{ key: 'red', bytes: RED }]), pngCodec);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    const presentation = presentationOf(outcome.files.presentation);
    expect(presentation.flags).toMatchObject({ columns: 1, count: 1 });
    expect(presentation.factions.map((f) => f.flag)).toStrictEqual([0, 0, undefined]);
  });

  it('FR-903 a build without flags stays byte-identical and has no flags file or presentation flags field', () => {
    const outcome = buildInMemory(miniInputs(), pngCodec);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    expect(outcome.files.flags).toBeUndefined();
    const presentation = presentationOf(outcome.files.presentation);
    expect(presentation.flags).toBeUndefined();
    expect(presentation.factions.every((f) => f.flag === undefined)).toBe(true);
  });

  it('FR-912 building twice with the same flags gives identical atlas bytes and presentation', () => {
    const inputs = withFlags({ AAA: 'red', BBB: 'green' }, [{ key: 'green', bytes: GREEN }, { key: 'red', bytes: RED }]);
    const a = buildInMemory(inputs, pngCodec);
    const b = buildInMemory(withFlags({ BBB: 'green', AAA: 'red' }, [{ key: 'red', bytes: RED }, { key: 'green', bytes: GREEN }]), pngCodec);
    if (!a.ok || !b.ok) throw new Error('builds must succeed');
    expect(a.files.flags).toStrictEqual(b.files.flags);
    expect(a.files.presentation).toStrictEqual(b.files.presentation);
  });

  it('FR-909 invalid mappings, missing sources, SVG, oversized files and a codec without RGBA are invalid-input', () => {
    const failure = (inputs: BuildInputs, codec = pngCodec): string[] => {
      const outcome = buildInMemory(inputs, codec);
      if (outcome.ok) throw new Error('the build should fail');
      return outcome.errors.map((e) => `${e.kind}:${'reason' in e ? e.reason : ''}`);
    };
    expect(failure(withFlags({ ZZZ: 'red' }, [{ key: 'red', bytes: RED }]))).toStrictEqual(['invalid-input:flags: unknown faction ZZZ']);
    expect(failure(withFlags({ AAA: 'red' }, []))).toStrictEqual(['invalid-input:flags: missing source red']);
    expect(failure(withFlags({ AAA: 'red' }, [{ key: 'red', bytes: SVG }]))).toStrictEqual(['invalid-input:flags: flag-bad-format red']);
    expect(failure(withFlags({ AAA: 'red' }, [{ key: 'red', bytes: new Uint8Array(2_097_153) }]))).toStrictEqual(['invalid-input:flags: flag-too-large red']);
    expect(failure(withFlags({ AAA: 'red' }, [{ key: 'red', bytes: RED }]), { ...pngCodec, rgba: undefined })).toStrictEqual(['invalid-input:flags: codec has no rgba support']);
  });
});

describe('FR-909 FR-912 builder CLI flags.json and atomic writePackage', () => {
  let root: string;
  const dataRel = join('tools', 'build-map', 'data', 'world-flags');
  const dataDir = (): string => join(root, dataRel);
  const outDir = (): string => join(root, 'maps', 'out');
  const INPUT_FILES: Record<InputName, string> = {
    provinces: 'natural-earth/provinces.json',
    countries: 'natural-earth/countries.json',
    otherLand: 'natural-earth/other-land.json',
    meta: 'natural-earth/source-meta.json',
    grouping: 'dev-map/grouping.json',
    seeds: 'dev-map/sea-seeds.json',
    params: 'dev-map/params.json',
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mbrg-flags-build-'));
    const texts = inputTexts(miniInputs());
    for (const name of Object.keys(INPUT_FILES) as InputName[]) {
      const file = join(dataDir(), INPUT_FILES[name]);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, texts[name]);
    }
    mkdirSync(join(root, 'tools', 'build-map', 'data', 'flags'), { recursive: true });
    writeFileSync(join(root, 'tools', 'build-map', 'data', 'flags', 'red.png'), RED);
    writeFileSync(join(root, 'tools', 'build-map', 'data', 'flags', 'green.png'), GREEN);
    writeFileSync(join(dataDir(), 'flags.json'), JSON.stringify({ AAA: 'red', BBB: 'green' }));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function run(args: string[], fs: FsOps = realFs): { status: number; stderr: string; stdout: string } {
    let stderr = '';
    let stdout = '';
    const status = runBuild(args, { fs, codec: pngCodec, root, stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) });
    return { status, stderr, stdout };
  }

  it('FR-909 reads flags.json and the catalogue, writes flags.png with the three core files', () => {
    const r = run([`--data=${dataRel}`, '--out=maps/out']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(readdirSync(outDir()).sort()).toStrictEqual(['flags.png', 'ids.png', 'map.json', 'presentation.json']);
    const presentation = presentationOf(new Uint8Array(readFileSync(join(outDir(), 'presentation.json'))));
    expect(presentation.factions.map((f) => f.flag)).toStrictEqual([0, 1, undefined]);
    const atlas = new Uint8Array(readFileSync(join(outDir(), 'flags.png')));
    expect(checkFlagAtlasHeader(atlas, presentation.flags!).ok).toBe(true);
    // A second run into another folder is byte-identical.
    const r2 = run([`--data=${dataRel}`, '--out=maps/out2']);
    expect(r2.status).toBe(0);
    for (const name of ['flags.png', 'ids.png', 'map.json', 'presentation.json']) {
      expect(readFileSync(join(root, 'maps', 'out2', name)).equals(readFileSync(join(outDir(), name))), name).toBe(true);
    }
  });

  it('FR-903 an absent or empty flags.json keeps the three-file package', () => {
    rmSync(join(dataDir(), 'flags.json'));
    expect(run([`--data=${dataRel}`, '--out=maps/out']).status).toBe(0);
    expect(readdirSync(outDir()).sort()).toStrictEqual(['ids.png', 'map.json', 'presentation.json']);
    writeFileSync(join(dataDir(), 'flags.json'), '{}');
    expect(run([`--data=${dataRel}`, '--out=maps/out2']).status).toBe(0);
    expect(readdirSync(join(root, 'maps', 'out2')).sort()).toStrictEqual(['ids.png', 'map.json', 'presentation.json']);
  });

  it('FR-909 bad flags.json, missing catalogue file or too-large source fail as invalid-input before writing', () => {
    writeFileSync(join(dataDir(), 'flags.json'), '{bad');
    expect(run([`--data=${dataRel}`, '--out=maps/out'])).toMatchObject({ status: 1, stderr: expect.stringContaining('flags: flags.json is not valid JSON') });
    expect(existsSync(join(root, 'maps'))).toBe(false);
    writeFileSync(join(dataDir(), 'flags.json'), JSON.stringify({ AAA: 'red', BBB: '../escape' }));
    expect(run([`--data=${dataRel}`, '--out=maps/out'])).toMatchObject({ status: 1, stderr: expect.stringContaining('flags: invalid flag key') });
    writeFileSync(join(dataDir(), 'flags.json'), JSON.stringify({ AAA: 'missing' }));
    expect(run([`--data=${dataRel}`, '--out=maps/out'])).toMatchObject({ status: 1, stderr: expect.stringContaining('flags: missing source missing') });
    writeFileSync(join(root, 'tools', 'build-map', 'data', 'flags', 'green.png'), new Uint8Array(2_097_153));
    writeFileSync(join(dataDir(), 'flags.json'), JSON.stringify({ AAA: 'green' }));
    expect(run([`--data=${dataRel}`, '--out=maps/out'])).toMatchObject({ status: 1, stderr: expect.stringContaining('flags: source too large green') });
    expect(existsSync(join(root, 'maps'))).toBe(false);
  });

  it('FR-912 writePackage writes flags.png as the fourth temporary file and renames it last', () => {
    const built = buildInMemory(withFlags({ AAA: 'red' }, [{ key: 'red', bytes: RED }]), pngCodec);
    if (!built.ok) throw new Error('build must succeed');
    const calls: string[] = [];
    const fs: FsOps = {
      ...realFs,
      writeFile: (path, bytes) => {
        calls.push(`write ${path}`);
        realFs.writeFile(path, bytes);
      },
      rename: (from, to) => {
        calls.push(`rename ${from} -> ${to}`);
        realFs.rename(from, to);
      },
    };
    expect(writePackage(outDir(), built.files, fs)).toStrictEqual({ ok: true, value: undefined });
    expect(readdirSync(outDir()).sort()).toStrictEqual(['flags.png', 'ids.png', 'map.json', 'presentation.json']);
    expect(calls).toHaveLength(8);
    expect(calls[3]).toContain('flags.png.tmp');
    expect(calls[7]).toContain('flags.png');
    expect(calls[7]).toMatch(/^rename .*flags\.png\.tmp -> .*flags\.png$/);
  });

  it('FR-912 a failed flags write leaves the old core artifacts alone, and a failed last rename is partial-write', () => {
    const built = buildInMemory(withFlags({ AAA: 'red' }, [{ key: 'red', bytes: RED }]), pngCodec);
    if (!built.ok) throw new Error('build must succeed');
    mkdirSync(outDir(), { recursive: true });
    for (const name of ['map.json', 'presentation.json', 'ids.png']) writeFileSync(join(outDir(), name), `old ${name}`);
    let writes = 0;
    const failingWrite: FsOps = {
      ...realFs,
      writeFile: (path, bytes) => {
        writes++;
        if (writes === 4) throw new Error('disk full');
        realFs.writeFile(path, bytes);
      },
    };
    expect(writePackage(outDir(), built.files, failingWrite)).toStrictEqual({ ok: false, errors: [{ kind: 'write-failed', artifact: 'flags' as PackageArtifact }] });
    for (const name of ['map.json', 'presentation.json', 'ids.png']) expect(readFileSync(join(outDir(), name), 'utf8')).toBe(`old ${name}`);
    expect(readdirSync(outDir()).sort()).toStrictEqual(['ids.png', 'map.json', 'presentation.json']);
    let renames = 0;
    const failingRename: FsOps = {
      ...realFs,
      rename: (from, to) => {
        renames++;
        if (renames === 4) throw new Error('locked');
        realFs.rename(from, to);
      },
    };
    const outcome: { ok: boolean; errors?: unknown[] } = writePackage(outDir(), { ...built.files } as BuildFiles, failingRename);
    expect(outcome).toStrictEqual({ ok: false, errors: [{ kind: 'partial-write', replaced: ['map', 'presentation', 'image'], notReplaced: ['flags'] }] });
    expect(readdirSync(outDir()).some((name) => name.endsWith('.tmp'))).toBe(false);
  });
});
