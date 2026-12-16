import { encodeProfile } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import { profileOf } from '../src/core/profile';
import type { MatchTotal, ProfileAccount, ProfileMatchRow } from '../src/core/profile';

// Spec 049 T2: the pure profile of one account from its counted matches (FR-854..FR-857). The store reads the rows; nothing here
// touches storage, a clock or a pending round.

const AVATAR = 'ab'.repeat(16);
const ACCOUNT: ProfileAccount = { discordId: '123456789012345678', name: 'Ana', avatar: AVATAR, createdMs: 1_700_000_000_000 };
const T = 1_800_000_000_000;

const mine = (matchId: string, points: number, correct: number, scored: number, finishedAt = T, mapId = 'spain-provinces'): ProfileMatchRow => ({
  matchId,
  mapId,
  finishedAt,
  points,
  correct,
  scored,
});
/** The final totals of a match, one per scored player (the profile owner's among them). */
const totals = (matchId: string, ...all: number[]): MatchTotal[] => all.map((total) => ({ matchId, total }));

describe('FR-857 a profile with no counted match', () => {
  it('FR-857 has zero counts, no best rank and no recent match', () => {
    expect(profileOf(ACCOUNT, [], [])).toStrictEqual({
      discordId: ACCOUNT.discordId,
      name: 'Ana',
      avatar: AVATAR,
      createdAt: ACCOUNT.createdMs,
      stats: { matchesPlayed: 0, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 },
      recentMatches: [],
    });
  });

  it('FR-857 the totals of matches the owner did not play change nothing', () => {
    expect(profileOf(ACCOUNT, [], totals('other', 5, 3)).stats.matchesPlayed).toBe(0);
  });

  it('FR-845 an account without an avatar has no avatar member', () => {
    const reply = profileOf({ ...ACCOUNT, avatar: null }, [], []);
    expect('avatar' in reply).toBe(false);
    expect(Object.keys(reply)).toStrictEqual(['discordId', 'name', 'createdAt', 'stats', 'recentMatches']);
  });
});

describe('FR-855 the statistics', () => {
  it('FR-855 sums matches, hits, scored predictions and points over the counted matches', () => {
    const reply = profileOf(
      ACCOUNT,
      [mine('a', 14, 5, 9, T + 2), mine('b', 6, 2, 9, T + 1)],
      [...totals('a', 14, 20, 3), ...totals('b', 6, 6, 1)],
    );
    // Match a: 14 behind a 20 is rank 2; match b: 6 tied with a 6 at the top is rank 1 and a win.
    expect(reply.stats).toStrictEqual({ matchesPlayed: 2, correctPredictions: 7, scoredPredictions: 18, bestRank: 1, wins: 1, totalPoints: 20 });
  });

  it('FR-855 the rank is the competition rank: equal totals share it and the next rank is skipped', () => {
    const rows = [mine('a', 10, 3, 9), mine('b', 5, 1, 9, T - 1)];
    const reply = profileOf(ACCOUNT, rows, [...totals('a', 10, 10, 5), ...totals('b', 10, 10, 5)]);
    expect(reply.recentMatches.map((m) => [m.matchId, m.rank])).toStrictEqual([['a', 1], ['b', 3]]);
    expect(reply.stats.bestRank).toBe(1);
  });

  it('FR-855 the best rank is the lowest rank reached over all the counted matches, not only the recent ones', () => {
    const rows = Array.from({ length: 7 }, (_, i) => mine(`m${i}`, i === 6 ? 9 : 1, 1, 2, T - i));
    const all = rows.flatMap((r) => totals(r.matchId, r.points, r.points === 9 ? 4 : 8));
    const reply = profileOf(ACCOUNT, rows, all);
    expect(reply.recentMatches).toHaveLength(5);
    expect(reply.stats.bestRank).toBe(1);
    expect(reply.stats.wins).toBe(1);
    expect(reply.recentMatches.every((m) => m.rank === 2)).toBe(true);
  });

  it('FR-855 a win is the top total, above 0, and a tie at the top is a win for each', () => {
    const reply = profileOf(
      ACCOUNT,
      [mine('a', 8, 2, 4, T + 3), mine('b', 8, 2, 4, T + 2), mine('c', 8, 2, 4, T + 1)],
      [...totals('a', 8, 8, 1), ...totals('b', 8, 9), ...totals('c', 8)],
    );
    expect(reply.stats.wins).toBe(2);
    expect(reply.recentMatches.map((m) => m.rank)).toStrictEqual([1, 2, 1]);
  });

  it('FR-855 a 0-point match counts as played and scored, has rank 1 when everyone has 0, and is never a win', () => {
    const reply = profileOf(ACCOUNT, [mine('z', 0, 0, 3)], totals('z', 0, 0));
    expect(reply.stats).toStrictEqual({ matchesPlayed: 1, correctPredictions: 0, scoredPredictions: 3, bestRank: 1, wins: 0, totalPoints: 0 });
    expect(reply.recentMatches).toStrictEqual([{ matchId: 'z', mapId: 'spain-provinces', finishedAt: T, playerCount: 2, rank: 1, points: 0, correct: 0, scored: 3 }]);
  });
});

describe('FR-856 the recent matches', () => {
  it('FR-856 lists at most 5, newest finish first, then match id ascending, whatever the order of the input', () => {
    const rows = [mine('d', 1, 1, 1, T + 5), mine('b', 1, 1, 1, T + 9), mine('a', 1, 1, 1, T + 9), mine('c', 1, 1, 1, T + 1), mine('e', 1, 1, 1, T + 2), mine('f', 1, 1, 1, T + 3), mine('g', 1, 1, 1, T)];
    const all = rows.flatMap((r) => totals(r.matchId, 1));
    const reply = profileOf(ACCOUNT, rows, all);
    expect(reply.recentMatches.map((m) => m.matchId)).toStrictEqual(['a', 'b', 'd', 'f', 'e']);
    expect(reply.stats.matchesPlayed).toBe(7);
    expect(profileOf(ACCOUNT, [...rows].reverse(), [...all].reverse())).toStrictEqual(reply);
  });

  it('FR-856 an entry carries the match, map, finish instant, player count (every scored player), rank, points, hits and scored', () => {
    const reply = profileOf(ACCOUNT, [mine('a', 14, 5, 9, T + 7, 'world-countries')], totals('a', 30, 14, 14, 2, 0));
    expect(reply.recentMatches).toStrictEqual([{ matchId: 'a', mapId: 'world-countries', finishedAt: T + 7, playerCount: 5, rank: 2, points: 14, correct: 5, scored: 9 }]);
  });

  it('NFR-238 the reply is exactly what the wire accepts', () => {
    const reply = profileOf(ACCOUNT, [mine('a', 14, 5, 9)], totals('a', 14, 2));
    expect(() => encodeProfile(reply)).not.toThrow();
    expect(() => encodeProfile(profileOf(ACCOUNT, [], []))).not.toThrow();
  });
});

describe('FR-854 inconsistent input is refused, never guessed', () => {
  it('a match with no totals, a repeated match, or own points missing from the totals is a RangeError', () => {
    expect(() => profileOf(ACCOUNT, [mine('a', 1, 1, 1)], [])).toThrow(RangeError);
    expect(() => profileOf(ACCOUNT, [mine('a', 1, 1, 1), mine('a', 1, 1, 1)], totals('a', 1))).toThrow(RangeError);
    expect(() => profileOf(ACCOUNT, [mine('a', 7, 1, 1)], totals('a', 1, 2))).toThrow(RangeError);
  });
});
