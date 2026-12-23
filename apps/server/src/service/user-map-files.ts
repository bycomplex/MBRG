// The volume of the private maps (spec 052 FR-968, FR-969, NFR-280): the ONE module that touches the user-maps folder. Every
// path is built from identifiers the server drew itself (a staging id, a map id `u-...`, a version id `v-...`) and from the three
// fixed file names; no text of a request (a file name, a map name) ever reaches a path.
//   <dir>/staging/<stagingId>          the upload body while it arrives (one file)
//   <dir>/staging/<stagingId>.out      the folder the validator child creates when the package is good
//   <dir>/maps/<mapId>/<versionId>/    the files of a committed version (map.json, ids.png, presentation.json, flags.png if flagged)

import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { open, readFile, rename, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { MAP_FILE_NAMES } from '@mbrg/protocol';
import type { MapFileName } from '@mbrg/protocol';

export const STAGING_FOLDER = 'staging';
export const MAPS_FOLDER = 'maps';

const STAGING_ID = /^[0-9a-f]{32}$/;
const MAP_ID = /^u-[a-z0-9]{26}$/;
const VERSION_ID = /^v-[a-z0-9]{26}$/;

/** A staged upload: the file the body goes to and the folder the child writes. */
export interface Staging {
  readonly id: string;
  readonly file: string;
  readonly out: string;
}

/** One entry of the staging folder, as the sweep sees it. */
export interface StagingEntry {
  readonly id: string;
  readonly modifiedMs: number;
}

export interface UserMapVolume {
  /** Creates the folders (idempotent). Throws when the volume cannot be written. */
  prepare(): void;
  /** Whether maps were ever stored here (the folders exist): their retention runs even with the switch off. */
  used(): boolean;
  /** The paths of a staged upload by its id (a malformed id is refused: it must be one the server drew). */
  staging(id: string): Staging;
  /** Opens the staging file for writing (it must not exist). */
  openStaging(staging: Staging): Promise<FileHandle>;
  /** Removes a staged upload (file and child folder); missing is fine. */
  removeStaging(staging: Staging): Promise<void>;
  /** The folder of a version (a malformed id is refused). */
  versionDir(mapId: string, versionId: string): string;
  /** Moves the folder the child wrote into its place under `maps/<mapId>/<versionId>`. */
  commit(staging: Staging, mapId: string, versionId: string): Promise<void>;
  /** The bytes of one file of a version. */
  readFile(mapId: string, versionId: string, name: MapFileName): Promise<Uint8Array>;
  removeVersion(mapId: string, versionId: string): Promise<void>;
  removeMap(mapId: string): Promise<void>;
  /** The staged uploads present, with their last change (the sweep removes the old ones). */
  listStaging(): StagingEntry[];
  /** The folders of the maps and, for each, those of its versions, by the names found (the sweep checks them against the store). */
  listMaps(): Array<{ readonly mapId: string; readonly versions: readonly string[] }>;
}

/** Whether an error is the platform's "no space left on the device" (a full volume, mapped to `storage-full`). */
export const isNoSpace = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOSPC';

export function createUserMapVolume(root: string): UserMapVolume {
  const stagingDir = join(root, STAGING_FOLDER);
  const mapsDir = join(root, MAPS_FOLDER);
  const checked = (value: string, pattern: RegExp, what: string): string => {
    if (!pattern.test(value)) throw new RangeError(`not ${what}`);
    return value;
  };
  const mapDir = (mapId: string): string => join(mapsDir, checked(mapId, MAP_ID, 'a user map id'));
  const versionDir = (mapId: string, versionId: string): string => join(mapDir(mapId), checked(versionId, VERSION_ID, 'a version id'));
  const quiet = async (path: string): Promise<void> => {
    // Retries: on Windows a file just closed can stay locked for a moment.
    await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  };
  const namesIn = (dir: string): string[] => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };

  return {
    prepare() {
      mkdirSync(stagingDir, { recursive: true });
      mkdirSync(mapsDir, { recursive: true });
    },
    used: () => existsSync(mapsDir),
    staging(id) {
      checked(id, STAGING_ID, 'a staging id');
      return { id, file: join(stagingDir, id), out: join(stagingDir, `${id}.out`) };
    },
    async openStaging(staging) {
      return open(staging.file, 'wx');
    },
    async removeStaging(staging) {
      await quiet(staging.file);
      await quiet(staging.out);
    },
    versionDir,
    async commit(staging, mapId, versionId) {
      mkdirSync(mapDir(mapId), { recursive: true });
      await rename(staging.out, versionDir(mapId, versionId));
    },
    async readFile(mapId, versionId, name) {
      const fixed = MAP_FILE_NAMES.find((n) => n === name);
      if (fixed === undefined) throw new RangeError('not a map file name');
      return new Uint8Array(await readFile(join(versionDir(mapId, versionId), fixed)));
    },
    removeVersion: (mapId, versionId) => quiet(versionDir(mapId, versionId)),
    removeMap: (mapId) => quiet(mapDir(mapId)),
    listStaging() {
      const found = new Map<string, number>();
      for (const name of namesIn(stagingDir)) {
        const id = name.endsWith('.out') ? name.slice(0, -4) : name;
        if (!STAGING_ID.test(id)) continue;
        let modified = 0;
        try {
          modified = statSync(join(stagingDir, name)).mtimeMs;
        } catch {
          continue;
        }
        found.set(id, Math.max(found.get(id) ?? 0, modified));
      }
      return [...found].map(([id, modifiedMs]) => ({ id, modifiedMs }));
    },
    listMaps() {
      return namesIn(mapsDir)
        .filter((name) => MAP_ID.test(name))
        .map((mapId) => ({ mapId, versions: namesIn(join(mapsDir, mapId)).filter((name) => VERSION_ID.test(name)) }));
    },
  };
}
