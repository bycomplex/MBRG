// Stored private maps and versions for the private-match tests (spec 052 M2): the package is written where the volume keeps a
// version and its rows are stored as the upload commit stores them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapDigestBytes } from '@mbrg/protocol';
import { sha256Bytes } from '../../src/service/ids';
import { createUserMapVolume } from '../../src/service/user-map-files';
import type { UserMapVolume } from '../../src/service/user-map-files';
import type { Store } from '../../src/store/store';
import { gridPackage } from './user-map-kit';
import type { GridPackage } from './user-map-kit';

export const OWNER = '100000000000000001';
export const MAP_ID = `u-${'a'.repeat(26)}`;
export const versionId = (n: number): string => `v-${String.fromCharCode(96 + n).repeat(26)}`;

/** A grid of one row whose cells belong to `factions` factions: a match on it has `factions - 1` rounds. */
export const rowPackage = (cells: number, factions = cells): GridPackage => gridPackage({ cols: cells, rows: 1, cell: 4, factions });

export const digestOf = (pkg: GridPackage): string => sha256Bytes(mapDigestBytes({ 'map.json': pkg.map, 'ids.png': pkg.ids, 'presentation.json': pkg.presentation }));

export const volumeIn = (dir: string): UserMapVolume => {
  const volume = createUserMapVolume(join(dir, 'user-maps'));
  volume.prepare();
  return volume;
};

/** Writes the three files of a version into its folder and returns the folder. */
export function writeVersion(volume: UserMapVolume, mapId: string, id: string, pkg: GridPackage): string {
  const folder = volume.versionDir(mapId, id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'map.json'), pkg.map);
  writeFileSync(join(folder, 'ids.png'), pkg.ids);
  writeFileSync(join(folder, 'presentation.json'), pkg.presentation);
  return folder;
}

export interface SeedOptions {
  readonly owner?: string;
  readonly mapId?: string;
  readonly number?: number;
  readonly name?: string;
  readonly pkg: GridPackage;
  /** Where the version goes: the active pointer (default), the pending one, or neither. */
  readonly pointer?: 'active' | 'pending' | 'none';
  readonly nowMs?: number;
}

/** Stores version `number` of a map (the account and the map are made if missing) and writes its files. Returns the version id. */
export function seedVersion(store: Store, volume: UserMapVolume, options: SeedOptions): string {
  const owner = options.owner ?? OWNER;
  const mapId = options.mapId ?? MAP_ID;
  const number = options.number ?? 1;
  const nowMs = options.nowMs ?? 1_000;
  const id = mapId === MAP_ID ? versionId(number) : `v-${mapId.slice(2, 25)}${String(number).padStart(3, '0')}`;
  const pointer = options.pointer ?? 'active';
  writeVersion(volume, mapId, id, options.pkg);
  store.transaction(() => {
    if (store.getAccount(owner) === undefined) store.putAccount({ discordId: owner, name: 'Invented account', avatar: null }, nowMs);
    if (store.userMap(mapId) === undefined) store.insertUserMap({ id: mapId, owner, createdMs: nowMs });
    store.insertMapVersion({
      id,
      mapId,
      number,
      name: options.name ?? `Map ${number}`,
      digest: digestOf(options.pkg),
      bytes: options.pkg.map.length + options.pkg.ids.length + options.pkg.presentation.length,
      territories: options.pkg.territories,
      factions: 2,
      flagsSha256: null,
      provenanceJson: null,
      createdMs: nowMs,
    });
    const map = store.userMap(mapId)!;
    if (pointer === 'active') store.setMapPointers(mapId, id, map.pendingVersion, nowMs);
    if (pointer === 'pending') store.setMapPointers(mapId, map.activeVersion, id, nowMs);
  });
  return id;
}
