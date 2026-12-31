// A data volume like production's (database, imported maps, private maps) and the backup service over it, with the fake S3,
// the fake clock and the fake scheduler.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LogEvent } from '../../src/http/log';
import { createBackupService, type BackupOptions, type BackupService } from '../../src/service/backup';
import { restoreBackup } from '../../src/service/backup-restore';
import type { BackupSettings } from '../../src/service/settings';
import { openStore } from '../../src/store/sqlite';
import type { Store } from '../../src/store/store';
import { fakeClock, type FakeClock } from './fake-clock';
import { fakeBackupSettings, fakeS3, type FakeS3 } from './fake-s3';
import { fakeScheduler, type FakeScheduler } from './fake-scheduler';
import { START_MS } from './service-harness';

const OWNER = '123456789012345678';
export const VERSION_FILES = ['map.json', 'ids.png', 'presentation.json'] as const;

/** The ids of the `n`-th private map and its one version. */
export const idsOf = (n: number): { mapId: string; versionId: string } => ({ mapId: `u-${String(n).padStart(26, '0')}`, versionId: `v-${String(n).padStart(26, '0')}` });

export const put = (file: string, content: string | Uint8Array): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};

export const versionFolder = (dataDir: string, n: number): string => join(dataDir, 'user-maps', 'maps', idsOf(n).mapId, idsOf(n).versionId);

/** Stores a private map as an upload would leave it: the rows and the files. */
export function addUserMap(store: Store, dataDir: string, n: number, content = `map ${n}`): void {
  const { mapId, versionId } = idsOf(n);
  for (const name of VERSION_FILES) put(join(versionFolder(dataDir, n), name), `${content} ${name}`);
  store.transaction(() => {
    store.putAccount({ discordId: OWNER, name: 'Ana', avatar: null }, START_MS);
    store.insertUserMap({ id: mapId, owner: OWNER, createdMs: START_MS });
    store.insertMapVersion({ id: versionId, mapId, number: 1, name: `Map ${n}`, digest: 'a'.repeat(64), bytes: 10, territories: 2, factions: 2, flagsSha256: null, provenanceJson: null, createdMs: START_MS });
    store.setMapPointers(mapId, versionId, null, START_MS);
  });
}

/** Deletes a private map as the server does: the rows first, then the folder. */
export function removeUserMap(store: Store, dataDir: string, n: number): void {
  const { mapId, versionId } = idsOf(n);
  store.transaction(() => {
    store.markMapDeleted(mapId, START_MS);
    store.setMapPointers(mapId, null, null, START_MS);
    store.deleteMapVersion(versionId);
    store.deleteUserMap(mapId);
  });
  rmSync(join(dataDir, 'user-maps', 'maps', mapId), { recursive: true, force: true });
}

export interface Rig {
  readonly root: string;
  readonly dataDir: string;
  readonly databasePath: string;
  readonly store: Store;
  readonly s3: FakeS3;
  readonly clock: FakeClock;
  readonly scheduler: FakeScheduler;
  readonly logs: LogEvent[];
  readonly privateKey: string;
  readonly settings: BackupSettings;
  readonly service: BackupService;
  /** A service over the same volume, as after a restart; `overrides` replaces options. */
  make(overrides?: Partial<BackupOptions>): BackupService;
  /** The folder the `index`-th stored object restores into. */
  restore(index?: number): Promise<{ dir: string; files: number; missing: readonly string[] }>;
  latest(): string;
}

/** A volume with one imported map and one private map, and a backup service on it. Everything is removed afterwards. */
export async function withRig(body: (rig: Rig) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'mbrg-backup-'));
  const dataDir = join(root, 'data');
  mkdirSync(dataDir);
  const databasePath = join(dataDir, 'mbrg.sqlite');
  const s3 = await fakeS3();
  const store = openStore(databasePath);
  const clock = fakeClock(START_MS);
  const scheduler = fakeScheduler(clock);
  const logs: LogEvent[] = [];
  const { settings, privateKey } = fakeBackupSettings(s3);
  const made: BackupService[] = [];
  let restores = 0;
  try {
    put(join(dataDir, 'maps', 'spain-municipios', 'map.json'), '{"imported":true}');
    put(join(dataDir, 'maps', 'spain-municipios', 'ids.png'), Buffer.alloc(200_000, 7));
    addUserMap(store, dataDir, 1);
    const make = (overrides: Partial<BackupOptions> = {}): BackupService => {
      const service = createBackupService({ store, clock, scheduler, settings, databasePath, userMapsDir: join(dataDir, 'user-maps'), log: (e) => void logs.push(e), stallMs: 5_000, ...overrides });
      made.push(service);
      return service;
    };
    await body({
      root,
      dataDir,
      databasePath,
      store,
      s3,
      clock,
      scheduler,
      logs,
      privateKey,
      settings,
      service: make(),
      make,
      async restore(index = s3.objects.length - 1) {
        const file = join(root, `download-${++restores}`);
        const object = s3.objects[index];
        if (object === undefined) throw new Error('no such object');
        writeFileSync(file, object.bytes);
        const dir = join(root, `restored-${restores}`);
        return { dir, ...(await restoreBackup({ file, privateKey, target: dir })) };
      },
      latest: () => join(dataDir, 'backup', 'latest.sqlite'),
    });
  } finally {
    for (const service of made) await service.stop();
    store.close();
    await s3.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

export const textOf = (file: string): string => readFileSync(file, 'utf8');
