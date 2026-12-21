import { afterEach, describe, expect, it } from 'vitest';
import { PROFILE_KEYS, PROFILE_RECENT_KEYS, PROFILE_STATS_KEYS } from '@mbrg/protocol';
import type { ResultRow } from '../src/core/scoring';
import { productionRoutes } from '../src/http/server';
import { StoreError } from '../src/store/store';
import { SESSION_COOKIE } from '../src/core/auth';
import { ANA, BEN, VIEWER, browser, signInAs, startWithAccounts } from './helpers/account-flow';
import type { Accounts, DiscordPerson } from './helpers/account-flow';
import { fakeDiscord } from './helpers/fake-discord';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { id, put, T0 } from './helpers/history-rows';
import { closeAllServers, startServer } from './helpers/server-harness';

// Spec 049 T4 (FR-852..FR-858, FR-864, NFR-238, NFR-239, NFR-242): `GET /account/profile`, the profile of the signed-in account
// and of nobody else, from finished matches only.

afterEach(closeAllServers);

const AV1 = 'a1'.repeat(16);
const LIMITS = { commands: 100_000, reads: 100_000, anonymous: 100_000, createSource: 100_000, createAll: 100_000, joinSource: 100_000, joinMatch: 100_000, streamSource: 100_000, streamGlobal: 100_000 };
const AN: DiscordPerson = { ...ANA, displayName: 'Ana Account', avatar: AV1 };
const BE: DiscordPerson = { ...BEN, avatar: null };
const ME = '/account/profile';

const start = (): Promise<Accounts> => startWithAccounts({ limits: LIMITS });
const get = (a: Accounts, session?: string, path = ME): Promise<ClientReply> => request(a.h.port, { path, headers: browser(session) });
const row = (playerId: string, round: number, points: number, correct = points > 0): ResultRow => ({ playerId, kind: 'victim', round, choice: 3, correct, points });
const seed = (a: Accounts, matchId: string, at: number, rows: readonly ResultRow[], stage?: 'finished' | 'phase-1' | 'halted' | 'lobby'): void => {
  const store = a.h.base.store;
  put(store, { id: matchId, at, ...(stage === undefined ? {} : { stage }) });
  store.transaction(() => store.putResults(matchId, rows));
};
const ANA_ID = `discord:${ANA.id}`;
const BEN_ID = `discord:${BEN.id}`;

/**
 * Ana's history: M-a finished (3 scored: 3, 0, 5 = 8 points, tied at the top with Zoe, Ben 2), M-b finished (1 scored, 0 points, Ben
 * 4), and four matches that must not count: running (phase-1), halted, lobby, and a finished one without Ana.
 */
const history = (a: Accounts): { a: string; b: string } => {
  const ma = id('a');
  const mb = id('b');
  seed(a, ma, T0 + 100, [row(ANA_ID, 1, 3), row(ANA_ID, 2, 0, false), { ...row(ANA_ID, 0, 5), kind: 'winner' }, row(BEN_ID, 1, 2), row('player:Zoe1', 1, 8)]);
  seed(a, mb, T0 + 200, [row(ANA_ID, 1, 0, false), row(BEN_ID, 1, 4)]);
  seed(a, id('c'), T0 + 300, [row(ANA_ID, 1, 9)], 'phase-1');
  seed(a, id('d'), T0 + 400, [row(ANA_ID, 1, 9)], 'halted');
  seed(a, id('e'), T0 + 500, [], 'lobby'); // a lobby holds no result at all (the store refuses one)
  seed(a, id('f'), T0 + 600, [row(BEN_ID, 1, 9)]);
  return { a: ma, b: mb };
};

describe('FR-852 who can ask', () => {
  it('FR-852 sign-in off answers sign-in-disabled (404), the first thing, and reads nothing', async () => {
    const h = await startServer({ routes: productionRoutes, accounts: {}, discord: fakeDiscord() });
    const reply = await request(h.port, { path: ME });
    expect([reply.status, reply.json()]).toStrictEqual([404, { kind: 'sign-in-disabled' }]);
  });

  it('FR-852 FR-853 signed out (no cookie, a made-up cookie, a revoked one, a bearer token) is unauthorized (401) with no profile data', async () => {
    const a = await start();
    const session = await signInAs(a.h, a.discord, AN);
    await request(a.h.port, { method: 'POST', path: '/auth/signout', headers: browser(session) });
    for (const headers of [{}, browser('x'.repeat(43)), browser(session), { authorization: `Bearer ${session}` }, { cookie: `${SESSION_COOKIE}=` }]) {
      const reply = await request(a.h.port, { path: ME, headers });
      expect([reply.status, reply.text]).toStrictEqual([401, '{"kind":"unauthorized"}']);
      expect(reply.headers['set-cookie']).toBeUndefined();
    }
  });

  it('FR-852 a store that cannot read the session is unavailable (503), not "signed out"', async () => {
    const a = await start();
    const session = await signInAs(a.h, a.discord, AN);
    const store = a.h.base.store as { sessionByDigest: typeof a.h.base.store.sessionByDigest };
    const original = store.sessionByDigest.bind(a.h.base.store);
    store.sessionByDigest = () => {
      throw new StoreError('store-failure', 'planted');
    };
    try {
      const reply = await get(a, session);
      expect([reply.status, reply.json()]).toStrictEqual([503, { kind: 'unavailable' }]);
    } finally {
      store.sessionByDigest = original;
    }
    expect((await get(a, session)).status).toBe(200);
  });

  it('FR-852 a store that cannot read the profile data is unavailable (503), and the next read recovers', async () => {
    const a = await start();
    const session = await signInAs(a.h, a.discord, AN);
    const store = a.h.base.store as { playerProfileData: typeof a.h.base.store.playerProfileData };
    const original = store.playerProfileData.bind(a.h.base.store);
    store.playerProfileData = () => {
      throw new StoreError('store-failure', 'planted');
    };
    try {
      const reply = await get(a, session);
      expect([reply.status, reply.json()]).toStrictEqual([503, { kind: 'unavailable' }]);
    } finally {
      store.playerProfileData = original;
    }
    expect((await get(a, session)).status).toBe(200);
  });
});

describe('FR-853 only the own profile', () => {
  it('FR-853 the route takes no id: a query, a path suffix and another method are refused, and no account other than the session\'s is read', async () => {
    const a = await start();
    history(a);
    const ana = await signInAs(a.h, a.discord, AN);
    await signInAs(a.h, a.discord, BE);
    for (const path of [`${ME}?discordId=${BEN.id}`, `${ME}?playerId=${BEN_ID}`, `${ME}?x=1`]) {
      const reply = await get(a, ana, path);
      expect([reply.status, (reply.json() as { kind: string }).kind], path).toStrictEqual([400, 'invalid-request']);
    }
    expect((await get(a, ana, `${ME}/${BEN.id}`)).status).toBe(404);
    expect((await get(a, ana, `/account/profile/${BEN_ID}`)).status).toBe(404);
    expect((await request(a.h.port, { method: 'POST', path: ME, body: {}, headers: browser(ana) })).status).toBe(405);
    const own = (await get(a, ana)).json() as { discordId: string };
    expect(own.discordId).toBe(ANA.id);
  });

  it('FR-853 each session reads its own account: Ana and Ben get different identities and different statistics', async () => {
    const a = await start();
    history(a);
    const ana = await signInAs(a.h, a.discord, AN);
    const ben = await signInAs(a.h, a.discord, BE);
    const anaProfile = (await get(a, ana)).json() as { discordId: string; stats: { matchesPlayed: number } };
    const benProfile = (await get(a, ben)).json() as { discordId: string; name: string; avatar?: string; stats: { matchesPlayed: number; totalPoints: number } };
    expect(anaProfile.discordId).toBe(ANA.id);
    expect(anaProfile.stats.matchesPlayed).toBe(2);
    expect(benProfile.discordId).toBe(BEN.id);
    expect(benProfile.stats).toMatchObject({ matchesPlayed: 3, totalPoints: 15 });
    expect(benProfile).not.toHaveProperty('avatar');
  });
});

describe('FR-854 FR-855 FR-856 FR-857 what the profile holds', () => {
  it('FR-855 FR-856 identity, statistics and recent matches from the finished matches with scored results only (anti-spoiler)', async () => {
    const a = await start();
    const { a: ma, b: mb } = history(a);
    const ana = await signInAs(a.h, a.discord, AN);
    const reply = await get(a, ana);
    expect(reply.status).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    const body = reply.json() as Record<string, unknown>;
    expect(Object.keys(body)).toStrictEqual([...PROFILE_KEYS]);
    expect(Object.keys(body.stats as object)).toStrictEqual([...PROFILE_STATS_KEYS]);
    expect(body).toStrictEqual({
      discordId: ANA.id,
      name: 'Ana Account',
      avatar: AV1,
      createdAt: a.h.base.store.getAccount(ANA.id)!.createdMs,
      // 2 counted matches; the running, halted, lobby and unrelated finished matches change nothing.
      stats: { matchesPlayed: 2, correctPredictions: 2, scoredPredictions: 4, bestRank: 1, wins: 1, totalPoints: 8 },
      recentMatches: [
        { matchId: mb, mapId: 'dev', finishedAt: T0 + 200, playerCount: 2, rank: 2, points: 0, correct: 0, scored: 1 },
        { matchId: ma, mapId: 'dev', finishedAt: T0 + 100, playerCount: 3, rank: 1, points: 8, correct: 2, scored: 3 },
      ],
    });
    for (const recent of (body.recentMatches as object[])) expect(Object.keys(recent)).toStrictEqual(PROFILE_RECENT_KEYS.filter((k) => k !== 'mapName'));
    // No match that is not finished is named anywhere.
    for (const hidden of [id('c'), id('d'), id('e'), id('f')]) expect(reply.text).not.toContain(hidden);
  });

  it('FR-854 a match that finishes later joins the profile, and one that is only running never does', async () => {
    const a = await start();
    const ana = await signInAs(a.h, a.discord, AN);
    seed(a, id('c'), T0 + 300, [row(ANA_ID, 1, 9)], 'phase-1');
    expect(((await get(a, ana)).json() as { stats: { matchesPlayed: number } }).stats.matchesPlayed).toBe(0);
    seed(a, id('a'), T0 + 100, [row(ANA_ID, 1, 3)]);
    expect(((await get(a, ana)).json() as { stats: { matchesPlayed: number } }).stats.matchesPlayed).toBe(1);
  });

  it('FR-856 at most the 5 newest matches, newest first', async () => {
    const a = await start();
    const ana = await signInAs(a.h, a.discord, AN);
    for (let n = 1; n <= 7; n += 1) seed(a, id('a', n), T0 + n * 10, [row(ANA_ID, 1, n)]);
    const body = (await get(a, ana)).json() as { stats: { matchesPlayed: number }; recentMatches: { matchId: string }[] };
    expect(body.stats.matchesPlayed).toBe(7);
    expect(body.recentMatches.map((r) => r.matchId)).toStrictEqual([7, 6, 5, 4, 3].map((n) => id('a', n)));
  });

  it('FR-857 no counted match: zero counts, no bestRank, no recent matches; avatar left out when the account has none', async () => {
    const a = await start();
    const ben = await signInAs(a.h, a.discord, BE);
    const reply = await get(a, ben);
    expect(reply.json()).toStrictEqual({
      discordId: BEN.id,
      name: 'Ben',
      createdAt: a.h.base.store.getAccount(BEN.id)!.createdMs,
      stats: { matchesPlayed: 0, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 },
      recentMatches: [],
    });
    expect(reply.text).not.toContain('bestRank');
    expect(reply.text).not.toContain('avatar');
  });

  it('FR-844 FR-855 the avatar and the name are the account\'s now: a new sign-in is seen at once', async () => {
    const a = await start();
    await signInAs(a.h, a.discord, AN);
    const session = await signInAs(a.h, a.discord, { ...AN, displayName: 'Ana Renamed', avatar: `a_${'c3'.repeat(16)}` });
    expect(await get(a, session).then((r) => r.json())).toMatchObject({ name: 'Ana Renamed', avatar: `a_${'c3'.repeat(16)}` });
  });
});

describe('FR-858 deletion', () => {
  it('FR-858 after the account is deleted the very next profile read is unauthorized, with the cookie it had', async () => {
    const a = await start();
    history(a);
    const session = await signInAs(a.h, a.discord, AN);
    expect((await get(a, session)).status).toBe(200);
    const deleted = await request(a.h.port, { method: 'POST', path: '/account/delete', body: { confirm: true }, headers: browser(session) });
    expect(deleted.status).toBe(200);
    const after = await get(a, session);
    expect([after.status, after.text]).toStrictEqual([401, '{"kind":"unauthorized"}']);
    expect(after.text).not.toContain(ANA.id);
    expect(a.h.base.store.getAccount(ANA.id)).toBeUndefined();
  });
});

describe('NFR-239 the reads of a profile', () => {
  it('NFR-239 one profile read is one call of playerProfileData with the session\'s own player id, and a refused request makes none', async () => {
    const a = await start();
    history(a);
    const session = await signInAs(a.h, a.discord, AN);
    const calls: string[] = [];
    const store = a.h.base.store as { playerProfileData: typeof a.h.base.store.playerProfileData };
    const original = store.playerProfileData.bind(a.h.base.store);
    store.playerProfileData = (playerId) => {
      calls.push(playerId);
      return original(playerId);
    };
    await get(a);
    await get(a, undefined, `${ME}?x=1`);
    expect(calls).toStrictEqual([]);
    await get(a, session);
    expect(calls).toStrictEqual([ANA_ID]);
  });
});

describe('FR-864 the log', () => {
  it('FR-864 a profile read logs nothing that names an id, an avatar, a token or a figure', async () => {
    const a = await start();
    history(a);
    const session = await signInAs(a.h, a.discord, AN);
    const before = a.h.logs.length;
    await get(a, session);
    await get(a);
    await request(a.h.port, { method: 'POST', path: '/account/delete', body: { confirm: true }, headers: browser(session, VIEWER) });
    await get(a, session);
    const text = JSON.stringify(a.h.logs);
    for (const secret of [ANA.id, AV1, session, 'Ana Account', 'matchesPlayed', 'totalPoints', id('a'), id('b')]) expect(text).not.toContain(secret);
    expect(a.h.logs.length - before).toBeLessThanOrEqual(1);
    for (const event of a.h.logs.slice(before)) expect(['account-deleted']).toContain(event.event);
  });
});
