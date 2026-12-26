import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SCHEMA_V5_ADDITIONS, SCHEMA_V6_ADDITIONS, SCHEMA_VERSION, TABLES } from '../src/store/schema';
import { openStore } from '../src/store/sqlite';
import { credentialTextColumns, dumpRows, listColumns, withRawDb } from './helpers/db-scan';

// Spec 048 schema version 6: three tables (`accounts`, `sessions`, `pending_signins`) and their indexes. A file of version 1 to 5
// is upgraded in place by adding storage only: no row of an existing table is written, `meta` included.

const V1_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'v1-database.db');
const V4_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'v4-database.db');

const withTempDir = (body: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrg-v6-'));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A file as the 024 code leaves it: the version 4 fixture plus the version 5 table with one row. */
const makeV5 = (file: string): void => {
  copyFileSync(V4_FIXTURE, file);
  const db = new DatabaseSync(file);
  try {
    db.exec('BEGIN');
    for (const statement of SCHEMA_V5_ADDITIONS) db.exec(statement);
    const match = db.prepare('SELECT id FROM matches LIMIT 1').get();
    if (match !== undefined) db.prepare('INSERT INTO communities (match_id, community) VALUES (?, ?)').run(String(match.id), 'c'.repeat(64));
    db.exec('PRAGMA user_version = 5');
    db.exec('COMMIT');
  } finally {
    db.close();
  }
};

const version = (file: string): number => withRawDb(file, (db) => Number(db.prepare('PRAGMA user_version').get()?.user_version));
const metaOf = (file: string): number[] => withRawDb(file, (db) => db.prepare('SELECT schema_version FROM meta').all().map((r) => Number(r.schema_version)));
const NEW_TABLES = ['accounts', 'sessions', 'pending_signins'];

describe('schema version 6 (spec 048)', () => {
  it('the version is 8 since spec 052 (6 added) and the new storage is accounts, sessions and pending_signins', () => {
    for (const table of NEW_TABLES) expect(TABLES).toContain(table);
    expect(SCHEMA_V6_ADDITIONS.length).toBeGreaterThanOrEqual(3);
  });

  it('a new file has the three tables with the planned columns, keys and indexes, and meta says 6', () => {
    withTempDir((dir) => {
      const file = join(dir, 'new.sqlite');
      const store = openStore(file);
      expect(store.settings().userVersion).toBe(SCHEMA_VERSION);
      for (const table of NEW_TABLES) expect(store.tables()).toContain(table);
      store.close();
      expect(version(file)).toBe(SCHEMA_VERSION);
      expect(metaOf(file)).toStrictEqual([SCHEMA_VERSION]);
      const columns = withRawDb(file, listColumns);
      expect(columns.accounts).toStrictEqual(['discord_id', 'name', 'avatar', 'created_ms', 'last_ms']);
      expect(columns.sessions).toStrictEqual(['token_digest', 'discord_id', 'expires_ms']);
      expect(columns.pending_signins).toStrictEqual(['state_digest', 'browser_digest', 'verifier', 'return_to', 'expires_ms']);
      const primary = (table: string): string[] => withRawDb(file, (db) => db.prepare(`PRAGMA table_info(${table})`).all().filter((c) => Number(c.pk) > 0).map((c) => String(c.name)));
      expect(primary('accounts')).toStrictEqual(['discord_id']);
      expect(primary('sessions')).toStrictEqual(['token_digest']);
      expect(primary('pending_signins')).toStrictEqual(['state_digest']);
      const foreign = withRawDb(file, (db) => db.prepare('PRAGMA foreign_key_list(sessions)').all().map((r) => [String(r.table), String(r.from), String(r.to), String(r.on_delete)]));
      expect(foreign).toStrictEqual([['accounts', 'discord_id', 'discord_id', 'CASCADE']]);
      const indexes = (table: string): string[] =>
        withRawDb(file, (db) => db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map((r) => String(r.name)));
      expect(indexes('sessions')).toStrictEqual(['sessions_by_account', 'sessions_by_expiry']);
      expect(indexes('pending_signins')).toStrictEqual(['pending_signins_by_expiry']);
    });
  });

  it('NFR-231 no column holds a token, a code or a secret as text: sessions and states are stored as digests', () => {
    withTempDir((dir) => {
      const file = join(dir, 'new.sqlite');
      openStore(file).close();
      expect(withRawDb(file, (db) => credentialTextColumns(listColumns(db)))).toStrictEqual([]);
      const columns = withRawDb(file, listColumns);
      expect(columns.sessions).toContain('token_digest');
      expect(columns.pending_signins).toContain('state_digest');
      expect(columns.pending_signins).toContain('browser_digest');
    });
  });

  for (const [label, prepare, before] of [
    ['a version 1 file (008)', (file: string) => copyFileSync(V1_FIXTURE, file), 1],
    ['a version 4 file (fixture)', (file: string) => copyFileSync(V4_FIXTURE, file), 4],
    ['a version 5 file (024)', makeV5, 5],
  ] as const) {
    it(`${label} is upgraded in place: every existing row of every table is byte-equal, meta included, and the new tables are empty`, () => {
      withTempDir((dir) => {
        const file = join(dir, 'old.sqlite');
        prepare(file);
        expect(version(file)).toBe(before);
        const rowsBefore = withRawDb(file, dumpRows);
        const metaBefore = metaOf(file);
        const store = openStore(file);
        try {
          expect(store.settings().userVersion).toBe(SCHEMA_VERSION);
          for (const table of NEW_TABLES) expect(store.tables()).toContain(table);
        } finally {
          store.close();
        }
        expect(version(file)).toBe(SCHEMA_VERSION);
        expect(metaOf(file)).toStrictEqual(metaBefore);
        const rowsAfter = JSON.parse(withRawDb(file, dumpRows)) as [string, unknown[]][];
        const old = JSON.parse(rowsBefore) as [string, unknown[]][];
        for (const [table, rows] of old) expect(rowsAfter.find(([t]) => t === table)?.[1], table).toStrictEqual(rows);
        for (const table of NEW_TABLES) expect(rowsAfter.find(([t]) => t === table)?.[1], table).toStrictEqual([]);
      });
    });

    it(`the upgrade of ${label} is one transaction: a failure leaves the old version and the old rows`, () => {
      withTempDir((dir) => {
        const file = join(dir, 'old.sqlite');
        prepare(file);
        // An index of the same name makes a version 6 statement fail, after earlier additions of the same transaction.
        const raw = new DatabaseSync(file);
        raw.exec('CREATE INDEX pending_signins ON memo (created_ms)');
        raw.close();
        const kept = withRawDb(file, dumpRows);
        expect(() => openStore(file)).toThrow();
        expect(version(file)).toBe(before);
        expect(withRawDb(file, dumpRows)).toBe(kept);
        const left = withRawDb(file, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('accounts', 'sessions')").all());
        expect(left).toStrictEqual([]);
      });
    });
  }

  it('a file of an unknown newer version is still refused', () => {
    withTempDir((dir) => {
      const file = join(dir, 'future.sqlite');
      openStore(file).close();
      const raw = new DatabaseSync(file);
      raw.exec('PRAGMA user_version = 9');
      raw.close();
      expect(() => openStore(file)).toThrow(/schema version 9/);
    });
  });
});
