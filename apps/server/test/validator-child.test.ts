import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { createMapCatalog, mapForStep } from '../src/service/maps';
import { createPackageValidator } from '../src/service/package-validator';
import type { ValidationJob } from '../src/service/package-validator';
import { runJob } from '../src/service/validator-child';
import { bytesOf, frameOf, gridPackage } from './helpers/user-map-kit';

// Spec 052 T1.5 (FR-964, FR-965, NFR-279): the REAL child process, under the repository's own loader, on real files.

const LIMITS = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
const dirs: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrg-validator-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const stage = (dir: string, frame: Uint8Array): ValidationJob => {
  const staged = join(dir, 'upload.bin');
  writeFileSync(staged, frame);
  return { staged, outDir: join(dir, 'out'), limits: LIMITS };
};

describe('spec 052 T1.5 the child writes only what passed', () => {
  it('FR-964 a good package: the three files are written byte-identical, nothing else, and the digest is the catalogue\'s', async () => {
    const pkg = gridPackage({ cols: 4, rows: 3, cell: 8 });
    const dir = scratch();
    const job = stage(dir, frameOf(pkg, 'Grid'));
    const reply = await runJob(job);
    expect(reply).toMatchObject({ ok: true, name: 'Grid', territories: 12, factions: 2, bytes: pkg.map.length + pkg.ids.length + pkg.presentation.length });
    expect(readdirSync(job.outDir).sort()).toStrictEqual(['ids.png', 'map.json', 'presentation.json']);
    expect(Buffer.from(readFileSync(join(job.outDir, 'ids.png'))).equals(Buffer.from(pkg.ids))).toBe(true);
    expect(Buffer.from(readFileSync(join(job.outDir, 'map.json'))).equals(Buffer.from(pkg.map))).toBe(true);
    // The digest the child reports is the one the map catalogue computes from the folder: a match bound to it will step.
    const catalog = createMapCatalog({ 'u-test': job.outDir });
    const loaded = catalog.load('u-test');
    expect(loaded?.digest).toBe((reply as { digest: string }).digest);
    expect(mapForStep(catalog, 'u-test', loaded?.digest ?? '')).not.toBeNull();
  });

  it('FR-964 a refused package creates no folder and no file', async () => {
    const dir = scratch();
    const pkg = gridPackage({ cols: 2, rows: 2, cell: 4 });
    for (const frame of [frameOf({ ...pkg, map: bytesOf('{') }), frameOf({ ...pkg, ids: bytesOf('png?') }), Uint8Array.from([1, 2, 3]), frameOf(pkg, 'M', [{ name: 'flags.png', bytes: bytesOf('x') }])]) {
      const job = stage(dir, frame);
      expect((await runJob(job)).ok).toBe(false);
      expect(existsSync(job.outDir)).toBe(false);
      expect(readdirSync(dir)).toStrictEqual(['upload.bin']);
    }
  });

  it('FR-964 a folder that already exists is never overwritten or deleted: the job fails and the folder keeps its files', async () => {
    const dir = scratch();
    const job = stage(dir, frameOf(gridPackage({ cols: 2, rows: 2, cell: 4 })));
    mkdirSync(job.outDir);
    writeFileSync(join(job.outDir, 'map.json'), 'precious');
    await expect(runJob(job)).rejects.toThrow();
    expect(readFileSync(join(job.outDir, 'map.json'), 'utf8')).toBe('precious');
  });

  it('FR-965 a staged file past the upload cap is refused without being read', async () => {
    const dir = scratch();
    const job = stage(dir, frameOf(gridPackage({ cols: 2, rows: 2, cell: 4 })));
    expect(await runJob({ ...job, limits: { ...LIMITS, uploadBytes: 100 } })).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['size-mismatch'] });
    expect(existsSync(job.outDir)).toBe(false);
  });
});

describe('spec 052 T1.5 the real process', () => {
  it('FR-964 started with an empty environment under the loader, a good package validates and is written', async () => {
    const dir = scratch();
    const pkg = gridPackage({ cols: 5, rows: 4, cell: 16 });
    const job = stage(dir, frameOf(pkg, 'Real'));
    const validator = createPackageValidator({ heapMb: 384, timeoutMs: 30_000, queue: 4 });
    try {
      const outcome = await validator.validate(job);
      expect(outcome).toMatchObject({ ok: true, name: 'Real', territories: 20 });
      expect(readdirSync(job.outDir).sort()).toStrictEqual(['ids.png', 'map.json', 'presentation.json']);
      const refused = await validator.validate(stage(scratch(), frameOf({ ...pkg, ids: bytesOf('not a png') })));
      expect(refused).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['invalid-png'] });
      const flagged = await validator.validate(stage(scratch(), frameOf(pkg, 'F', [{ name: 'flags.png', bytes: bytesOf('x') }])));
      expect(flagged).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['unknown-file'] });
    } finally {
      await validator.close();
    }
  }, 60_000);

  it('FR-965 a hostile 14 MB map.json under a small heap cap ends the child, not the server: package-too-heavy', async () => {
    const dir = scratch();
    const pkg = gridPackage({ cols: 2, rows: 2, cell: 4 });
    // One territory whose neighbour list holds seven million entries: 8 bytes each once parsed, far over a 48 MB heap.
    const hostile = bytesOf(`{"territories":[{"id":1,"owner":1,"neighbors":[${'1,'.repeat(7_000_000)}1]}]}`);
    const job = stage(dir, frameOf({ ...pkg, map: hostile }));
    const events: string[] = [];
    const watched = createPackageValidator({ heapMb: 48, timeoutMs: 30_000, queue: 4, onEvent: (e) => events.push(e) });
    try {
      const outcome = await watched.validate(job);
      expect(outcome).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['package-too-heavy'] });
      expect(events).toStrictEqual(['validator-out-of-memory']);
      expect(existsSync(job.outDir)).toBe(false);
    } finally {
      await watched.close();
    }
  }, 60_000);

  it('NFR-279 while a 4,096 px package validates the server\'s event loop is never held for 50 ms, and a 10 ms ticker keeps its beat', async () => {
    const dir = scratch();
    // 4,096 x 4,096 pixels, 1,024 territories (32 x 32 cells of 128 px): the largest image the caps allow.
    const pkg = gridPackage({ cols: 32, rows: 32, cell: 128, factions: 8 });
    expect(pkg.side).toStrictEqual({ width: 4096, height: 4096 });
    const job = stage(dir, frameOf(pkg, 'Big'));
    const validator = createPackageValidator({ heapMb: 384, timeoutMs: 30_000, queue: 4 });
    const lag = monitorEventLoopDelay({ resolution: 5 });
    let last = performance.now();
    let worstGap = 0;
    const ticker = setInterval(() => {
      const now = performance.now();
      worstGap = Math.max(worstGap, now - last);
      last = now;
    }, 10);
    try {
      lag.enable();
      last = performance.now();
      const started = performance.now();
      const outcome = await validator.validate(job);
      const seconds = (performance.now() - started) / 1000;
      lag.disable();
      expect(outcome).toMatchObject({ ok: true, territories: 1024 });
      // Measured, not assumed: reported in PROGRESS.md.
      console.info(`validator 4096px 1024 territories: ${seconds.toFixed(2)} s, event loop max delay ${(lag.max / 1e6).toFixed(1)} ms, worst ticker gap ${worstGap.toFixed(1)} ms`);
      expect(lag.max / 1e6).toBeLessThan(50 + 5);
      expect(worstGap).toBeLessThan(10 + 50);
    } finally {
      clearInterval(ticker);
      await validator.close();
    }
  }, 120_000);
});
