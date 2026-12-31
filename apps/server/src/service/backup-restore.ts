// The way back from a backup object: decrypt, verify and unpack into an empty folder, laid out like the data volume. It
// runs on the operator's machine (`scripts/backup-restore.ts`), the only place the private key is; the server never does.
import { createReadStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { verifySnapshot } from '../store/verify';
import { DATABASE_ENTRY, versionEntries } from './backup-files';
import { unpackArchive } from './backup-format';
import { USER_MAPS_FOLDER } from './settings';

export class RestoreError extends Error {
  readonly code: 'NOT_EMPTY';
  constructor() {
    super('the folder to restore into is not empty');
    this.name = 'RestoreError';
    this.code = 'NOT_EMPTY';
  }
}

export interface Restored {
  readonly files: number;
  /** Private map versions the database names that the backup holds no complete folder of. */
  readonly missing: string[];
}

/**
 * Restores the backup `file` into the folder `target`, which must be empty or not exist. Anything wrong (another key, a
 * changed or cut file, a database that does not pass its check) leaves the folder empty.
 */
export async function restoreBackup(options: { readonly file: string; readonly privateKey: string; readonly target: string }): Promise<Restored> {
  const { file, privateKey, target } = options;
  mkdirSync(target, { recursive: true });
  if (readdirSync(target).length > 0) throw new RestoreError();
  try {
    const files = await unpackArchive(privateKey, createReadStream(file), async (name) => {
      const path = join(target, ...name.split('/'));
      mkdirSync(dirname(path), { recursive: true });
      const handle = await open(path, 'wx');
      return { write: (data) => handle.writeFile(data), close: () => handle.close() };
    });
    const { versions } = await verifySnapshot(join(target, DATABASE_ENTRY));
    const { missing } = await versionEntries(join(target, USER_MAPS_FOLDER), versions);
    return { files, missing };
  } catch (error) {
    for (const name of readdirSync(target)) rmSync(join(target, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    throw error;
  }
}
