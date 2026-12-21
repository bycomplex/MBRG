import { describe, expect, it } from 'vitest';
import {
  EVENT_KEYS,
  LEADERBOARD_ROW_KEYS,
  PLAYER_LIST_ITEM_KEYS,
  PROFILE_KEYS,
  PROFILE_RECENT_KEYS,
  PROFILE_RECENT_MAX,
  PROFILE_STATS_KEYS,
  encodeEvent,
  encodeLeaderboardRow,
  encodePage,
  encodePlayerListItem,
  encodeProfile,
  readEvent,
  readLeaderboardPage,
  readPlayersPage,
  readProfile,
} from '../src/index';
import type { LeaderboardRow, MatchEvent, PlayerListItem, ProfileReply } from '../src/index';

// Spec 049 T1: the optional `avatar` of a player list row, a `player-joined` event and a leaderboard row (FR-844, FR-845), and the
// profile reply (FR-852, FR-855, FR-856, FR-857).

const ID = '123456789012345678';
const HASH = 'ab'.repeat(16);
const ANIMATED = `a_${'cd'.repeat(16)}`;

const item = (extra: Record<string, unknown> = {}): PlayerListItem => ({ playerId: `discord:${ID}`, name: 'Ana', joinedSeq: 3, ...extra }) as PlayerListItem;
const row = (extra: Record<string, unknown> = {}): LeaderboardRow =>
  ({ rank: 1, playerId: `discord:${ID}`, total: 9, correctVictims: 2, correctAbsorbers: 1, correctWinner: 0, name: 'Ana', ...extra }) as LeaderboardRow;
const joined = (extra: Record<string, unknown> = {}): MatchEvent => ({ type: 'player-joined', seq: 4, playerId: `discord:${ID}`, name: 'Ana', ...extra }) as MatchEvent;

describe('FR-844 FR-845 the avatar of a player list row', () => {
  it('FR-845 without an avatar the bytes are the ones of before spec 049', () => {
    expect(encodePlayerListItem(item())).toBe(`{"playerId":"discord:${ID}","name":"Ana","joinedSeq":3}`);
    expect(encodePlayerListItem(item({ avatar: undefined }))).toBe(`{"playerId":"discord:${ID}","name":"Ana","joinedSeq":3}`);
  });

  it('FR-844 an avatar is the last member, plain or animated, whatever the order of the input', () => {
    expect(encodePlayerListItem(item({ avatar: HASH }))).toBe(`{"playerId":"discord:${ID}","name":"Ana","joinedSeq":3,"avatar":"${HASH}"}`);
    expect(encodePlayerListItem({ avatar: ANIMATED, joinedSeq: 3, name: 'Ana', playerId: `discord:${ID}` } as PlayerListItem)).toBe(`{"playerId":"discord:${ID}","name":"Ana","joinedSeq":3,"avatar":"${ANIMATED}"}`);
    expect([...PLAYER_LIST_ITEM_KEYS]).toStrictEqual(['playerId', 'name', 'joinedSeq', 'avatar']);
  });

  it('FR-844 the encoder refuses a null, malformed or empty avatar, and an avatar on a player who is not a Discord player', () => {
    for (const bad of [null, '', 'x', HASH.toUpperCase(), `${HASH}0`, `../${HASH}`, 5]) {
      expect(() => encodePlayerListItem(item({ avatar: bad })), String(bad)).toThrow(RangeError);
    }
    expect(() => encodePlayerListItem(item({ playerId: 'player:abc', avatar: HASH }))).toThrow(RangeError);
  });

  it('FR-844 the reader gives the avatar back, and refuses a malformed one naming the member', () => {
    const page = encodePage({ items: [item({ avatar: HASH }), item({ playerId: 'player:abc', joinedSeq: 4 })] }, encodePlayerListItem);
    expect(readPlayersPage(JSON.parse(page))).toStrictEqual({ ok: true, value: { items: [item({ avatar: HASH }), item({ playerId: 'player:abc', joinedSeq: 4 })] } });
    for (const bad of [null, '', 'x', HASH.toUpperCase(), 7]) {
      expect(readPlayersPage({ items: [{ ...item(), avatar: bad }] }), String(bad)).toStrictEqual({ ok: false, field: 'items[0].avatar' });
    }
    expect(readPlayersPage({ items: [{ ...item({ playerId: 'player:abc' }), avatar: HASH }] })).toStrictEqual({ ok: false, field: 'items[0].avatar' });
  });
});

describe('FR-844 FR-845 the avatar of a leaderboard row', () => {
  it('FR-845 without an avatar the bytes are the ones of before spec 049', () => {
    expect(encodeLeaderboardRow(row())).toBe(`{"rank":1,"playerId":"discord:${ID}","total":9,"correctVictims":2,"correctAbsorbers":1,"correctWinner":0,"name":"Ana"}`);
  });

  it('FR-844 an avatar follows the name, and a row with no name still takes one', () => {
    expect(encodeLeaderboardRow(row({ avatar: HASH }))).toBe(`{"rank":1,"playerId":"discord:${ID}","total":9,"correctVictims":2,"correctAbsorbers":1,"correctWinner":0,"name":"Ana","avatar":"${HASH}"}`);
    const { name: _name, ...nameless } = row({ avatar: ANIMATED });
    expect(encodeLeaderboardRow(nameless as LeaderboardRow)).toBe(`{"rank":1,"playerId":"discord:${ID}","total":9,"correctVictims":2,"correctAbsorbers":1,"correctWinner":0,"avatar":"${ANIMATED}"}`);
    expect(LEADERBOARD_ROW_KEYS.at(-1)).toBe('avatar');
  });

  it('FR-844 the encoder refuses a null or malformed avatar and an avatar on a player who is not a Discord player', () => {
    for (const bad of [null, '', 'x', HASH.toUpperCase()]) expect(() => encodeLeaderboardRow(row({ avatar: bad })), String(bad)).toThrow(RangeError);
    expect(() => encodeLeaderboardRow(row({ playerId: 'bot:abc', avatar: HASH }))).toThrow(RangeError);
  });

  it('FR-844 the reader gives the avatar back and refuses a malformed one', () => {
    const text = `{"items":[${encodeLeaderboardRow(row({ avatar: HASH }))},${encodeLeaderboardRow(row({ rank: 2, playerId: 'player:abc' }))}]}`;
    expect(readLeaderboardPage(JSON.parse(text))).toStrictEqual({ ok: true, value: { items: [row({ avatar: HASH }), row({ rank: 2, playerId: 'player:abc' })] } });
    expect(readLeaderboardPage({ items: [{ ...row(), avatar: 'nope' }] })).toStrictEqual({ ok: false, field: 'items[0].avatar' });
    expect(readLeaderboardPage({ items: [{ ...row({ playerId: 'player:abc' }), avatar: HASH }] })).toStrictEqual({ ok: false, field: 'items[0].avatar' });
  });
});

describe('FR-844 FR-845 the avatar of a player-joined event', () => {
  it('FR-845 without an avatar the bytes are the ones of before spec 049', () => {
    expect(encodeEvent(joined())).toBe(`{"type":"player-joined","seq":4,"playerId":"discord:${ID}","name":"Ana"}`);
  });

  it('FR-844 an avatar is the last member', () => {
    expect(encodeEvent(joined({ avatar: HASH }))).toBe(`{"type":"player-joined","seq":4,"playerId":"discord:${ID}","name":"Ana","avatar":"${HASH}"}`);
    expect([...EVENT_KEYS['player-joined']]).toStrictEqual(['type', 'seq', 'playerId', 'name', 'avatar']);
  });

  it('FR-844 the encoder refuses a null or malformed avatar and one on a player who is not a Discord player', () => {
    for (const bad of [null, '', 'x', HASH.toUpperCase()]) expect(() => encodeEvent(joined({ avatar: bad })), String(bad)).toThrow(RangeError);
    expect(() => encodeEvent(joined({ playerId: 'player:abc', avatar: HASH }))).toThrow(RangeError);
  });

  it('FR-844 the reader gives the avatar back and refuses a malformed one', () => {
    expect(readEvent(JSON.parse(encodeEvent(joined({ avatar: ANIMATED }))))).toStrictEqual({ status: 'known', event: joined({ avatar: ANIMATED }) });
    expect(readEvent(JSON.parse(encodeEvent(joined())))).toStrictEqual({ status: 'known', event: joined() });
    expect(readEvent({ ...joined(), avatar: 'nope' })).toStrictEqual({ status: 'invalid', field: 'avatar' });
    expect(readEvent({ ...joined(), avatar: null })).toStrictEqual({ status: 'invalid', field: 'avatar' });
    expect(readEvent({ ...joined({ playerId: 'player:abc' }), avatar: HASH })).toStrictEqual({ status: 'invalid', field: 'avatar' });
  });
});

const recent = (extra: Record<string, unknown> = {}) => ({ matchId: 'm-1', mapId: 'spain-provinces', finishedAt: 1_800_000_000_000, playerCount: 6, rank: 2, points: 14, correct: 5, scored: 9, ...extra });
const stats = (extra: Record<string, unknown> = {}) => ({ matchesPlayed: 2, correctPredictions: 8, scoredPredictions: 18, bestRank: 1, wins: 1, totalPoints: 30, ...extra });
const profile = (extra: Record<string, unknown> = {}): ProfileReply =>
  ({ discordId: ID, name: 'Ana', avatar: HASH, createdAt: 1_700_000_000_000, stats: stats(), recentMatches: [recent(), recent({ matchId: 'm-0', rank: 1, points: 16, correct: 3, scored: 9 })], ...extra }) as ProfileReply;
const EMPTY: ProfileReply = {
  discordId: ID,
  name: 'Ana',
  createdAt: 1_700_000_000_000,
  stats: { matchesPlayed: 0, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 },
  recentMatches: [],
};

describe('FR-852 FR-855 FR-856 FR-857 the profile reply', () => {
  it('FR-855 the key lists are fixed', () => {
    expect([...PROFILE_KEYS]).toStrictEqual(['discordId', 'name', 'avatar', 'createdAt', 'stats', 'recentMatches']);
    expect([...PROFILE_STATS_KEYS]).toStrictEqual(['matchesPlayed', 'correctPredictions', 'scoredPredictions', 'bestRank', 'wins', 'totalPoints']);
    expect([...PROFILE_RECENT_KEYS]).toStrictEqual(['matchId', 'mapId', 'mapName', 'finishedAt', 'playerCount', 'rank', 'points', 'correct', 'scored']);
    expect(PROFILE_RECENT_MAX).toBe(5);
  });

  it('FR-857 a profile with no counted match has zero counts, no best rank, no recent match and no avatar when there is none', () => {
    const text = '{"discordId":"123456789012345678","name":"Ana","createdAt":1700000000000,"stats":{"matchesPlayed":0,"correctPredictions":0,"scoredPredictions":0,"wins":0,"totalPoints":0},"recentMatches":[]}';
    expect(encodeProfile(EMPTY)).toBe(text);
    expect(readProfile(JSON.parse(text))).toStrictEqual({ ok: true, value: EMPTY });
  });

  it('FR-855 FR-856 a populated profile is written in key order whatever the order of the input, and read back equal', () => {
    const text = encodeProfile(profile());
    expect(text).toBe(
      `{"discordId":"${ID}","name":"Ana","avatar":"${HASH}","createdAt":1700000000000,"stats":{"matchesPlayed":2,"correctPredictions":8,"scoredPredictions":18,"bestRank":1,"wins":1,"totalPoints":30},"recentMatches":[{"matchId":"m-1","mapId":"spain-provinces","finishedAt":1800000000000,"playerCount":6,"rank":2,"points":14,"correct":5,"scored":9},{"matchId":"m-0","mapId":"spain-provinces","finishedAt":1800000000000,"playerCount":6,"rank":1,"points":16,"correct":3,"scored":9}]}`,
    );
    const shuffled = { recentMatches: profile().recentMatches.map((m) => ({ scored: m.scored, rank: m.rank, matchId: m.matchId, mapId: m.mapId, finishedAt: m.finishedAt, playerCount: m.playerCount, points: m.points, correct: m.correct })), stats: { totalPoints: 30, wins: 1, bestRank: 1, scoredPredictions: 18, correctPredictions: 8, matchesPlayed: 2 }, createdAt: 1_700_000_000_000, avatar: HASH, name: 'Ana', discordId: ID };
    expect(encodeProfile(shuffled as ProfileReply)).toBe(text);
    expect(readProfile(JSON.parse(text))).toStrictEqual({ ok: true, value: profile() });
  });

  it('FR-856 a profile holds at most 5 recent matches', () => {
    const five = Array.from({ length: 5 }, (_, i) => recent({ matchId: `m-${i}` }));
    const ok = profile({ stats: stats({ matchesPlayed: 9, scoredPredictions: 90 }), recentMatches: five });
    expect(readProfile(JSON.parse(encodeProfile(ok)))).toStrictEqual({ ok: true, value: ok });
    const six = [...five, recent({ matchId: 'm-5' })];
    expect(() => encodeProfile(profile({ stats: stats({ matchesPlayed: 9, scoredPredictions: 90 }), recentMatches: six }))).toThrow(RangeError);
    expect(readProfile({ ...profile(), stats: stats({ matchesPlayed: 9, scoredPredictions: 90 }), recentMatches: six })).toStrictEqual({ ok: false, field: 'recentMatches' });
  });

  it('FR-857 the best rank is present exactly when a match was played', () => {
    expect(() => encodeProfile({ ...EMPTY, stats: { ...EMPTY.stats, bestRank: 1 } })).toThrow(RangeError);
    expect(() => encodeProfile(profile({ stats: { matchesPlayed: 2, correctPredictions: 8, scoredPredictions: 18, wins: 1, totalPoints: 30 } }))).toThrow(RangeError);
    expect(readProfile({ ...JSON.parse(encodeProfile(EMPTY)), stats: { ...EMPTY.stats, bestRank: 1 } })).toStrictEqual({ ok: false, field: 'stats.bestRank' });
    expect(readProfile({ ...JSON.parse(encodeProfile(profile())), stats: { matchesPlayed: 2, correctPredictions: 8, scoredPredictions: 18, wins: 1, totalPoints: 30 } })).toStrictEqual({ ok: false, field: 'stats.bestRank' });
  });

  it('FR-855 the counts agree: correct <= scored, wins <= played, a played match scored at least once, recent matches <= played', () => {
    for (const bad of [
      profile({ stats: stats({ correctPredictions: 19 }) }),
      profile({ stats: stats({ wins: 3 }) }),
      profile({ stats: stats({ scoredPredictions: 1, correctPredictions: 1 }) }),
      profile({ stats: stats({ matchesPlayed: 1 }) }),
    ]) {
      expect(() => encodeProfile(bad)).toThrow(RangeError);
      expect(readProfile(JSON.parse(JSON.stringify(bad))).ok).toBe(false);
    }
  });

  it('FR-856 a recent match has a rank within its players, hits within its scored predictions and at least one scored prediction', () => {
    for (const bad of [recent({ rank: 7 }), recent({ rank: 0 }), recent({ correct: 10 }), recent({ scored: 0, correct: 0 }), recent({ playerCount: 0, rank: 1 }), recent({ points: -1 }), recent({ mapId: 'Not A Map' }), recent({ extra: 1 })]) {
      const p = profile({ recentMatches: [bad] });
      expect(() => encodeProfile(p), JSON.stringify(bad)).toThrow(RangeError);
      expect(readProfile(JSON.parse(JSON.stringify(p))).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('FR-852 the encoder refuses a bad id, a bad name, a bad avatar, a null avatar, an extra member and a missing member', () => {
    for (const bad of [
      profile({ discordId: '12' }),
      profile({ name: '' }),
      profile({ name: ' Ana' }),
      profile({ avatar: 'nope' }),
      profile({ avatar: null }),
      profile({ extra: 1 }),
      profile({ createdAt: -1 }),
      profile({ createdAt: 1.5 }),
    ]) {
      expect(() => encodeProfile(bad), JSON.stringify(bad)).toThrow(RangeError);
    }
    const { stats: _stats, ...noStats } = profile();
    expect(() => encodeProfile(noStats as ProfileReply)).toThrow(RangeError);
  });

  it('FR-852 the reader names the first failing member and refuses what is not an object', () => {
    const good = JSON.parse(encodeProfile(profile())) as Record<string, unknown>;
    expect(readProfile({ ...good, discordId: '12' })).toStrictEqual({ ok: false, field: 'discordId' });
    expect(readProfile({ ...good, name: '' })).toStrictEqual({ ok: false, field: 'name' });
    expect(readProfile({ ...good, avatar: null })).toStrictEqual({ ok: false, field: 'avatar' });
    expect(readProfile({ ...good, createdAt: -1 })).toStrictEqual({ ok: false, field: 'createdAt' });
    expect(readProfile({ ...good, extra: 1 })).toStrictEqual({ ok: false, field: 'extra' });
    const { recentMatches: _recent, ...missing } = good;
    expect(readProfile(missing)).toStrictEqual({ ok: false, field: 'recentMatches' });
    expect(readProfile({ ...good, recentMatches: [{ ...recent(), rank: 'x' }] })).toStrictEqual({ ok: false, field: 'recentMatches[0].rank' });
    for (const v of [null, [], 'x', 3]) expect(readProfile(v)).toStrictEqual({ ok: false, field: 'body' });
  });

  it('NFR-238 the profile carries no secret, token, session or other player: its keys are the closed lists', () => {
    for (const key of [...PROFILE_KEYS, ...PROFILE_STATS_KEYS, ...PROFILE_RECENT_KEYS]) expect(key).not.toMatch(/secret|token|credential|seed|password|digest|session|admin/i);
  });
});
