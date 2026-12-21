import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SCHEMA_V7_ADDITIONS, SCHEMA_VERSION, TABLES } from '../src/store/schema';
import { openStore } from '../src/store/sqlite';
import { dumpRows, withRawDb } from './helpers/db-scan';

// Spec 049 schema version 7 (plan PD2): one additive index, `results_by_player (player_id, match_id)`, for the profile reads. No
// table, no column and no row changes: a file of version 1 to 6 is upgraded in place by adding that index and nothing else.

const V1_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'v1-database.db');
const V4_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'v4-database.db');

const withTempDir = (body: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrg-v7-'));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A file as the 048 code leaves it: a version 7 file without the index, back at version 6. */
const makeV6 = (file: string): void => {
  openStore(file).close();
  const db = new DatabaseSync(file);
  try {
    db.exec('DROP INDEX results_by_player');
    db.exec('PRAGMA user_version = 6');
  } finally {
    db.close();
  }
};

const version = (file: string): number => withRawDb(file, (db) => Number(db.prepare('PRAGMA user_version').get()?.user_version));
const metaOf = (file: string): number[] => withRawDb(file, (db) => db.prepare('SELECT schema_version FROM meta').all().map((r) => Number(r.schema_version)));
const indexesOf = (file: string): string[] =>
  withRawDb(file, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => String(r.name)));
const columnsOf = (file: string, index: string): string[] => withRawDb(file, (db) => db.prepare(`PRAGMA index_info(${index})`).all().map((r) => String(r.name)));

describe('schema version 7 (spec 049)', () => {
  it('the index is the only addition of version 7 (the version is 8 since spec 052)', () => {
    expect(SCHEMA_VERSION).toBe(8);
    expect(SCHEMA_V7_ADDITIONS).toStrictEqual(['CREATE INDEX IF NOT EXISTS results_by_player ON results (player_id, match_id)']);
    expect(TABLES).toHaveLength(21);
  });

  it('a new file is at version 8, meta says 8 and results_by_player covers (player_id, match_id)', () => {
    withTempDir((dir) => {
      const file = join(dir, 'new.sqlite');
      const store = openStore(file);
      expect(store.settings().userVersion).toBe(8);
      store.close();
      expect(version(file)).toBe(8);
      expect(metaOf(file)).toStrictEqual([8]);
      expect(indexesOf(file)).toContain('results_by_player');
      expect(columnsOf(file, 'results_by_player')).toStrictEqual(['player_id', 'match_id']);
    });
  });

  for (const [label, prepare, before] of [
    ['a version 1 file (008)', (file: string) => copyFileSync(V1_FIXTURE, file), 1],
    ['a version 4 file (fixture)', (file: string) => copyFileSync(V4_FIXTURE, file), 4],
    ['a version 6 file (048)', makeV6, 6],
  ] as const) {
    it(`${label} is upgraded in place: every row of every table is byte-equal, meta included, and the index is added`, () => {
      withTempDir((dir) => {
        const file = join(dir, 'old.sqlite');
        prepare(file);
        expect(version(file)).toBe(before);
        expect(indexesOf(file)).not.toContain('results_by_player');
        const rowsBefore = withRawDb(file, dumpRows);
        const metaBefore = metaOf(file);
        const store = openStore(file);
        try {
          expect(store.settings().userVersion).toBe(8);
        } finally {
          store.close();
        }
        expect(version(file)).toBe(8);
        expect(metaOf(file)).toStrictEqual(metaBefore);
        // Every table the old file had keeps its rows (the tables of the versions in between are added empty).
        const rowsAfter = JSON.parse(withRawDb(file, dumpRows)) as [string, unknown[]][];
        for (const [table, rows] of JSON.parse(rowsBefore) as [string, unknown[]][]) expect(rowsAfter.find(([t]) => t === table)?.[1], table).toStrictEqual(rows);
        expect(columnsOf(file, 'results_by_player')).toStrictEqual(['player_id', 'match_id']);
      });
    });

    it(`the upgrade of ${label} is one transaction: a failure leaves the old version and the old rows`, () => {
      withTempDir((dir) => {
        const file = join(dir, 'old.sqlite');
        prepare(file);
        // A table of the index's name makes the version 7 statement fail, after the earlier additions of the same transaction.
        const raw = new DatabaseSync(file);
        raw.exec('CREATE TABLE results_by_player (k INTEGER)');
        raw.close();
        const kept = withRawDb(file, dumpRows);
        expect(() => openStore(file)).toThrow();
        expect(version(file)).toBe(before);
        expect(withRawDb(file, dumpRows)).toBe(kept);
        if (before < 6) expect(withRawDb(file, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('accounts', 'sessions')").all())).toStrictEqual([]);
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
