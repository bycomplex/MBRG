import { afterEach, describe, expect, it } from 'vitest';
import { credentialDigest } from '../src/service/ids';
import { ANA, BEN, signInAs, startWithAccounts, browser } from './helpers/account-flow';
import type { Accounts } from './helpers/account-flow';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { CLIENT_CREDENTIAL, closeAllServers, errorBody } from './helpers/server-harness';
import { START_MS, creationBody } from './helpers/service-harness';

// Spec 048 T10 (FR-832, FR-842): a match token of a web player (`discord:<id>` or `player:`) predicts and reads its own
// predictions in any match it belongs to, including a match owned by the `discord` namespace, where it is the same player the
// bot predicts for; and the public reads show nothing of the account but the id and the display name.

afterEach(closeAllServers);

const DISCORD_CREDENTIAL = 'client-credential-discord-0123456789';
const PUBLIC = { maps: ['dev'], lobbyExpiryHours: 1, maxOpenLobbies: 20 } as const;
const LIMITS = { commands: 100_000, reads: 100_000, submissions: 100_000, anonymous: 100_000, createSource: 100_000, createAll: 100_000, joinSource: 100_000, joinMatch: 100_000 };
const start = (): Promise<Accounts> =>
  startWithAccounts({
    clients: [
      { namespace: 'discord', credential: DISCORD_CREDENTIAL },
      { namespace: 'web', credential: CLIENT_CREDENTIAL },
    ],
    service: { publicCreation: PUBLIC },
    limits: LIMITS,
  });

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });
const post = (a: Accounts, path: string, body: unknown, headers: Record<string, string> = {}): Promise<ClientReply> => request(a.h.port, { method: 'POST', path, body, headers });
const get = (a: Accounts, path: string, headers: Record<string, string> = {}): Promise<ClientReply> => request(a.h.port, { path, headers });
const createOwned = async (a: Accounts): Promise<{ matchId: string; hostToken: string }> => {
  const reply = await post(a, '/matches', creationBody('c-1', { joinPolicy: 'client' }), bearer(DISCORD_CREDENTIAL));
  return reply.json() as { matchId: string; hostToken: string };
};
const createOpen = async (a: Accounts): Promise<{ matchId: string; hostToken: string }> => (await post(a, '/matches', creationBody('o-1'))).json() as never;
const webJoin = async (a: Accounts, matchId: string, person: typeof ANA): Promise<string> => {
  const session = await signInAs(a.h, a.discord, person);
  const reply = await post(a, `/matches/${matchId}/players`, { requestId: `j-${person.id}` }, browser(session));
  if (reply.status !== 201) throw new Error(reply.text);
  return (reply.json() as { playerToken: string }).playerToken;
};
const winner = (playerId: string, faction: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: 'winner', faction, playerId, ...extra });
const begin = (a: Accounts, match: { matchId: string; hostToken: string }): void => {
  expect(a.h.service.startMatch({ credential: match.hostToken, matchId: match.matchId, body: {} }).ok).toBe(true);
};
const finish = (a: Accounts, matchId: string): void => {
  for (let i = 0; i < 300; i++) {
    const shown = a.h.service.publicMatch(matchId)!;
    if (shown.stage === 'finished') return;
    const schedule = shown.schedule!;
    a.h.clock.set(shown.stage === 'phase-1' ? schedule.c1 : shown.stage === 'phase-2' ? schedule.c2 : schedule.a);
    a.h.service.tick();
  }
  throw new Error('the match does not finish');
};

describe('a web player token predicts (FR-832)', () => {
  it('a discord:<id> player predicts in an open match, changes its mind, and reads its own predictions', async () => {
    const a = await start();
    const match = await createOpen(a);
    const token = await webJoin(a, match.matchId, ANA);
    begin(a, match);
    const first = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(token));
    expect([first.status, first.text]).toStrictEqual([200, '{"kind":"winner","choice":1,"version":1}']);
    const second = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 2), bearer(token));
    expect(second.json()).toMatchObject({ choice: 2, version: 2 });
    const own = await get(a, `/matches/${match.matchId}/predictions`, bearer(token));
    expect(own.status, own.text).toBe(200);
    expect((own.json() as { items: { playerId: string; choice: number; version: number }[] }).items).toStrictEqual([{ playerId: ANA.id, kind: 'winner', choice: 2, version: 2 }]);
    expect(a.h.base.store.predictionsOf(match.matchId, `discord:${ANA.id}`)).toHaveLength(1);
  });

  it('it cannot predict for another local id, in either kind of match', async () => {
    const a = await start();
    const match = await createOwned(a);
    const token = await webJoin(a, match.matchId, ANA);
    begin(a, match);
    for (const id of [BEN.id, 'Ana', `${ANA.id}0`]) {
      const refused = await post(a, `/matches/${match.matchId}/predictions`, winner(id, 1), bearer(token));
      expect([refused.status, refused.text], id).toStrictEqual([403, errorBody('forbidden')]);
    }
    const reads = await get(a, `/matches/${match.matchId}/predictions?playerId=${BEN.id}`, bearer(token));
    expect(reads.status).toBe(403);
  });
});

describe('a rotated token (FR-830)', () => {
  it('the previous token of a rejoined player is refused on a prediction, the new one is accepted', async () => {
    const a = await start();
    const match = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    const join = async (id: string): Promise<string> => ((await post(a, `/matches/${match.matchId}/players`, { requestId: id }, browser(session))).json() as { playerToken: string }).playerToken;
    const oldToken = await join('j-1');
    const newToken = await join('j-2');
    begin(a, match);
    const stale = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(oldToken));
    expect([stale.status, stale.text]).toStrictEqual([403, errorBody('forbidden')]);
    const fresh = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(newToken));
    expect(fresh.status, fresh.text).toBe(200);
  });
});

describe('a match owned by the discord namespace (FR-832)', () => {
  it('the web token and the bot predict for the same player: one row, the latest wins, the bot reads see it', async () => {
    const a = await start();
    const match = await createOwned(a);
    const token = await webJoin(a, match.matchId, ANA);
    begin(a, match);
    const bot = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(DISCORD_CREDENTIAL));
    expect(bot.json()).toMatchObject({ choice: 1, version: 1 });
    const web = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 2), bearer(token));
    expect([web.status, web.json()], web.text).toMatchObject([200, { choice: 2, version: 2 }]);
    const botAgain = await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 3), bearer(DISCORD_CREDENTIAL));
    expect(botAgain.json()).toMatchObject({ choice: 3, version: 3 });
    const seenByWeb = await get(a, `/matches/${match.matchId}/predictions`, bearer(token));
    expect((seenByWeb.json() as { items: { choice: number; version: number }[] }).items).toMatchObject([{ choice: 3, version: 3 }]);
    const seenByBot = await get(a, `/matches/${match.matchId}/predictions?playerId=${ANA.id}`, bearer(DISCORD_CREDENTIAL));
    expect((seenByBot.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  it('the result counts once for discord:<id>, next to a bot-only player, with the display names', async () => {
    const a = await start();
    const match = await createOwned(a);
    const token = await webJoin(a, match.matchId, ANA);
    begin(a, match);
    expect((await post(a, `/matches/${match.matchId}/predictions`, winner(BEN.id, 1, { name: 'Ben del bot' }), bearer(DISCORD_CREDENTIAL))).status).toBe(200);
    expect((await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(DISCORD_CREDENTIAL))).status).toBe(200);
    expect((await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(token))).status).toBe(200);
    finish(a, match.matchId);
    const board = await get(a, `/matches/${match.matchId}/leaderboard`);
    const rows = (board.json() as { items: { playerId: string; name: string }[] }).items;
    expect(rows.map((r) => [r.playerId, r.name]).sort()).toStrictEqual([[`discord:${ANA.id}`, 'Ana'], [`discord:${BEN.id}`, 'Ben del bot']]);
  });

  it('a player token of another namespace is forbidden in it (the owner is the discord namespace)', async () => {
    const a = await start();
    const match = await createOwned(a);
    begin(a, match);
    const token = 'T0kenT0kenT0kenT0kenT0kenT0ken_-';
    a.h.base.store.transaction(() =>
      a.h.base.store.insertPlayer({ matchId: match.matchId, playerId: 'player:Ab3_x-9.Qz1k', name: 'Seed', nameKey: 'seed', tokenDigest: credentialDigest(token), joinedSeq: 90, joinedMs: START_MS }),
    );
    const refused = await post(a, `/matches/${match.matchId}/predictions`, winner('Ab3_x-9.Qz1k', 1), bearer(token));
    expect([refused.status, refused.text]).toStrictEqual([403, errorBody('forbidden')]);
  });

  it('a match owned by another client stays closed to the discord client credential and to a discord token held there', async () => {
    const a = await start();
    const other = (await post(a, '/matches', creationBody('w-1', { joinPolicy: 'client' }), bearer(CLIENT_CREDENTIAL))).json() as { matchId: string; hostToken: string };
    begin(a, other);
    const byClient = await post(a, `/matches/${other.matchId}/predictions`, winner(ANA.id, 1), bearer(DISCORD_CREDENTIAL));
    expect([byClient.status, byClient.text]).toStrictEqual([403, errorBody('forbidden')]);
    // A join cannot put a discord player in this match; a row written by hand shows the policy holds even then.
    const token = 'D1scordD1scordD1scordD1scordD1sc';
    a.h.base.store.transaction(() =>
      a.h.base.store.insertPlayer({ matchId: other.matchId, playerId: `discord:${ANA.id}`, name: 'Ana', nameKey: 'ana', tokenDigest: credentialDigest(token), joinedSeq: 90, joinedMs: START_MS }),
    );
    const byToken = await post(a, `/matches/${other.matchId}/predictions`, winner(ANA.id, 1), bearer(token));
    expect([byToken.status, byToken.text]).toStrictEqual([403, errorBody('forbidden')]);
  });
});

describe('what the public reads show of an account (FR-842, spec 049 FR-844)', () => {
  it('only the id, the display name and (spec 049) the avatar of the players and the leaderboard: no username or Discord id outside the player id', async () => {
    const a = await start();
    const planted = { id: ANA.id, displayName: 'Ana', username: 'planted_username_ana', avatar: 'a_' + 'e'.repeat(32) };
    const match = await createOwned(a);
    const session = await signInAs(a.h, a.discord, planted);
    const joined = await post(a, `/matches/${match.matchId}/players`, { requestId: 'j-1' }, browser(session));
    const token = (joined.json() as { playerToken: string }).playerToken;
    begin(a, match);
    await post(a, `/matches/${match.matchId}/predictions`, winner(ANA.id, 1), bearer(token));
    finish(a, match.matchId);
    const reads = [
      await get(a, `/matches/${match.matchId}`),
      await get(a, `/matches/${match.matchId}/players`),
      await get(a, `/matches/${match.matchId}/leaderboard`),
      await get(a, `/matches/${match.matchId}/players/discord:${ANA.id}/results`),
      await get(a, `/matches/${match.matchId}/results/1/winner`),
    ];
    const text = reads.map((r) => r.text).join('\n') + joined.text;
    expect(text).not.toContain('planted_username_ana');
    expect(text).not.toContain(`"${ANA.id}"`);
    // Spec 049 FR-844: the avatar hash is on the two reads that list players, and on no other read nor on the join reply.
    expect(reads.map((r) => r.text.includes(planted.avatar))).toStrictEqual([false, true, true, false, false]);
    expect(joined.text).not.toContain(planted.avatar);
    expect(JSON.parse(reads[1]!.text).items[0]).toStrictEqual({ playerId: `discord:${ANA.id}`, name: 'Ana', joinedSeq: expect.any(Number), avatar: planted.avatar });
    expect(Object.keys(JSON.parse(joined.text))).toStrictEqual(['playerId', 'name', 'playerToken', 'match']);
  });
});
