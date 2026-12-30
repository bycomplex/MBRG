// The check of a copy of the database before it counts as a backup, and after a restore. It runs in a worker thread:
// `integrity_check` of a whole file is synchronous, and the server's thread drives the match clock.
import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { StoreError } from './store';

/** What a checked copy holds that the rest of a backup depends on. */
export interface SnapshotContents {
  readonly userVersion: number;
  /** Every stored version of a private map, by id: each has a folder on the volume. */
  readonly versions: ReadonlyArray<{ readonly id: string; readonly mapId: string; readonly flagged: boolean }>;
}

// The journal mode turns the copy into one self-contained file (the server switches it back to WAL when it opens it). The
// worker's own output is captured and dropped: it would only hold the warning Node prints for its SQLite module.
const CHECK = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData, { timeout: 0 });
try {
  db.exec('PRAGMA journal_mode = DELETE');
  const found = db.prepare('PRAGMA integrity_check').all();
  if (found.length !== 1 || found[0].integrity_check !== 'ok') throw new Error('integrity');
  const userVersion = db.prepare('PRAGMA user_version').get().user_version;
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'matches'").get();
  if (has === undefined) throw new Error('not a database of this server');
  const maps = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_map_versions'").get();
  const versions = maps === undefined ? [] : db.prepare('SELECT id, map_id AS mapId, flags_sha256 IS NOT NULL AS flagged FROM user_map_versions ORDER BY id').all()
    .map((r) => ({ id: r.id, mapId: r.mapId, flagged: r.flagged === 1 }));
  parentPort.postMessage({ userVersion, versions });
} finally {
  db.close();
}
`;

/** Checks the database file at `path` and says what it holds; a missing, damaged or foreign file is a `store-failure`. */
export function verifySnapshot(path: string): Promise<SnapshotContents> {
  const refused = (cause?: unknown): StoreError => new StoreError('store-failure', 'the copy of the database did not pass its check', cause === undefined ? {} : { cause });
  if (!existsSync(path)) return Promise.reject(refused());
  return new Promise((resolve, reject) => {
    const worker = new Worker(CHECK, { eval: true, workerData: path, stdout: true, stderr: true });
    worker.stdout.resume();
    worker.stderr.resume();
    let contents: SnapshotContents | undefined;
    worker.on('message', (message: SnapshotContents) => (contents = message));
    worker.on('error', (error) => reject(refused(error)));
    // Settled on exit, when the file is closed.
    worker.on('exit', () => (contents === undefined ? reject(refused()) : resolve(contents)));
  });
}
