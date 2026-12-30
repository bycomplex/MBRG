// The daily off-site backup (docs/deployment.md "Backups"). On only while the `MBRG_BACKUP_*` settings are given; one run:
//   1. copy the database off the main thread into `<data>/backup/snapshot.tmp`, on the server's own connection;
//   2. check the copy, and only then let it replace `<data>/backup/latest.sqlite`, the one copy kept on the volume;
//   3. list that copy, the imported maps and the files of every private map version the copy names;
//   4. encrypt them for the operator's public key while they are uploaded as one object with a new name;
//   5. record the instant, then ping the watcher. No ping is what alerts the operator.
// Objects are never deleted or overwritten here: the 30 days and the delete lock are rules of the bucket.
//
// A run is due 24 hours after the last one that uploaded, a restart included; an overdue one starts soon after the server
// does. A failed run is retried after growing waits and counts for nothing. Logs hold closed words and counts only.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Clock } from '../clock';
import type { BackupStage, LogSink } from '../http/log';
import { describeError } from '../http/log';
import { drawBytes } from '../secret';
import type { RandomBytes } from '../secret';
import { SCHEMA_VERSION } from '../store/schema';
import type { Store } from '../store/store';
import { StoreError } from '../store/store';
import { verifySnapshot } from '../store/verify';
import { collectFiles } from './backup-files';
import { encryptArchive, encryptedSize } from './backup-format';
import { UploadError, objectName, ping, putObject } from './backup-upload';
import type { Scheduler, SchedulerHandle } from './scheduler';
import type { BackupSettings } from './settings';

export const BACKUP_EVERY_MS = 24 * 60 * 60 * 1000;
export const BACKUP_START_DELAY_MS = 10_000;
/** The waits after each failed run in a row; the last one repeats. */
export const BACKUP_RETRY_MS: readonly number[] = [5, 15, 60, 180].map((minutes) => minutes * 60_000);
/** How often one run starts again from a new copy because a private map was deleted under it. */
const RESTARTS = 3;
const DEFAULT_STALL_MS = 120_000;
export const BACKUP_FOLDER = 'backup';

export interface BackupOptions {
  readonly store: Pick<Store, 'snapshot' | 'mapVersion'>;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly settings: BackupSettings;
  /** The database file: the folder it is in holds `maps/` and `backup/`. */
  readonly databasePath: string;
  readonly userMapsDir: string | undefined;
  readonly log: LogSink;
  /** How long an upload may stand still (a test shortens it). */
  readonly stallMs?: number;
  readonly random?: RandomBytes;
}

export interface BackupService {
  /** Arms the next run from the stored instant of the last one. */
  start(): void;
  /** One run now (the one in flight, if there is one), which arms the next. Never rejects. */
  run(): Promise<void>;
  /** Disarms, stops a run in flight and resolves once it has ended. */
  stop(): Promise<void>;
}

interface Uploaded {
  readonly files: number;
  readonly bytes: number;
  /** Private map versions the database names that had no complete folder. */
  readonly missing: number;
}

export function createBackupService(options: BackupOptions): BackupService {
  const { store, clock, scheduler, settings, log } = options;
  const dataDir = dirname(options.databasePath);
  const folder = join(dataDir, BACKUP_FOLDER);
  const temporary = join(folder, 'snapshot.tmp');
  const latest = join(folder, 'latest.sqlite');
  const stateFile = join(folder, 'state.json');
  const stopping = new AbortController();
  const stopped = (): boolean => stopping.signal.aborted;
  let handle: SchedulerHandle | undefined;
  let running: Promise<void> | undefined;
  let failures = 0;
  let stage: BackupStage = 'snapshot';

  const arm = (instant: number): void => {
    if (handle !== undefined) scheduler.cancel(handle);
    handle = stopped() ? undefined : scheduler.at(instant, () => void run());
  };

  /** The instant of the last run that uploaded; none when there is no usable record. */
  const lastRun = (): number | undefined => {
    try {
      const value = (JSON.parse(readFileSync(stateFile, 'utf8')) as { lastMs?: unknown } | null)?.lastMs;
      return typeof value === 'number' && Number.isSafeInteger(value) && value <= clock.now() ? value : undefined;
    } catch {
      return undefined;
    }
  };

  const record = (instant: number): void => {
    writeFileSync(`${stateFile}.tmp`, JSON.stringify({ lastMs: instant }));
    renameSync(`${stateFile}.tmp`, stateFile);
  };

  /** The copy under its temporary name, and whatever SQLite left beside it. */
  const clear = (): void => {
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(`${temporary}${suffix}`, { force: true });
  };

  async function upload(startedAt: number): Promise<Uploaded> {
    for (let attempt = 1; ; attempt++) {
      stage = 'snapshot';
      mkdirSync(folder, { recursive: true });
      // Only a copy this run made can be checked and uploaded.
      clear();
      await store.snapshot(temporary, stopped);
      stage = 'verify';
      const contents = await verifySnapshot(temporary);
      if (contents.userVersion !== SCHEMA_VERSION) throw new StoreError('store-failure', 'the copy has another schema version');
      renameSync(temporary, latest);

      stage = 'files';
      // Whether a version of the copy was deleted since: its files are gone or about to go, so the run starts again.
      const overtaken = (): boolean => attempt < RESTARTS && !stopped() && contents.versions.some((v) => store.mapVersion(v.id) === undefined);
      const { entries, missing } = await collectFiles({ database: latest, dataDir, userMapsDir: options.userMapsDir, versions: contents.versions });
      if (overtaken()) continue;

      stage = 'upload';
      const size = encryptedSize(entries);
      try {
        await putObject({
          ...settings,
          key: objectName(startedAt, drawBytes(8, options.random)),
          size,
          body: encryptArchive(settings.publicKey, entries, options.random),
          now: clock.now(),
          stallMs: options.stallMs ?? DEFAULT_STALL_MS,
          signal: stopping.signal,
        });
      } catch (error) {
        if (overtaken()) continue;
        throw error;
      }
      return { files: entries.length, bytes: size, missing: missing.length };
    }
  }

  async function attemptRun(): Promise<void> {
    const startedAt = Math.floor(clock.now());
    let done: Uploaded;
    try {
      done = await upload(startedAt);
    } catch (error) {
      try {
        clear();
      } catch {
        // the next run removes it
      }
      if (stopped()) return;
      const status = error instanceof UploadError ? error.status : undefined;
      log({ event: 'backup-failed', stage, ...(status === undefined ? {} : { status }), error: describeError(error) });
      arm(clock.now() + BACKUP_RETRY_MS[Math.min(failures, BACKUP_RETRY_MS.length - 1)]!);
      failures += 1;
      return;
    }
    failures = 0;
    try {
      record(startedAt);
    } catch (error) {
      log({ event: 'backup-failed', stage: 'state', error: describeError(error) });
    }
    arm(startedAt + BACKUP_EVERY_MS);
    const { files, bytes, missing } = done;
    if (missing > 0) {
      // Uploaded, since most of it is better than none of it, but not complete: no ping, so the operator hears of it.
      log({ event: 'backup-incomplete', missing, files, bytes });
      return;
    }
    log({ event: 'backup-done', files, bytes });
    if (settings.pingUrl !== undefined && !(await ping(settings.pingUrl, stopping.signal)) && !stopped()) log({ event: 'backup-ping-failed' });
  }

  function run(): Promise<void> {
    if (stopped()) return Promise.resolve();
    running ??= attemptRun().finally(() => {
      running = undefined;
    });
    return running;
  }

  return {
    start() {
      const last = lastRun();
      const soon = clock.now() + BACKUP_START_DELAY_MS;
      arm(last === undefined ? soon : Math.max(soon, last + BACKUP_EVERY_MS));
    },
    run,
    stop() {
      stopping.abort();
      if (handle !== undefined) scheduler.cancel(handle);
      handle = undefined;
      return running ?? Promise.resolve();
    },
  };
}
