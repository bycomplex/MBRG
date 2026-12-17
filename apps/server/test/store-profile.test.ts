import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { ResultRow } from '../src/core/scoring';
import { READ_SQL, accountAvatarsSql, accountNamesSql, openStore } from '../src/store/sqlite';
import type { Store } from '../src/store/store';
import { id, put, T0 } from './helpers/history-rows';

// Spec 049 T2: the two reads of the store behind the avatars and the profile. `accountAvatars` resolves a page of Discord ids in
// one statement (FR-844..FR-846, NFR-239); `playerProfileData` reads the owner's counted matches and the totals of their players
// in two statements, through `results_by_player`, over finished matches only (FR-854, NFR-238, NFR-239).

const ANA = '123456789012345678';
const BEN = '223456789012345678';
const CAL = '323456789012345678';
const AVATAR_A = 'a1'.repeat(16);
const AVATAR_B = `a_${'b2'.repeat(16)}`;
const player = (discordId: string): string => `discord:${discordId}`;

const withStore = <T>(body: (store: Store) => T): T => {
  const store = openStore(':memory:');
  try {
    return body(store);
  } finally {
    store.close();
  }
};

/** Counts the statements the adapter really prepares (a store wrapper would only count its own calls). */
const countPrepares = (run: () => void): number => {
  let n = 0;
  const proto = DatabaseSync.prototype as unknown as Record<string, unknown>;
  const original = proto.prepare as (...args: unknown[]) => unknown;
  proto.prepare = function (this: unknown, ...args: unknown[]) {
    n += 1;
    return original.apply(this, args);
  };
  try {
    run();
  } finally {
    proto.prepare = original;
  }
  return n;
};

const account = (store: Store, discordId: string, avatar: string | null, name = 'Ana'): void => {
  store.transaction(() => store.putAccount({ discordId, name, avatar }, T0));
};
const results = (store: Store, matchId: string, rows: readonly ResultRow[]): void => {
  store.transaction(() => store.putResults(matchId, rows));
};
const victim = (playerId: string, round: number, correct: boolean, points: number): ResultRow => ({ playerId, kind: 'victim', round, choice: 3, correct, points });
const absorber = (playerId: string, round: number, correct: boolean, points: number): ResultRow => ({ playerId, kind: 'absorber', round, choice: 2, correct, points });
const winner = (playerId: string, correct: boolean, points: number): ResultRow => ({ playerId, kind: 'winner', round: 0, choice: 4, correct, points });

describe('FR-844 FR-846 the avatars of a page of accounts', () => {
  it('FR-844 gives the avatar of each account that has one, keyed by Discord id, and nothing for the others', () => {
    withStore((store) => {
      account(store, ANA, AVATAR_A);
      account(store, BEN, null);
      account(store, CAL, AVATAR_B);
      const found = store.accountAvatars([ANA, BEN, CAL, '423456789012345678']);
      expect([...found.entries()].sort()).toStrictEqual([[ANA, AVATAR_A], [CAL, AVATAR_B]]);
    });
  });

  it('FR-846 an updated avatar is served at once, and a deleted account serves none', () => {
    withStore((store) => {
      account(store, ANA, AVATAR_A);
      account(store, ANA, AVATAR_B);
      expect(store.accountAvatars([ANA]).get(ANA)).toBe(AVATAR_B);
      account(store, ANA, null);
      expect(store.accountAvatars([ANA]).size).toBe(0);
      account(store, ANA, AVATAR_A);
      store.transaction(() => store.deleteAccount(ANA));
      expect(store.accountAvatars([ANA]).size).toBe(0);
    });
  });

  it('NFR-239 a page is one statement, with 1 and with 500 ids, repeated ids counted once; no ids is none', () => {
    withStore((store) => {
      account(store, ANA, AVATAR_A);
      const many = Array.from({ length: 500 }, (_, i) => `1${String(i).padStart(17, '0')}`);
      expect(countPrepares(() => store.accountAvatars([ANA]))).toBe(1);
      expect(countPrepares(() => store.accountAvatars([ANA, ...many]))).toBe(1);
      expect(countPrepares(() => store.accountAvatars([ANA, ANA, ANA]))).toBe(1);
      expect(countPrepares(() => expect(store.accountAvatars([]).size).toBe(0))).toBe(0);
    });
  });

  it('NFR-239 a very long list goes in groups of 1,000 ids, still correct', () => {
    withStore((store) => {
      account(store, ANA, AVATAR_A);
      account(store, CAL, AVATAR_B);
      const many = Array.from({ length: 1500 }, (_, i) => `5${String(i).padStart(17, '0')}`);
      const ids = [ANA, ...many, CAL];
      expect(countPrepares(() => void store.accountAvatars(ids))).toBe(2);
      expect([...store.accountAvatars(ids).entries()].sort()).toStrictEqual([[ANA, AVATAR_A], [CAL, AVATAR_B]]);
    });
  });

  it('FR-844 an id that is not 17 to 20 digits is a RangeError, and nothing but the account table is read', () => {
    withStore((store) => {
      for (const bad of ['12', 'discord:123456789012345678', '1234567890123456789012', '12345678901234567a', '']) expect(() => store.accountAvatars([bad]), bad).toThrow(RangeError);
      expect(() => store.accountAvatars([5 as unknown as string])).toThrow(RangeError);
      const sql = accountAvatarsSql(3);
      expect(sql).toMatch(/FROM accounts\b/);
      expect(sql).not.toMatch(/\b(sessions|pending_signins|results|matches|records|predictions|states|events)\b/);
      expect(sql).toMatch(/avatar IS NOT NULL/);
    });
  });
});

describe('FR-854 FR-855 FR-856 the profile data of a player', () => {
  it('FR-854 only finished matches count: a match in any other stage with result rows is never read', () => {
    withStore((store) => {
      put(store, { id: id('a'), at: T0 + 1000 });
      put(store, { id: id('b'), stage: 'phase-1', at: T0 + 2000 });
      put(store, { id: id('c'), stage: 'halted', at: T0 + 3000 });
      put(store, { id: id('d'), stage: 'locked', at: T0 + 4000 });
      put(store, { id: id('e'), stage: 'lobby', at: T0 + 5000 });
      for (const matchId of [id('a'), id('b'), id('c'), id('d')]) results(store, matchId, [victim(player(ANA), 1, true, 3), victim(player(BEN), 1, false, 0)]);
      const data = store.playerProfileData(player(ANA));
      expect(data.matches).toStrictEqual([{ matchId: id('a'), mapId: 'dev', finishedAt: T0 + 1000, points: 3, correct: 1, scored: 1 }]);
      expect(data.totals.map((t) => t.matchId)).toStrictEqual([id('a'), id('a')]);
    });
  });

  it('FR-855 aggregates the owner per match (points, correct rows, scored rows) and lists the total of every scored player', () => {
    withStore((store) => {
      put(store, { id: id('a'), at: T0 + 1000, map: 'spain-provinces' });
      results(store, id('a'), [
        victim(player(ANA), 1, true, 3),
        absorber(player(ANA), 2, false, 0),
        winner(player(ANA), true, 4),
        victim(player(BEN), 1, false, 0),
        absorber(player(BEN), 2, true, 2),
        victim(player(CAL), 1, true, 3),
      ]);
      const data = store.playerProfileData(player(ANA));
      expect(data.matches).toStrictEqual([{ matchId: id('a'), mapId: 'spain-provinces', finishedAt: T0 + 1000, points: 7, correct: 2, scored: 3 }]);
      expect(data.totals.map((t) => t.total).sort((x, y) => x - y)).toStrictEqual([2, 3, 7]);
      expect(data.totals.every((t) => t.matchId === id('a'))).toBe(true);
    });
  });

  it('FR-857 a 0-point player still counts (a scored row exists), and a player with no result row has no data', () => {
    withStore((store) => {
      put(store, { id: id('a'), at: T0 + 1000 });
      results(store, id('a'), [victim(player(ANA), 1, false, 0), victim(player(BEN), 1, true, 3)]);
      expect(store.playerProfileData(player(ANA)).matches).toStrictEqual([{ matchId: id('a'), mapId: 'dev', finishedAt: T0 + 1000, points: 0, correct: 0, scored: 1 }]);
      expect(store.playerProfileData(player(CAL))).toStrictEqual({ matches: [], totals: [] });
    });
  });

  it('FR-856 the matches come in history order: newest finish first, then match id ascending', () => {
    withStore((store) => {
      for (const [matchId, at] of [['b', T0 + 5], ['a', T0 + 5], ['c', T0 + 9], ['d', T0 + 1]] as const) {
        put(store, { id: id(matchId), at });
        results(store, id(matchId), [victim(player(ANA), 1, true, 3)]);
      }
      expect(store.playerProfileData(player(ANA)).matches.map((m) => m.matchId)).toStrictEqual([id('c'), id('a'), id('b'), id('d')]);
    });
  });

  it('FR-853 the data is that of the one player asked: another player\'s matches and totals of unrelated matches are not read', () => {
    withStore((store) => {
      put(store, { id: id('a'), at: T0 + 1 });
      put(store, { id: id('b'), at: T0 + 2 });
      results(store, id('a'), [victim(player(ANA), 1, true, 3)]);
      results(store, id('b'), [victim(player(BEN), 1, true, 3)]);
      const data = store.playerProfileData(player(ANA));
      expect(data.matches.map((m) => m.matchId)).toStrictEqual([id('a')]);
      expect(data.totals.map((t) => t.matchId)).toStrictEqual([id('a')]);
    });
  });

  it('NFR-239 two statements whatever the stored matches: 10, 300 and an unrelated 1,000', () => {
    withStore((store) => {
      const play = (from: number, to: number, who: string): void => {
        for (let i = from; i < to; i++) {
          const matchId = `${who}${String(i).padStart(5, '0')}`.padEnd(16, 'y');
          put(store, { id: matchId, at: T0 + i });
          results(store, matchId, [victim(player(who === 'x' ? ANA : BEN), 1, true, 3), winner(player(CAL), false, 0)]);
        }
      };
      play(0, 10, 'x');
      const first = countPrepares(() => void store.playerProfileData(player(ANA)));
      play(10, 300, 'x');
      play(0, 1000, 'y');
      const second = countPrepares(() => expect(store.playerProfileData(player(ANA)).matches).toHaveLength(300));
      expect(first).toBe(2);
      expect(second).toBe(2);
    });
  });

  it('FR-854 a malformed player id is a RangeError', () => {
    withStore((store) => {
      for (const bad of ['', ANA, 'player:abc', 'discord:12', 'discord:1234567890123456789012']) expect(() => store.playerProfileData(bad), bad).toThrow(RangeError);
    });
  });

  it('FR-854 NFR-238 the two statements read matches and results only: never the records, predictions, states, events or the secret', () => {
    for (const sql of [READ_SQL.profileMatches, READ_SQL.profileTotals]) {
      expect(sql).not.toMatch(/\b(records|predictions|states|events|steps|players|accounts|sessions|communities|client_names|client_matches|lobbies)\b/);
      expect(sql).not.toMatch(/\b(secret|host_token_digest|commitment|owners_json)\b/);
      expect(sql).toMatch(/\bstage = 'finished'/);
    }
  });

  it('NFR-239 both statements are planned through results_by_player and never scan the results', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-profile-plan-'));
    try {
      const file = join(dir, 'plan.sqlite');
      openStore(file).close();
      const db = new DatabaseSync(file);
      try {
        for (const [name, sql] of [['matches', READ_SQL.profileMatches], ['totals', READ_SQL.profileTotals]] as const) {
          const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(player(ANA)).map((r) => String(r.detail));
          const text = `${name}: ${plan.join(' | ')}`;
          expect(plan.some((d) => /results_by_player/.test(d)), text).toBe(true);
          expect(plan.filter((d) => /\bSCAN\b/.test(d)), text).toStrictEqual([]);
        }
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('048 follow-up: the display names of a page of accounts', () => {
  it('gives the name of each account that exists, keyed by Discord id, live (a rename shows, a deleted account gives none)', () => {
    withStore((store) => {
      account(store, ANA, null, 'Ana');
      account(store, BEN, AVATAR_A, 'Ben');
      expect([...store.accountNames([ANA, BEN, CAL]).entries()].sort()).toStrictEqual([[ANA, 'Ana'], [BEN, 'Ben']]);
      account(store, ANA, null, 'Ana Nueva');
      expect(store.accountNames([ANA]).get(ANA)).toBe('Ana Nueva');
      store.transaction(() => store.deleteAccount(ANA));
      expect(store.accountNames([ANA]).size).toBe(0);
    });
  });

  it('is one statement for a page (repeated ids counted once), none for no ids, groups of 1,000, and refuses a bad id', () => {
    withStore((store) => {
      account(store, ANA, null, 'Ana');
      const many = Array.from({ length: 500 }, (_, i) => `1${String(i).padStart(17, '0')}`);
      expect(countPrepares(() => store.accountNames([ANA, ...many, ANA]))).toBe(1);
      expect(countPrepares(() => expect(store.accountNames([]).size).toBe(0))).toBe(0);
      const long = Array.from({ length: 1500 }, (_, i) => `5${String(i).padStart(17, '0')}`);
      expect(countPrepares(() => void store.accountNames([ANA, ...long]))).toBe(2);
      for (const bad of ['12', 'discord:123456789012345678', '12345678901234567a', '']) expect(() => store.accountNames([bad]), bad).toThrow(RangeError);
      const sql = accountNamesSql(3);
      expect(sql).toMatch(/FROM accounts\b/);
      expect(sql).not.toMatch(/\b(sessions|pending_signins|results|matches|records|predictions|states|events|client_names|players)\b/);
    });
  });
});
