import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATLAS, pngOf, writeFlaggedPackage } from './helpers/flag-fixtures';
import { withTempDir } from './helpers/service-harness';

// Spec 050 M1 review: the atlas is looked at (`statSync`) before it is read, so a directory or a file past 2 MiB never reaches
// memory. `node:fs` is wrapped to record the paths read; the wrapper is a pass-through.

const reads: string[] = [];
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    readFileSync: ((path: unknown, ...rest: unknown[]) => {
      reads.push(String(path));
      return (real.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
    }) as typeof real.readFileSync,
  };
});

const { createMapCatalog } = await import('../src/service/maps');

afterEach(() => {
  reads.length = 0;
});

const atlasReads = (): string[] => reads.filter((p) => /flags\.(png|webp)$/.test(p));

describe('FR-907 the atlas is looked at before it is read', () => {
  it('FR-907 a file over 2 MiB is refused without being read', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'big', { atlas: Buffer.concat([pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight), Buffer.alloc(2_097_152)]) });
      const catalog = createMapCatalog({ big: folder });
      expect(catalog.load('big')).toStrictEqual({ map: null, digest: '' });
      expect(catalog.flagAtlas?.('big', 'flags.png')).toBe('unreadable');
      expect(atlasReads()).toStrictEqual([]);
    });
  });

  it('FR-907 a file of exactly 2 MiB is still read (the limit is inclusive)', () => {
    withTempDir((dir) => {
      const head = pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight);
      const atlas = Buffer.concat([head, Buffer.alloc(2_097_152 - head.length)]);
      const { folder } = writeFlaggedPackage(dir, 'edge', { atlas });
      expect(createMapCatalog({ edge: folder }).load('edge')?.map).not.toBeNull();
      expect(atlasReads().length).toBeGreaterThan(0);
    });
  });

  it('FR-907 a directory named like the atlas is refused without being read', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'dir', { omitAtlas: true });
      mkdirSync(join(folder, 'flags.png'));
      writeFileSync(join(folder, 'flags.png', 'x'), 'x');
      expect(createMapCatalog({ dir: folder }).load('dir')).toStrictEqual({ map: null, digest: '' });
      expect(atlasReads()).toStrictEqual([]);
      rmSync(join(folder, 'flags.png'), { recursive: true });
    });
  });
});
