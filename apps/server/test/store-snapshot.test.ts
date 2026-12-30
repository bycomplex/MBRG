// The online copy of the database on the server's own exclusive connection (`node:sqlite` backup()): it includes what is
// written while it runs, the server keeps writing, and closing the store during it is safe.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openStore } from '../src/store/sqlite';
import type { Store } from '../src/store/store';
import { verifySnapshot } from '../src/store/verify';
import { withRawDb } from './helpers/db-scan';
import { codeOf } from './helpers/store-temp';

const id = (i: number): string => String(200000000000000000n + BigInt(i));
const add = (store: Store, i: number): void => store.transaction(() => store.putAccount({ discordId: id(i), name: `n${i}`, avatar: 'a'.repeat(32) }, 1));
const count = (file: string): number => withRawDb(file, (db) => Number(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n));

const ROWS = 20_000;

const withStoreFile = async (body: (store: Store, dir: string) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrg-snapshot-'));
  const store = openStore(join(dir, 'mbrg.sqlite'));
  try {
    store.transaction(() => {
      for (let i = 0; i < ROWS; i++) store.putAccount({ discordId: id(i), name: `n${i}`, avatar: 'a'.repeat(32) }, 1);
    });
    await body(store, dir);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
};

describe('Store.snapshot', () => {
  it('copies while the same connection keeps writing, and the copy passes its check', async () => {
    await withStoreFile(async (store, dir) => {
      const copy = join(dir, 'copy.sqlite');
      let written = 0;
      let done = false;
      const running = store.snapshot(copy).then(() => (done = true));
      while (!done) {
        add(store, ROWS + written);
        written += 1;
        await new Promise((resolve) => setImmediate(resolve));
      }
      await running;
      expect(written).toBeGreaterThan(3);
      // Every write that committed before the copy ended is in it (the last ones may land after its last step).
      expect(count(copy)).toBeGreaterThanOrEqual(ROWS);
      expect(count(copy)).toBeLessThanOrEqual(ROWS + written);
      const contents = await verifySnapshot(copy);
      expect(contents).toStrictEqual({ userVersion: 8, versions: [] });
      // One file: no write-ahead log beside it.
      expect(existsSync(`${copy}-wal`)).toBe(false);
    });
  });

  it('a transaction that rolls back during the copy leaves nothing in it', async () => {
    await withStoreFile(async (store, dir) => {
      const copy = join(dir, 'copy.sqlite');
      const running = store.snapshot(copy);
      await new Promise((resolve) => setImmediate(resolve));
      expect(() =>
        store.transaction(() => {
          for (let i = 0; i < 500; i++) store.putAccount({ discordId: id(ROWS + i), name: 'gone', avatar: null }, 1);
          throw new RangeError('rolled back');
        }),
      ).toThrow('rolled back');
      await running;
      expect(count(copy)).toBe(ROWS);
    });
  });

  it('started inside a write transaction, it waits for a moment outside one instead of reporting an empty copy', async () => {
    await withStoreFile(async (store, dir) => {
      const copy = join(dir, 'copy.sqlite');
      let running: Promise<void> = Promise.resolve();
      store.transaction(() => {
        running = store.snapshot(copy);
        store.putAccount({ discordId: id(ROWS), name: 'late', avatar: null }, 1);
        const until = Date.now() + 100;
        while (Date.now() < until);
      });
      await running;
      expect(count(copy)).toBe(ROWS + 1);
    });
  });

  it('can be aborted', async () => {
    await withStoreFile(async (store, dir) => {
      await expect(store.snapshot(join(dir, 'copy.sqlite'), () => true)).rejects.toThrow();
      add(store, ROWS);
    });
  });

  it('closing the store during a copy stops it and then releases the database', async () => {
    await withStoreFile(async (store, dir) => {
      const running = store.snapshot(join(dir, 'copy.sqlite'));
      store.close();
      await expect(running).rejects.toThrow();
      const again = openStore(join(dir, 'mbrg.sqlite'));
      expect(again.getAccount(id(0))?.name).toBe('n0');
      again.close();
      expect(codeOf(() => store.getAccount(id(0)))).toBe('store-failure');
    });
  });

  it('a closed store cannot be copied', async () => {
    await withStoreFile(async (store, dir) => {
      store.close();
      await expect(store.snapshot(join(dir, 'copy.sqlite'))).rejects.toMatchObject({ code: 'store-failure' });
    });
  });

  it('verifySnapshot refuses a file that is not a database, a damaged one and a missing one', async () => {
    await withStoreFile(async (store, dir) => {
      const copy = join(dir, 'copy.sqlite');
      await store.snapshot(copy);
      const { readFileSync, writeFileSync } = await import('node:fs');
      const bytes = readFileSync(copy);
      bytes.fill(0xff, 4096 * 3, 4096 * 6);
      writeFileSync(copy, bytes);
      await expect(verifySnapshot(copy)).rejects.toMatchObject({ code: 'store-failure' });
      writeFileSync(copy, Buffer.alloc(8192, 1));
      await expect(verifySnapshot(copy)).rejects.toMatchObject({ code: 'store-failure' });
      await expect(verifySnapshot(join(dir, 'missing.sqlite'))).rejects.toMatchObject({ code: 'store-failure' });
      expect(existsSync(join(dir, 'missing.sqlite'))).toBe(false);
    });
  });
});
