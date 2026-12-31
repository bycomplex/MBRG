// What a backup holds besides the database, and where each file goes inside it:
//   mbrg.sqlite                                   the checked copy of the database
//   maps/...                                      the imported map packages (`maps/` beside the database)
//   user-maps/maps/<mapId>/<versionId>/...        the files of every private map version the copy names (never `staging/`)
// The predefined maps ship with the server and are not copied.
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MAP_FILE_NAMES } from '@mbrg/protocol';
import { FLAG_FILE_NAMES } from '@mbrg/shared';
import type { SnapshotContents } from '../store/verify';
import type { ArchiveEntry } from './backup-format';
import { USER_MAPS_FOLDER } from './settings';
import { MAPS_FOLDER, createUserMapVolume } from './user-map-files';

export const DATABASE_ENTRY = 'mbrg.sqlite';
export const IMPORTED_MAPS_FOLDER = 'maps';
/** How deep the imported maps are followed: the layout is one folder per map. */
const MAX_DEPTH = 8;

export interface Collected {
  readonly entries: ArchiveEntry[];
  /** The ids of the versions the database names that lack a file. */
  readonly missing: string[];
}

/** The size of a file, or undefined when there is none. */
const sizeOf = async (path: string): Promise<number | undefined> => {
  try {
    const found = await stat(path);
    return found.isFile() ? found.size : undefined;
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return undefined;
    throw error;
  }
};

const entryOf = (name: string, path: string, size: number): ArchiveEntry => ({ name, size, read: () => createReadStream(path) });

/** Every file under `folder`, by name order; no folder is no file. */
async function walk(folder: string, name: string, out: ArchiveEntry[], depth = 0): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (depth === 0 && (error as { code?: unknown }).code === 'ENOENT') return;
    throw error;
  }
  for (const child of names.sort()) {
    const path = join(folder, child);
    const found = await stat(path);
    if (found.isFile()) out.push(entryOf(`${name}/${child}`, path, found.size));
    else if (found.isDirectory() && depth < MAX_DEPTH) await walk(path, `${name}/${child}`, out, depth + 1);
  }
}

/** The files of the versions, and which versions lack one (a flagged version also has its atlas). */
export async function versionEntries(userMapsDir: string | undefined, versions: SnapshotContents['versions']): Promise<Collected> {
  const entries: ArchiveEntry[] = [];
  const missing: string[] = [];
  const volume = userMapsDir === undefined ? undefined : createUserMapVolume(userMapsDir);
  for (const version of versions) {
    if (volume === undefined) {
      missing.push(version.id);
      continue;
    }
    const folder = volume.versionDir(version.mapId, version.id);
    const prefix = `${USER_MAPS_FOLDER}/${MAPS_FOLDER}/${version.mapId}/${version.id}`;
    let complete = true;
    let atlas = false;
    for (const file of [...MAP_FILE_NAMES, ...(version.flagged ? FLAG_FILE_NAMES : [])]) {
      const size = await sizeOf(join(folder, file));
      const isAtlas = (FLAG_FILE_NAMES as readonly string[]).includes(file);
      if (size === undefined) {
        if (!isAtlas) complete = false;
        continue;
      }
      atlas ||= isAtlas;
      entries.push(entryOf(`${prefix}/${file}`, join(folder, file), size));
    }
    if (!complete || (version.flagged && !atlas)) missing.push(version.id);
  }
  return { entries, missing };
}

/** Everything that goes into a backup, the database first. */
export async function collectFiles(options: {
  readonly database: string;
  readonly dataDir: string;
  readonly userMapsDir: string | undefined;
  readonly versions: SnapshotContents['versions'];
}): Promise<Collected> {
  const size = await sizeOf(options.database);
  if (size === undefined) throw Object.assign(new Error('the copy of the database is gone'), { code: 'ENOENT' });
  const entries: ArchiveEntry[] = [entryOf(DATABASE_ENTRY, options.database, size)];
  await walk(join(options.dataDir, IMPORTED_MAPS_FOLDER), IMPORTED_MAPS_FOLDER, entries);
  const versions = await versionEntries(options.userMapsDir, options.versions);
  entries.push(...versions.entries);
  return { entries, missing: versions.missing };
}
