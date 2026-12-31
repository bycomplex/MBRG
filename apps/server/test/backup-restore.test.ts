// The way back: backup, restore, and the server opens what came out with the same data.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { restoreBackup } from '../src/service/backup-restore';
import { generateBackupKeys } from '../src/service/backup-format';
import { openStore } from '../src/store/sqlite';
import { idsOf, put, textOf, versionFolder, withRig } from './helpers/backup-kit';
import { dumpRows, withRawDb } from './helpers/db-scan';
import { request } from './helpers/http-client';
import { CHILD_OPERATOR, baseEnv, withMain } from './helpers/main-child';
import { OPERATOR, creationBody, serviceHarness } from './helpers/service-harness';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = join(HERE, '..');
const rows = (file: string): string => withRawDb(file, (db) => dumpRows(db));
const script = (name: string, ...args: string[]): { code: number | null; stdout: string; stderr: string } => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', join('scripts', name), ...args], { cwd: SERVER_DIR, encoding: 'utf8', timeout: 60_000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};

describe('the round trip', () => {
  it('backup, restore, and the server opens the restored folder with the same data', async () => {
    await withRig(async (rig) => {
      const h = serviceHarness({ store: rig.store });
      expect(h.service.create({ credential: OPERATOR, body: creationBody('m-1', { timing: 'manual' }) }).ok).toBe(true);
      await rig.service.run();
      const out = await rig.restore();
      const restored = join(out.dir, 'mbrg.sqlite');
      expect(rows(restored)).toBe(rows(rig.latest()));
      await withMain(baseEnv({ MBRG_DATABASE: restored }), async (child, port) => {
        const reply = await request(port, { path: '/matches' });
        expect((reply.json() as { items: unknown[] }).items).toHaveLength(1);
        const advance = await request(port, { method: 'POST', path: `/matches/${(reply.json() as { items: { matchId: string }[] }).items[0]!.matchId}/advance`, headers: { authorization: `Bearer ${CHILD_OPERATOR}` }, body: { round: 1, step: 'phase-1-close' } });
        expect(advance.status).toBe(200);
        expect(child.stderr()).toBe('');
      });
    });
  }, 60_000);

  it('a database written before this change (schema 7) is migrated, backed up and restored', async () => {
    await withRig(async (rig) => {
      const old = join(rig.root, 'old', 'mbrg.sqlite');
      mkdirSync(dirname(old));
      copyFileSync(join(HERE, 'fixtures', 'v7-database.db'), old);
      const store = openStore(old);
      const service = rig.make({ store, databasePath: old, userMapsDir: join(dirname(old), 'user-maps') });
      await service.run();
      await service.stop();
      store.close();
      expect(rig.logs.map((e) => e.event)).toStrictEqual(['backup-done']);
      const out = await rig.restore();
      const restored = openStore(join(out.dir, 'mbrg.sqlite'));
      expect(restored.listMatches(undefined, 10).length).toBeGreaterThan(0);
      restored.close();
    });
  });

  it('refuses a folder that is not empty and leaves it as it was', async () => {
    await withRig(async (rig) => {
      await rig.service.run();
      const file = join(rig.root, 'object');
      writeFileSync(file, rig.s3.objects[0]!.bytes);
      const target = join(rig.root, 'used');
      put(join(target, 'keep.txt'), 'mine');
      await expect(restoreBackup({ file, privateKey: rig.privateKey, target })).rejects.toMatchObject({ code: 'NOT_EMPTY' });
      expect(readdirSync(target)).toStrictEqual(['keep.txt']);
    });
  });

  it('a wrong key or a tampered file leaves the folder empty', async () => {
    await withRig(async (rig) => {
      await rig.service.run();
      const file = join(rig.root, 'object');
      const bytes = Buffer.from(rig.s3.objects[0]!.bytes);
      writeFileSync(file, bytes);
      const target = join(rig.root, 'out');
      await expect(restoreBackup({ file, privateKey: generateBackupKeys().privateKey, target })).rejects.toMatchObject({ code: 'WRONG_KEY_OR_DAMAGED' });
      expect(readdirSync(target)).toStrictEqual([]);
      // The last byte: every file before it is already written when the reader finds out.
      bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
      writeFileSync(file, bytes);
      await expect(restoreBackup({ file, privateKey: rig.privateKey, target })).rejects.toMatchObject({ code: 'WRONG_KEY_OR_DAMAGED' });
      expect(readdirSync(target)).toStrictEqual([]);
    });
  });

  it('the scripts make a key pair that restores a backup made with the public key', async () => {
    await withRig(async (rig) => {
      const keyFile = join(rig.root, 'private.key');
      const made = script('backup-keygen.ts', keyFile);
      expect(made.code, made.stderr).toBe(0);
      const publicKey = /MCowBQYDK2VuAyEA[A-Za-z0-9+/]{43}=/.exec(made.stdout)?.[0] as string;
      expect(publicKey).toBeDefined();
      expect(made.stdout).not.toContain(readFileSync(keyFile, 'utf8').trim());
      // An existing key is never overwritten.
      expect(script('backup-keygen.ts', keyFile).code).toBe(1);

      const { settings } = rig;
      await rig.make({ settings: { ...settings, publicKey } }).run();
      const file = join(rig.root, 'object');
      writeFileSync(file, rig.s3.objects[0]!.bytes);
      const target = join(rig.root, 'restored');
      const done = script('backup-restore.ts', file, keyFile, target);
      expect(done.code, done.stderr).toBe(0);
      expect(textOf(join(versionFolder(target, 1), 'map.json'))).toBe('map 1 map.json');
      expect(existsSync(join(target, 'mbrg.sqlite'))).toBe(true);
      expect(script('backup-restore.ts', file, keyFile, target).code).toBe(1);
      expect(idsOf(1).versionId).toHaveLength(28);
    });
  }, 120_000);
});
