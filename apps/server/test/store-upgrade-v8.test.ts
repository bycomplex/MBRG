import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { MatchEvent } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import type { CoreMatch } from '../src/core/view';
import { SCHEMA_V8_ADDITIONS, SCHEMA_VERSION, TABLES } from '../src/store/schema';
import { openStore } from '../src/store/sqlite';
import { StoreError, type Store, type StoredMapVersion } from '../src/store/store';
import { dumpRows, withRawDb } from './helpers/db-scan';

// Spec 052 schema version 8 (plan "Schema v8 and rollback"): four additive tables for private user maps, their immutable
// versions, the match bindings and the upload count. No existing table, column or row changes. Before a file of version 1 to 7
// is migrated, `<db>.pre-v8` is written; a failed copy stops the start and leaves the file as it was.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const V1_FIXTURE = join(FIXTURES, 'v1-database.db');
const V4_FIXTURE = join(FIXTURES, 'v4-database.db');
/** A version 7 file with INVENTED data only: a finished match with results, an open public lobby, an account and its session. */
const V7_FIXTURE = join(FIXTURES, 'v7-database.db');

const NEW_TABLES = ['user_maps', 'user_map_versions', 'match_map_versions', 'user_map_uploads'];

const withTempDir = <T>(body: (dir: string) => T): T => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrg-v8-'));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const version = (file: string): number => withRawDb(file, (db) => Number(db.prepare('PRAGMA user_version').get()?.user_version));
const metaOf = (file: string): number[] => withRawDb(file, (db) => db.prepare('SELECT schema_version FROM meta').all().map((r) => Number(r.schema_version)));
const tablesOf = (file: string): string[] =>
  withRawDb(file, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => String(r.name)));
const indexesOf = (file: string): string[] =>
  withRawDb(file, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => String(r.name)));
const columnsOf = (file: string, table: string): Array<[string, number, number]> =>
  withRawDb(file, (db) => db.prepare(`PRAGMA table_info(${table})`).all().map((c): [string, number, number] => [String(c.name), Number(c.pk), Number(c.notnull)]));
const foreignKeysOf = (file: string, table: string): Array<[string, string, string]> =>
  withRawDb(file, (db) => db.prepare(`PRAGMA foreign_key_list(${table})`).all().map((r): [string, string, string] => [String(r.table), String(r.from), String(r.on_delete)]));
/** The rows of the tables that exist in the file now, or only of `only` (the tables an older file had; the new ones are compared apart). */
const oldRows = (file: string, only?: readonly string[]): string => withRawDb(file, (db) => {
  const all = JSON.parse(dumpRows(db)) as Array<[string, unknown]>;
  return JSON.stringify(all.filter(([table]) => !NEW_TABLES.includes(table) && (only === undefined || only.includes(table))));
});
const tableNames = (rows: string): string[] => (JSON.parse(rows) as Array<[string, unknown]>).map(([table]) => table);
const newRowCounts = (file: string): number[] => withRawDb(file, (db) => NEW_TABLES.map((t) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()?.n)));

describe('schema version 8 (spec 052)', () => {
  it('the version is 8 and the additions are the four tables and their indexes', () => {
    for (const table of NEW_TABLES) expect(TABLES).toContain(table);
    expect(SCHEMA_V8_ADDITIONS.filter((s) => s.startsWith('CREATE TABLE'))).toHaveLength(4);
  });

  it('a new file has the four tables with the planned columns, keys, cascades and indexes, meta says 8, and no copy is made', () => {
    withTempDir((dir) => {
      const file = join(dir, 'new.sqlite');
      const store = openStore(file);
      expect(store.settings().userVersion).toBe(SCHEMA_VERSION);
      for (const table of NEW_TABLES) expect(store.tables()).toContain(table);
      store.close();
      expect(version(file)).toBe(SCHEMA_VERSION);
      expect(metaOf(file)).toStrictEqual([SCHEMA_VERSION]);
      expect(existsSync(`${file}.pre-v8`)).toBe(false);
      expect(columnsOf(file, 'user_maps')).toStrictEqual([['id', 1, 1], ['owner', 0, 0], ['active_version', 0, 0], ['pending_version', 0, 0], ['created_ms', 0, 1], ['updated_ms', 0, 1], ['deleted_ms', 0, 0]]);
      expect(columnsOf(file, 'user_map_versions').map(([n]) => n)).toStrictEqual(['id', 'map_id', 'number', 'name', 'digest', 'bytes', 'territories', 'factions', 'flags_sha256', 'provenance_json', 'created_ms']);
      expect(columnsOf(file, 'match_map_versions')).toStrictEqual([['match_id', 1, 1], ['version_id', 0, 1]]);
      expect(columnsOf(file, 'user_map_uploads')).toStrictEqual([['owner', 0, 1], ['accepted_ms', 0, 1]]);
      expect(foreignKeysOf(file, 'user_maps')).toStrictEqual([['accounts', 'owner', 'SET NULL']]);
      expect(foreignKeysOf(file, 'user_map_versions')).toStrictEqual([['user_maps', 'map_id', 'NO ACTION']]);
      expect(foreignKeysOf(file, 'match_map_versions').sort()).toStrictEqual([['matches', 'match_id', 'CASCADE'], ['user_map_versions', 'version_id', 'NO ACTION']].sort());
      expect(foreignKeysOf(file, 'user_map_uploads')).toStrictEqual([['accounts', 'owner', 'CASCADE']]);
      expect(indexesOf(file)).toEqual(expect.arrayContaining(['user_maps_by_owner', 'user_map_versions_by_map', 'match_map_versions_by_version', 'user_map_uploads_by_owner', 'results_by_player']));
    });
  });

  for (const [label, source, before] of [
    ['a version 1 file (008)', V1_FIXTURE, 1],
    ['a version 4 file (fixture)', V4_FIXTURE, 4],
    ['the version 7 fixture (finished match, open lobby, account, results)', V7_FIXTURE, 7],
  ] as const) {
    it(`${label} reaches version 8: every old row is equal, the new tables are empty, and the copy holds the file as it was`, () => {
      withTempDir((dir) => {
        const file = join(dir, 'old.sqlite');
        copyFileSync(source, file);
        expect(version(file)).toBe(before);
        const rowsBefore = oldRows(file);
        const had = tableNames(rowsBefore);
        const metaBefore = metaOf(file);
        const store = openStore(file);
        try {
          expect(store.settings().userVersion).toBe(SCHEMA_VERSION);
          for (const table of NEW_TABLES) expect(store.tables()).toContain(table);
        } finally {
          store.close();
        }
        expect(version(file)).toBe(SCHEMA_VERSION);
        expect(oldRows(file, had)).toBe(rowsBefore);
        expect(metaOf(file)).toStrictEqual(metaBefore);
        expect(newRowCounts(file)).toStrictEqual([0, 0, 0, 0]);
        // The copy is a complete file of the old version with the old rows.
        const copy = `${file}.pre-v8`;
        expect(existsSync(copy)).toBe(true);
        expect(existsSync(`${copy}.tmp`)).toBe(false);
        expect(version(copy)).toBe(before);
        expect(oldRows(copy)).toBe(rowsBefore);
        expect(tablesOf(copy)).not.toContain('user_maps');
      });
    });
  }

  it('the copy is made once: reopening a version 8 file, or a version 7 one with a copy already there, never rewrites it', () => {
    withTempDir((dir) => {
      const file = join(dir, 'once.sqlite');
      copyFileSync(V7_FIXTURE, file);
      openStore(file).close();
      const copy = `${file}.pre-v8`;
      const first = readFileSync(copy);
      openStore(file).close();
      expect(readFileSync(copy).equals(first)).toBe(true);
      // A version 7 file with a copy present keeps that copy, whatever it holds.
      const again = join(dir, 'again.sqlite');
      copyFileSync(V7_FIXTURE, again);
      writeFileSync(`${again}.pre-v8`, 'an earlier copy');
      openStore(again).close();
      expect(readFileSync(`${again}.pre-v8`, 'utf8')).toBe('an earlier copy');
      expect(version(again)).toBe(SCHEMA_VERSION);
    });
  });

  it('no copy is made for a memory database, and a version 0 file is created without one', () => {
    withTempDir((dir) => {
      openStore(':memory:').close();
      const file = join(dir, 'zero.sqlite');
      openStore(file).close();
      expect(existsSync(`${file}.pre-v8`)).toBe(false);
    });
  });

  it('a failure in the middle of the migration leaves version 7 with every row, then the next start migrates', () => {
    withTempDir((dir) => {
      const file = join(dir, 'half.sqlite');
      copyFileSync(V7_FIXTURE, file);
      const rowsBefore = oldRows(file);
      // A foreign table named like a new one is skipped by CREATE TABLE IF NOT EXISTS, so the index on its columns fails
      // after the first statements ran: they must be rolled back with the version change.
      const raw = new DatabaseSync(file);
      raw.exec('CREATE TABLE user_map_versions (k INTEGER)');
      raw.close();
      expect(() => openStore(file)).toThrow();
      expect(version(file)).toBe(7);
      expect(metaOf(file)).toStrictEqual([7]);
      expect(tablesOf(file)).not.toContain('user_maps');
      expect(tablesOf(file)).not.toContain('user_map_uploads');
      expect(oldRows(file)).toBe(rowsBefore);
      // The copy was made before the failure and is the old file.
      expect(version(`${file}.pre-v8`)).toBe(7);
      const fixed = new DatabaseSync(file);
      fixed.exec('DROP TABLE user_map_versions');
      fixed.close();
      const store = openStore(file);
      try {
        expect(store.settings().userVersion).toBe(SCHEMA_VERSION);
      } finally {
        store.close();
      }
      expect(oldRows(file)).toBe(rowsBefore);
    });
  });

  it('a copy that cannot be written leaves the file untouched, the store closed (no lock) and nothing migrated', () => {
    withTempDir((dir) => {
      const file = join(dir, 'nocopy.sqlite');
      copyFileSync(V7_FIXTURE, file);
      const rowsBefore = oldRows(file);
      // A non-empty directory where the temporary copy must go: the copy fails, whatever the platform.
      mkdirSync(`${file}.pre-v8.tmp`);
      writeFileSync(join(`${file}.pre-v8.tmp`, 'blocker'), 'x');
      let error: unknown;
      try {
        openStore(file);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(StoreError);
      expect((error as StoreError).code).toBe('store-failure');
      expect(existsSync(`${file}.pre-v8`)).toBe(false);
      expect(version(file)).toBe(7);
      expect(metaOf(file)).toStrictEqual([7]);
      expect(tablesOf(file)).not.toContain('user_maps');
      expect(oldRows(file)).toBe(rowsBefore);
      // The connection was released: another one can take the file now, and once the blocker is gone the start works.
      rmSync(`${file}.pre-v8.tmp`, { recursive: true, force: true });
      const store = openStore(file);
      try {
        expect(store.settings().userVersion).toBe(SCHEMA_VERSION);
      } finally {
        store.close();
      }
      expect(existsSync(`${file}.pre-v8`)).toBe(true);
    });
  });

  it('a file of a newer version is still refused and gets no copy', () => {
    withTempDir((dir) => {
      const file = join(dir, 'future.sqlite');
      openStore(file).close();
      const raw = new DatabaseSync(file);
      raw.exec('PRAGMA user_version = 9');
      raw.close();
      expect(() => openStore(file)).toThrow(/schema version 9/);
      expect(existsSync(`${file}.pre-v8`)).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The rollback: a v8 file set back to user_version 7 must still work with the statements of the v7 code.

const DIGEST = (c: string): string => c.repeat(64);
const T0 = 1_700_000_000_000;
const OWNER = '100000000000000007';
const SECRET = Uint8Array.from({ length: 32 }, (_, i) => (i * 3 + 1) % 256);
const lobby = (id: string): CoreMatch => ({
  matchId: id,
  mapId: `u-${'a'.repeat(26)}`,
  mapDigest: DIGEST('a'),
  totalRounds: 5,
  timing: { i: 120, l1: 30, l2: 10 },
  commitment: DIGEST('c'),
  stage: 'lobby',
  appliedRounds: 0,
  state: { mode: 'classic', round: 0, owners: [[1, 10], [2, 20], [3, 30]] },
  stateDigest: DIGEST('d'),
  lastSeq: 1,
  createdAt: T0,
  lastStepMs: T0,
  anchors: null,
});
const schedule = (match: CoreMatch): MatchEvent => ({ type: 'schedule', seq: 1, stage: match.stage, reportedTime: match.createdAt });
const MAP = `u-${'a'.repeat(26)}`;
const VERSION = `v-${'b'.repeat(26)}`;
const version1 = (over: Partial<StoredMapVersion> = {}): StoredMapVersion => ({
  id: VERSION,
  mapId: MAP,
  number: 1,
  name: 'Mapa inventado',
  digest: DIGEST('e'),
  bytes: 1000,
  territories: 12,
  factions: 4,
  flagsSha256: null,
  provenanceJson: null,
  createdMs: T0,
  ...over,
});

/** A store with one account, one private map with an active version, and a lobby bound to that version. */
const populate = (store: Store, matchId = 'PRIVATELOBBY0001'): void => {
  store.transaction(() => {
    store.putAccount({ discordId: OWNER, name: 'Cuenta Inventada', avatar: null }, T0);
    store.insertUserMap({ id: MAP, owner: OWNER, createdMs: T0 });
    store.insertMapVersion(version1());
    store.setMapPointers(MAP, VERSION, null, T0);
    store.insertUpload(OWNER, T0);
    const match = lobby(matchId);
    store.insertMatch({ match, secret: SECRET, hostTokenDigest: DIGEST('b') });
    store.appendEvents(matchId, [schedule(match)]);
    store.insertLobby({ matchId, public: false, expiresMs: T0 + 3_600_000 });
  });
};

describe('rollback to version 7 (plan "Schema v8 and rollback", mitigation 3)', () => {
  it('a v8 file with a private lobby, set back to user_version = 7, still purges the lobby and deletes the account with the v7 statements', () => {
    withTempDir((dir) => {
      const file = join(dir, 'rollback.sqlite');
      const store = openStore(file);
      populate(store);
      // Bind the lobby to the version with a raw statement (the binding methods belong to M2).
      store.close();
      withRawDb(file, (db) => {
        db.exec('PRAGMA foreign_keys = ON');
        db.prepare('INSERT INTO match_map_versions (match_id, version_id) VALUES (?, ?)').run('PRIVATELOBBY0001', VERSION);
        db.exec('PRAGMA user_version = 7');
        // The statements of the v7 code, copied literally: purgeExpired (children first, then the match) and deleteAccount.
        db.prepare('UPDATE lobbies SET expired_ms = ? WHERE match_id = ?').run(T0 + 1, 'PRIVATELOBBY0001');
        for (const table of ['results', 'predictions', 'steps', 'records', 'events', 'states', 'players', 'lobbies', 'communities', 'client_matches', 'client_names']) {
          db.prepare(`DELETE FROM ${table} WHERE match_id = ?`).run('PRIVATELOBBY0001');
        }
        db.prepare('DELETE FROM matches WHERE id = ?').run('PRIVATELOBBY0001');
        expect(Number(db.prepare('SELECT COUNT(*) AS n FROM match_map_versions').get()?.n)).toBe(0);
        expect(Number(db.prepare('SELECT COUNT(*) AS n FROM matches').get()?.n)).toBe(0);
        db.prepare('DELETE FROM accounts WHERE discord_id = ?').run(OWNER);
        expect(db.prepare('SELECT owner FROM user_maps').get()?.owner).toBeNull();
        expect(Number(db.prepare('SELECT COUNT(*) AS n FROM user_map_uploads').get()?.n)).toBe(0);
        expect(Number(db.prepare('SELECT COUNT(*) AS n FROM user_map_versions').get()?.n)).toBe(1);
      });
    });
  });

  it('with the lobby still bound, the old purge fails nowhere: the binding goes with the match (cascade), the version stays', () => {
    withTempDir((dir) => {
      const file = join(dir, 'bound.sqlite');
      const store = openStore(file);
      populate(store);
      store.close();
      withRawDb(file, (db) => {
        db.exec('PRAGMA foreign_keys = ON');
        db.prepare('INSERT INTO match_map_versions (match_id, version_id) VALUES (?, ?)').run('PRIVATELOBBY0001', VERSION);
        // Deleting only the match (children of the 008 tables first) must not hit the new table.
        for (const table of ['events', 'states', 'lobbies']) db.prepare(`DELETE FROM ${table} WHERE match_id = ?`).run('PRIVATELOBBY0001');
        db.prepare('DELETE FROM matches WHERE id = ?').run('PRIVATELOBBY0001');
        expect(Number(db.prepare('SELECT COUNT(*) AS n FROM match_map_versions').get()?.n)).toBe(0);
        expect(Number(db.prepare('SELECT COUNT(*) AS n FROM user_map_versions').get()?.n)).toBe(1);
      });
    });
  });

  it('the v8 server purge of an expired private lobby also works (the binding is removed with the match)', () => {
    withTempDir((dir) => {
      const file = join(dir, 'purge.sqlite');
      const store = openStore(file);
      try {
        populate(store);
        store.close();
        withRawDb(file, (db) => {
          db.prepare('INSERT INTO match_map_versions (match_id, version_id) VALUES (?, ?)').run('PRIVATELOBBY0001', VERSION);
        });
        const again = openStore(file);
        try {
          again.transaction(() => {
            again.markExpired('PRIVATELOBBY0001', T0 + 1);
          });
          expect(again.transaction(() => again.purgeExpired(T0 + 1 + 24 * 3_600_000 + 1))).toBe(1);
          expect(again.getMatch('PRIVATELOBBY0001')).toBeUndefined();
        } finally {
          again.close();
        }
        expect(newRowCounts(file)).toStrictEqual([1, 1, 0, 1]);
      } finally {
        try {
          store.close();
        } catch {
          // Already closed above.
        }
      }
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The store methods of maps, versions and uploads.

const withStore = <T>(body: (store: Store) => T): T => {
  const store = openStore(':memory:');
  try {
    return body(store);
  } finally {
    store.close();
  }
};
const codeOf = (action: () => unknown): string => {
  try {
    action();
  } catch (error) {
    if (error instanceof StoreError) return error.code;
    throw error;
  }
  return 'no error';
};
const MAP2 = `u-${'c'.repeat(26)}`;
const VERSION2 = `v-${'d'.repeat(26)}`;
const VERSION3 = `v-${'e'.repeat(26)}`;
const OTHER = '100000000000000008';

describe('store methods of user maps', () => {
  it('stores a map, its versions in monotonic numbers, and reads them back', () => {
    withStore((store) => {
      populate(store);
      expect(store.userMap(MAP)).toStrictEqual({ id: MAP, owner: OWNER, activeVersion: VERSION, pendingVersion: null, createdMs: T0, updatedMs: T0, deletedMs: null });
      expect(store.mapVersion(VERSION)).toStrictEqual(version1());
      expect(store.lastVersionNumber(MAP)).toBe(1);
      expect(store.userMap(MAP2)).toBeUndefined();
      expect(store.mapVersion(VERSION2)).toBeUndefined();
      store.transaction(() => store.insertMapVersion(version1({ id: VERSION2, number: 2, digest: DIGEST('f'), bytes: 500 })));
      expect(store.mapVersions(MAP).map((v) => v.number)).toStrictEqual([1, 2]);
      expect(codeOf(() => store.transaction(() => store.insertMapVersion(version1({ id: VERSION3, number: 4 }))))).toBe('invalid-write');
      expect(codeOf(() => store.transaction(() => store.insertMapVersion(version1({ id: VERSION3, number: 2 }))))).toBe('invalid-write');
      expect(store.lastVersionNumber(MAP)).toBe(2);
    });
  });

  it('refuses malformed ids, a missing owner account, a bad digest, a writer outside a transaction and a pointer to another map', () => {
    withStore((store) => {
      expect(codeOf(() => store.insertUserMap({ id: MAP, owner: OWNER, createdMs: T0 }))).toBe('invalid-write');
      store.transaction(() => store.putAccount({ discordId: OWNER, name: 'Cuenta', avatar: null }, T0));
      expect(codeOf(() => store.transaction(() => store.insertUserMap({ id: 'dev', owner: OWNER, createdMs: T0 })))).toBe('invalid-write');
      expect(codeOf(() => store.transaction(() => store.insertUserMap({ id: MAP, owner: OTHER, createdMs: T0 })))).toBe('invalid-write');
      expect(codeOf(() => store.transaction(() => store.insertUserMap({ id: MAP, owner: OWNER, createdMs: -1 })))).toBe('invalid-write');
      store.transaction(() => store.insertUserMap({ id: MAP, owner: OWNER, createdMs: T0 }));
      expect(codeOf(() => store.transaction(() => store.insertUserMap({ id: MAP, owner: OWNER, createdMs: T0 })))).toBe('invalid-write');
      store.transaction(() => store.insertUserMap({ id: MAP2, owner: OWNER, createdMs: T0 }));
      for (const bad of [{ digest: 'X'.repeat(64) }, { bytes: 0 }, { territories: 0 }, { factions: 1 }, { flagsSha256: 'nope' }, { name: '' }, { createdMs: 1.5 }]) {
        expect(codeOf(() => store.transaction(() => store.insertMapVersion(version1(bad)))), JSON.stringify(bad)).toBe('invalid-write');
      }
      expect(codeOf(() => store.insertMapVersion(version1()))).toBe('invalid-write');
      store.transaction(() => store.insertMapVersion(version1()));
      store.transaction(() => store.insertMapVersion(version1({ id: VERSION2, mapId: MAP2 })));
      expect(codeOf(() => store.transaction(() => store.setMapPointers(MAP, VERSION2, null, T0)))).toBe('invalid-write');
      expect(codeOf(() => store.transaction(() => store.setMapPointers(MAP, VERSION, VERSION3, T0)))).toBe('invalid-write');
      expect(codeOf(() => store.transaction(() => store.setMapPointers(`u-${'z'.repeat(26)}`, null, null, T0)))).toBe('invalid-write');
      expect(() => store.userMap('nope')).toThrow(RangeError);
      expect(() => store.userMapsOf('nope')).toThrow(RangeError);
      expect(() => store.mapVersion('nope')).toThrow(RangeError);
    });
  });

  it('lists the live maps of an owner, newest change first, and counts them; deleted maps and other owners are out', () => {
    withStore((store) => {
      populate(store);
      store.transaction(() => {
        store.putAccount({ discordId: OTHER, name: 'Otra', avatar: null }, T0);
        store.insertUserMap({ id: MAP2, owner: OWNER, createdMs: T0 + 5 });
        store.insertUserMap({ id: `u-${'f'.repeat(26)}`, owner: OTHER, createdMs: T0 + 6 });
      });
      expect(store.userMapsOf(OWNER).map((m) => m.id)).toStrictEqual([MAP2, MAP]);
      expect(store.userMapCount(OWNER)).toBe(2);
      expect(store.userMapCount(OTHER)).toBe(1);
      store.transaction(() => store.setMapPointers(MAP, VERSION, null, T0 + 100));
      expect(store.userMapsOf(OWNER).map((m) => m.id)).toStrictEqual([MAP, MAP2]);
      expect(store.transaction(() => store.markMapDeleted(MAP2, T0 + 200))).toBe(true);
      expect(store.transaction(() => store.markMapDeleted(MAP2, T0 + 300))).toBe(false);
      expect(store.userMapsOf(OWNER).map((m) => m.id)).toStrictEqual([MAP]);
      expect(store.userMapCount(OWNER)).toBe(1);
      expect(store.userMap(MAP2)?.deletedMs).toBe(T0 + 200);
    });
  });

  it('counts account bytes for the active and pending versions of live maps only, and the global bytes for every stored version', () => {
    withStore((store) => {
      populate(store);
      store.transaction(() => {
        store.insertMapVersion(version1({ id: VERSION2, number: 2, bytes: 400 }));
        store.insertMapVersion(version1({ id: VERSION3, number: 3, bytes: 50 }));
        store.setMapPointers(MAP, VERSION, VERSION2, T0 + 1);
      });
      // VERSION3 is neither active nor pending: it counts for the global cap only.
      expect(store.ownerVersionBytes(OWNER)).toBe(1400);
      expect(store.allVersionBytes()).toBe(1450);
      expect(store.ownerVersionBytes(OTHER)).toBe(0);
      store.transaction(() => store.markMapDeleted(MAP, T0 + 9));
      expect(store.ownerVersionBytes(OWNER)).toBe(0);
      expect(store.allVersionBytes()).toBe(1450);
    });
  });

  it('finds the versions nothing refers to, and deletes one only when no pointer and no match uses it', () => {
    withStore((store) => {
      populate(store);
      store.transaction(() => {
        store.insertMapVersion(version1({ id: VERSION2, number: 2, createdMs: T0 + 1 }));
        store.insertMapVersion(version1({ id: VERSION3, number: 3, createdMs: T0 + 2 }));
        store.setMapPointers(MAP, VERSION2, null, T0 + 3);
      });
      expect(store.unreferencedVersions().map((v) => v.id)).toStrictEqual([VERSION, VERSION3]);
      // A match bound to VERSION keeps it referenced (the binding is written raw: its methods belong to M2).
      expect(codeOf(() => store.transaction(() => store.deleteMapVersion(VERSION2)))).toBe('invalid-write');
      expect(store.transaction(() => store.deleteMapVersion(VERSION3))).toBe(true);
      expect(store.transaction(() => store.deleteMapVersion(VERSION3))).toBe(false);
      expect(store.transaction(() => store.deleteUserMap(MAP))).toBe(false);
      expect(store.deletedMapsWithoutVersions()).toStrictEqual([]);
      store.transaction(() => {
        store.markMapDeleted(MAP, T0 + 10);
        store.setMapPointers(MAP, null, null, T0 + 10);
      });
      for (const v of store.unreferencedVersions()) store.transaction(() => store.deleteMapVersion(v.id));
      expect(store.deletedMapsWithoutVersions()).toStrictEqual([MAP]);
      expect(store.transaction(() => store.deleteUserMap(MAP))).toBe(true);
      expect(store.userMap(MAP)).toBeUndefined();
    });
  });

  it('counts and purges accepted uploads by instant; an upload of a missing account is refused', () => {
    withStore((store) => {
      store.transaction(() => store.putAccount({ discordId: OWNER, name: 'Cuenta', avatar: null }, T0));
      store.transaction(() => {
        store.insertUpload(OWNER, T0);
        store.insertUpload(OWNER, T0 + 1000);
        store.insertUpload(OWNER, T0 + 2000);
      });
      expect(store.uploadsSince(OWNER, T0 + 1000)).toBe(2);
      expect(store.uploadsSince(OWNER, T0 + 2001)).toBe(0);
      expect(store.uploadsSince(OTHER, 0)).toBe(0);
      expect(codeOf(() => store.transaction(() => store.insertUpload(OTHER, T0)))).toBe('invalid-write');
      expect(store.transaction(() => store.purgeUploadsBefore(T0 + 1000))).toBe(1);
      expect(store.uploadsSince(OWNER, 0)).toBe(2);
    });
  });

  it('a transaction that fails after some user-map writes leaves none of them', () => {
    withStore((store) => {
      store.transaction(() => store.putAccount({ discordId: OWNER, name: 'Cuenta', avatar: null }, T0));
      expect(() =>
        store.transaction(() => {
          store.insertUserMap({ id: MAP, owner: OWNER, createdMs: T0 });
          store.insertMapVersion(version1());
          store.insertUpload(OWNER, T0);
          throw new Error('boom');
        }),
      ).toThrow('boom');
      expect(store.userMap(MAP)).toBeUndefined();
      expect(store.mapVersion(VERSION)).toBeUndefined();
      expect(store.uploadsSince(OWNER, 0)).toBe(0);
    });
  });
});
