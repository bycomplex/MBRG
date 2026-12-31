// The daily off-site backup of the server: what it does when R2, the disk, the data or the server itself misbehave. A local
// fake S3 stands for R2; the store and the volume are real files.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LogEvent } from '../src/http/log';
import { BACKUP_EVERY_MS, BACKUP_RETRY_MS, BACKUP_START_DELAY_MS } from '../src/service/backup';
import { openStore } from '../src/store/sqlite';
import { StoreError, type Store } from '../src/store/store';
import { addUserMap, idsOf, put, removeUserMap, textOf, versionFolder, withRig } from './helpers/backup-kit';
import { withRawDb } from './helpers/db-scan';
import { START_MS } from './helpers/service-harness';

const events = (logs: readonly LogEvent[]): string[] => logs.map((e) => e.event);
const failures = (logs: readonly LogEvent[]) => logs.filter((e) => e.event === 'backup-failed');
const state = (dataDir: string): string => join(dataDir, 'backup', 'state.json');
const versionIds = (file: string): string[] => withRawDb(file, (db) => db.prepare('SELECT id FROM user_map_versions ORDER BY id').all().map((r) => String(r.id)));
const accountNames = (file: string): string[] => withRawDb(file, (db) => db.prepare('SELECT name FROM accounts ORDER BY discord_id').all().map((r) => String(r.name)));
const rename = (store: Store, name: string): void => store.transaction(() => store.putAccount({ discordId: '123456789012345678', name, avatar: null }, START_MS));

describe('a complete backup', () => {
  it('uploads the database, the imported maps and the private maps encrypted, pings once and keeps one snapshot on the volume', async () => {
    await withRig(async (rig) => {
      put(join(rig.dataDir, 'user-maps', 'staging', '0'.repeat(32)), 'an upload in flight');
      await rig.service.run();
      expect(rig.s3.objects).toHaveLength(1);
      const [object] = rig.s3.objects;
      expect(object!.path).toMatch(/^\/mbrg-backups\/mbrg\/\d{8}T\d{6}Z-[0-9a-f]{16}\.mbrgbak$/);
      expect(object!.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=FAKEACCESSKEY0123456789\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
      // Encrypted before it left: neither the database header nor any file's text is readable.
      expect(object!.bytes.includes('SQLite format 3')).toBe(false);
      expect(object!.bytes.includes('"imported":true')).toBe(false);
      expect(rig.s3.pings()).toBe(1);
      expect(events(rig.logs)).toStrictEqual(['backup-done']);
      expect(accountNames(rig.latest())).toStrictEqual(['Ana']);
      const out = await rig.restore();
      expect(out.missing).toStrictEqual([]);
      expect(out.files).toBe(1 + 2 + 3);
      expect(textOf(join(out.dir, 'maps', 'spain-municipios', 'map.json'))).toBe('{"imported":true}');
      expect(textOf(join(versionFolder(out.dir, 1), 'map.json'))).toBe('map 1 map.json');
      expect(existsSync(join(out.dir, 'user-maps', 'staging'))).toBe(false);
      expect(versionIds(join(out.dir, 'mbrg.sqlite'))).toStrictEqual([idsOf(1).versionId]);
    });
  });

  it('every backup has its own dated name: an earlier object is never overwritten', async () => {
    await withRig(async (rig) => {
      await rig.service.run();
      await rig.service.run();
      expect(new Set(rig.s3.objects.map((o) => o.path)).size).toBe(2);
    });
  });
});

describe('R2 misbehaves: the backup is not counted as done, no ping is sent and it is retried', () => {
  const unfinished = async (mode: 'refuse' | 'cut' | 'stall' | 'silent' | 'bad-etag', code: string): Promise<void> => {
    await withRig(async (rig) => {
      rig.s3.mode = mode;
      const service = rig.make({ stallMs: 300 });
      await service.run();
      expect(rig.s3.pings()).toBe(0);
      expect(existsSync(state(rig.dataDir))).toBe(false);
      expect(failures(rig.logs)).toMatchObject([{ event: 'backup-failed', stage: 'upload', error: { name: 'UploadError', code } }]);
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_RETRY_MS[0]!]);
      // It comes back: the retry uploads and pings.
      rig.s3.mode = 'ok';
      rig.clock.set(START_MS + BACKUP_RETRY_MS[0]!);
      const before = rig.s3.objects.length;
      await service.run();
      expect(rig.s3.objects.length).toBe(before + 1);
      expect(rig.s3.pings()).toBe(1);
    });
  };

  it('it refuses (403)', () => unfinished('refuse', 'REFUSED'));
  it('it cuts the connection halfway', () => unfinished('cut', 'UNREACHABLE'), 30_000);
  it('it stops reading the body', () => unfinished('stall', 'STALLED'), 30_000);
  it('it takes the whole body and never answers', () => unfinished('silent', 'STALLED'), 30_000);
  it('it answers 200 with a checksum that is not the one of the bytes sent', () => unfinished('bad-etag', 'CHECKSUM'));

  it('it is down', async () => {
    await withRig(async (rig) => {
      await rig.s3.close();
      await rig.service.run();
      expect(failures(rig.logs)).toMatchObject([{ stage: 'upload', error: { code: 'UNREACHABLE' } }]);
      expect(existsSync(state(rig.dataDir))).toBe(false);
      // The verified snapshot is on the volume even so.
      expect(accountNames(rig.latest())).toStrictEqual(['Ana']);
    });
  });

  it('a slow one that keeps reading is not cut', async () => {
    await withRig(async (rig) => {
      rig.s3.mode = 'slow';
      await rig.make({ stallMs: 1_000 }).run();
      expect(events(rig.logs)).toStrictEqual(['backup-done']);
    });
  }, 30_000);

  it('the waits between retries grow and then stay', async () => {
    await withRig(async (rig) => {
      rig.s3.mode = 'refuse';
      const waits: number[] = [];
      for (let i = 0; i < BACKUP_RETRY_MS.length + 1; i++) {
        await rig.service.run();
        const [next] = rig.scheduler.pending();
        waits.push(next! - rig.clock.now());
        rig.clock.set(next!);
      }
      expect(waits).toStrictEqual([...BACKUP_RETRY_MS, BACKUP_RETRY_MS.at(-1)]);
    });
  });

  it('a failed ping is logged and the backup still counts', async () => {
    await withRig(async (rig) => {
      rig.s3.pingStatus = 500;
      await rig.service.run();
      expect(events(rig.logs)).toStrictEqual(['backup-done', 'backup-ping-failed']);
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_EVERY_MS]);
    });
  });

  it('no log line holds the endpoint, a key, the bucket, the ping address, a path or an id', async () => {
    await withRig(async (rig) => {
      rig.s3.mode = 'refuse';
      await rig.service.run();
      rig.s3.mode = 'ok';
      rig.s3.pingStatus = 500;
      await rig.service.run();
      const text = JSON.stringify(rig.logs);
      for (const secret of [rig.s3.endpoint, '127.0.0.1', 'FAKEACCESSKEY', 'fake/secret', 'mbrg-backups', 'check-uuid', rig.root, idsOf(1).mapId, idsOf(1).versionId, '.mbrgbak']) {
        expect(text, secret).not.toContain(secret);
      }
    });
  });
});

describe('the data changes while a backup runs', () => {
  it('writes and a new private map during the upload succeed and leave the backup consistent', async () => {
    await withRig(async (rig) => {
      rig.s3.onPut = () => {
        rig.s3.onPut = undefined;
        addUserMap(rig.store, rig.dataDir, 2);
        rename(rig.store, 'Bea');
      };
      await rig.service.run();
      expect(events(rig.logs)).toStrictEqual(['backup-done']);
      const out = await rig.restore();
      expect(accountNames(join(out.dir, 'mbrg.sqlite'))).toStrictEqual(['Ana']);
      expect(versionIds(join(out.dir, 'mbrg.sqlite'))).toStrictEqual([idsOf(1).versionId]);
      expect(existsSync(versionFolder(out.dir, 2))).toBe(false);
      expect(rig.store.getAccount('123456789012345678')?.name).toBe('Bea');
    });
  });

  it('a private map deleted during the upload: the backup starts again from a new snapshot and ends complete', async () => {
    await withRig(async (rig) => {
      addUserMap(rig.store, rig.dataDir, 2, 'x'.repeat(4_000_000));
      rig.s3.onPut = () => {
        rig.s3.onPut = undefined;
        removeUserMap(rig.store, rig.dataDir, 2);
      };
      await rig.service.run();
      expect(events(rig.logs)).toStrictEqual(['backup-done']);
      expect(rig.s3.pings()).toBe(1);
      const out = await rig.restore();
      expect(out.missing).toStrictEqual([]);
      expect(versionIds(join(out.dir, 'mbrg.sqlite'))).toStrictEqual([idsOf(1).versionId]);
    });
  });

  it('a private map deleted between the snapshot and the reading of the files is not missed either', async () => {
    await withRig(async (rig) => {
      addUserMap(rig.store, rig.dataDir, 2);
      let deleted = false;
      const store: Store = {
        ...rig.store,
        async snapshot(path, aborted) {
          await rig.store.snapshot(path, aborted);
          if (deleted) return;
          deleted = true;
          removeUserMap(rig.store, rig.dataDir, 2);
        },
      };
      await rig.make({ store }).run();
      expect(events(rig.logs)).toStrictEqual(['backup-done']);
      expect(rig.s3.objects).toHaveLength(1);
      expect((await rig.restore()).missing).toStrictEqual([]);
    });
  });

  it('a version the database names without its files: the rest is uploaded, no ping, and it says so', async () => {
    await withRig(async (rig) => {
      rmSync(join(versionFolder(rig.dataDir, 1), 'ids.png'));
      await rig.service.run();
      expect(rig.s3.pings()).toBe(0);
      expect(rig.logs).toMatchObject([{ event: 'backup-incomplete', missing: 1 }]);
      expect((await rig.restore()).missing).toStrictEqual([idsOf(1).versionId]);
      // Once a day, not every few minutes: the objects cannot be deleted for 30 days.
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_EVERY_MS]);
    });
  });
});

describe('the disk or the copy fails: the game goes on and the previous copy stays', () => {
  const full = (): never => {
    throw new StoreError('store-failure', 'storage failure', { cause: Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }), sqliteCode: 13 });
  };

  it('the disk is full while copying', async () => {
    await withRig(async (rig) => {
      await rig.service.run();
      rename(rig.store, 'Bea');
      const store: Store = { ...rig.store, snapshot: async (path) => (writeFileSync(path, 'half a copy'), full()) };
      await rig.make({ store }).run();
      expect(failures(rig.logs)).toMatchObject([{ stage: 'snapshot', error: { sqlite: 13 } }]);
      expect(rig.s3.objects).toHaveLength(1);
      expect(rig.s3.pings()).toBe(1);
      expect(accountNames(rig.latest())).toStrictEqual(['Ana']);
      expect(existsSync(join(rig.dataDir, 'backup', 'snapshot.tmp'))).toBe(false);
      rename(rig.store, 'Cris');
      expect(rig.store.getAccount('123456789012345678')?.name).toBe('Cris');
    });
  });

  it('the backup folder cannot be written', async () => {
    await withRig(async (rig) => {
      writeFileSync(join(rig.dataDir, 'backup'), 'a file where the folder goes');
      await rig.service.run();
      expect(failures(rig.logs)).toMatchObject([{ stage: 'snapshot' }]);
      expect(rig.s3.puts()).toBe(0);
      rename(rig.store, 'Bea');
    });
  });

  it('a corrupt snapshot is never uploaded and does not replace the good one', async () => {
    await withRig(async (rig) => {
      await rig.service.run();
      const store: Store = { ...rig.store, snapshot: async (path) => writeFileSync(path, Buffer.alloc(8192, 1)) };
      await rig.make({ store }).run();
      expect(failures(rig.logs)).toMatchObject([{ stage: 'verify' }]);
      expect(rig.s3.objects).toHaveLength(1);
      expect(accountNames(rig.latest())).toStrictEqual(['Ana']);
    });
  });

  it('a stale snapshot left by an earlier run is never taken for a new one', async () => {
    await withRig(async (rig) => {
      mkdirSync(join(rig.dataDir, 'backup'));
      await rig.store.snapshot(join(rig.dataDir, 'backup', 'snapshot.tmp'));
      // A copy that reports success and writes nothing.
      const store: Store = { ...rig.store, snapshot: async () => undefined };
      await rig.make({ store }).run();
      expect(failures(rig.logs)).toMatchObject([{ stage: 'verify' }]);
      expect(rig.s3.puts()).toBe(0);
      expect(existsSync(rig.latest())).toBe(false);
    });
  });
});

describe('once a day, across restarts and shutdowns', () => {
  it('a new server backs up soon after it starts, then every 24 hours', async () => {
    await withRig(async (rig) => {
      rig.service.start();
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_START_DELAY_MS]);
      expect(rig.s3.puts()).toBe(0);
      await rig.service.run();
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_EVERY_MS]);
    });
  });

  it('a restart takes no extra backup, and an overdue one runs soon after start', async () => {
    await withRig(async (rig) => {
      await rig.service.run();
      await rig.service.stop();
      rig.clock.set(START_MS + 3_600_000);
      const early = rig.make();
      early.start();
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_EVERY_MS]);
      await early.stop();
      expect(rig.scheduler.pending()).toStrictEqual([]);
      rig.clock.set(START_MS + 3 * BACKUP_EVERY_MS);
      rig.make().start();
      expect(rig.scheduler.pending()).toStrictEqual([rig.clock.now() + BACKUP_START_DELAY_MS]);
    });
  });

  it('a damaged or future-dated record of the last backup counts as none', async () => {
    await withRig(async (rig) => {
      for (const text of ['{half', JSON.stringify({ lastMs: START_MS + 10 * BACKUP_EVERY_MS })]) {
        put(state(rig.dataDir), text);
        const service = rig.make();
        service.start();
        expect(rig.scheduler.pending(), text).toStrictEqual([START_MS + BACKUP_START_DELAY_MS]);
        await service.stop();
      }
    });
  });

  it('the scheduler wake-up runs the backup', async () => {
    await withRig(async (rig) => {
      rig.service.start();
      rig.scheduler.runTo(START_MS + BACKUP_START_DELAY_MS);
      await expect.poll(() => rig.s3.pings(), { timeout: 10_000 }).toBe(1);
    });
  });

  it('a shutdown during the upload stops it: no ping, nothing counted, and the next start runs it again', async () => {
    await withRig(async (rig) => {
      let arrived: () => void = () => undefined;
      const put = new Promise<void>((resolve) => (arrived = resolve));
      rig.s3.mode = 'silent';
      rig.s3.onPut = () => arrived();
      const running = rig.service.run();
      await put;
      await rig.service.stop();
      await running;
      expect(rig.s3.pings()).toBe(0);
      expect(existsSync(state(rig.dataDir))).toBe(false);
      expect(rig.logs).toStrictEqual([]);
      expect(rig.scheduler.pending()).toStrictEqual([]);
      rig.s3.mode = 'ok';
      rig.make().start();
      expect(rig.scheduler.pending()).toStrictEqual([START_MS + BACKUP_START_DELAY_MS]);
    });
  });

  it('a shutdown during the copy: the store closes once the copy has stopped, and the database opens again', async () => {
    await withRig(async (rig) => {
      rig.store.transaction(() => {
        for (let i = 0; i < 20_000; i++) rig.store.putAccount({ discordId: String(200000000000000000n + BigInt(i)), name: `n${i}`, avatar: 'a'.repeat(32) }, START_MS);
      });
      const own = rig.service.run();
      const stopped = rig.service.stop();
      rig.store.close();
      await Promise.all([own, stopped]);
      expect(rig.s3.puts()).toBe(0);
      expect(rig.logs).toStrictEqual([]);
      const again = openStore(rig.databasePath);
      expect(again.getAccount('123456789012345678')?.name).toBe('Ana');
      again.close();
    });
  });

  it('a snapshot left by a server killed mid-backup is replaced by the next one', async () => {
    await withRig(async (rig) => {
      put(join(rig.dataDir, 'backup', 'snapshot.tmp'), 'half a copy');
      await rig.service.run();
      expect(events(rig.logs)).toStrictEqual(['backup-done']);
      expect(existsSync(join(rig.dataDir, 'backup', 'snapshot.tmp'))).toBe(false);
    });
  });
});
