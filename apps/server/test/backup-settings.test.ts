// The `MBRG_BACKUP_*` settings, and the entry point with the feature off and on.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateBackupKeys } from '../src/service/backup-format';
import { readSettings } from '../src/service/settings';
import { FAKE_ACCESS_KEY, FAKE_SECRET_KEY, fakeS3 } from './helpers/fake-s3';
import { withTempDirAsync } from './helpers/http-reads-kit';
import { baseEnv, eventsOf, runToExit, waitFor, withMain } from './helpers/main-child';

const keys = generateBackupKeys();
const ON = {
  MBRG_BACKUP_ENDPOINT: 'https://0123456789abcdef.r2.cloudflarestorage.com',
  MBRG_BACKUP_BUCKET: 'mbrg-backups',
  MBRG_BACKUP_ACCESS_KEY_ID: FAKE_ACCESS_KEY,
  MBRG_BACKUP_SECRET_ACCESS_KEY: FAKE_SECRET_KEY,
  MBRG_BACKUP_PUBLIC_KEY: keys.publicKey,
};
const read = (extra: Record<string, string>) => readSettings(baseEnv({ MBRG_DATABASE: 'data/mbrg.sqlite', ...extra }));
const problemsOf = (extra: Record<string, string>): readonly string[] => {
  const r = read(extra);
  return r.ok ? [] : r.problems;
};

describe('backup settings', () => {
  it('absent or blank is off: the settings are the ones of before', () => {
    const off = read({});
    const blank = read(Object.fromEntries([...Object.keys(ON), 'MBRG_BACKUP_PING_URL'].map((n) => [n, ''])));
    if (!off.ok || !blank.ok) throw new Error('refused');
    expect(off.settings).not.toHaveProperty('backup');
    expect(blank.settings).toStrictEqual(off.settings);
  });

  it('all five turn it on; the ping address is optional', () => {
    const on = read(ON);
    if (!on.ok) throw new Error(on.problems.join());
    expect(on.settings.backup).toStrictEqual({ endpoint: ON.MBRG_BACKUP_ENDPOINT, bucket: 'mbrg-backups', accessKeyId: FAKE_ACCESS_KEY, secretAccessKey: FAKE_SECRET_KEY, publicKey: keys.publicKey });
    const pinged = read({ ...ON, MBRG_BACKUP_PING_URL: 'https://hc-ping.com/1234-abcd' });
    expect(pinged.ok && pinged.settings.backup?.pingUrl).toBe('https://hc-ping.com/1234-abcd');
  });

  it('a partial set names what is missing', () => {
    expect(problemsOf({ MBRG_BACKUP_BUCKET: 'mbrg-backups' })).toStrictEqual(['MBRG_BACKUP_ENDPOINT', 'MBRG_BACKUP_ACCESS_KEY_ID', 'MBRG_BACKUP_SECRET_ACCESS_KEY', 'MBRG_BACKUP_PUBLIC_KEY']);
    expect(problemsOf({ MBRG_BACKUP_PING_URL: 'https://hc-ping.com/x' })).toStrictEqual(Object.keys(ON));
  });

  it.each([
    ['MBRG_BACKUP_ENDPOINT', 'http://r2.example.com'],
    ['MBRG_BACKUP_ENDPOINT', 'https://r2.example.com/bucket'],
    ['MBRG_BACKUP_ENDPOINT', 'r2.example.com'],
    ['MBRG_BACKUP_BUCKET', 'No_Such/Bucket'],
    ['MBRG_BACKUP_ACCESS_KEY_ID', 'short'],
    ['MBRG_BACKUP_SECRET_ACCESS_KEY', 'with a space in it 0123456789'],
    ['MBRG_BACKUP_PUBLIC_KEY', 'not-a-key'],
    // The private key must never reach the server.
    ['MBRG_BACKUP_PUBLIC_KEY', keys.privateKey],
    ['MBRG_BACKUP_PING_URL', 'http://hc-ping.com/x'],
    ['MBRG_BACKUP_PING_URL', 'https://hc-ping.com/with space'],
  ])('an invalid %s is named, never echoed', (name, value) => {
    expect(problemsOf({ ...ON, [name]: value })).toStrictEqual([name]);
  });

  it('a memory database has nothing to copy', () => {
    expect(problemsOf({ ...ON, MBRG_DATABASE: ':memory:' })).toStrictEqual(['MBRG_DATABASE']);
  });
});

describe('the entry point', () => {
  it('a partial set stops the start, naming variables only', async () => {
    const r = await runToExit(baseEnv({ MBRG_DATABASE: 'data/mbrg.sqlite', MBRG_BACKUP_BUCKET: 'mbrg-backups', MBRG_BACKUP_SECRET_ACCESS_KEY: FAKE_SECRET_KEY }));
    expect(r.code).toBe(1);
    expect(r.stderr.trim()).toBe('invalid settings: MBRG_BACKUP_ENDPOINT, MBRG_BACKUP_ACCESS_KEY_ID, MBRG_BACKUP_PUBLIC_KEY');
    expect(r.stdout + r.stderr).not.toContain(FAKE_SECRET_KEY);
  }, 60_000);

  it('off by default: no backup folder and no new log line', async () => {
    await withTempDirAsync(async (dir) => {
      await withMain(baseEnv({ MBRG_DATABASE: join(dir, 'mbrg.sqlite') }), async (child) => {
        expect(eventsOf(child.stdout()).map((e) => e.event)).toStrictEqual(['start-report', 'sign-in-off', 'listening']);
        expect(child.stderr()).toBe('');
      });
      expect(existsSync(join(dir, 'backup'))).toBe(false);
    });
  }, 60_000);

  it('on: it backs up soon after starting, pings, and writes nothing to stderr', async () => {
    const s3 = await fakeS3();
    try {
      await withTempDirAsync(async (dir) => {
        const env = baseEnv({ MBRG_DATABASE: join(dir, 'mbrg.sqlite'), ...ON, MBRG_BACKUP_ENDPOINT: s3.endpoint, MBRG_BACKUP_PING_URL: s3.pingUrl });
        await withMain(env, async (child) => {
          await waitFor(child, () => (s3.pings() === 1 ? true : undefined), 'the ping', 45_000);
          expect(eventsOf(child.stdout()).map((e) => e.event)).toStrictEqual(['start-report', 'sign-in-off', 'listening', 'backup-done']);
          expect(child.stderr()).toBe('');
        });
        expect(s3.objects).toHaveLength(1);
      });
    } finally {
      await s3.close();
    }
  }, 60_000);
});
