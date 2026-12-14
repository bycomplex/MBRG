import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/core/auth';
import { credentialDigest } from '../src/service/ids';
import { StoreError } from '../src/store/store';
import { ANA, BEN, VIEWER, browser, signInAs, startWithAccounts } from './helpers/account-flow';
import type { Accounts } from './helpers/account-flow';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { CLIENT_CREDENTIAL, closeAllServers, errorBody, startServer } from './helpers/server-harness';
import type { ServerHarnessOptions } from './helpers/server-harness';
import { OPERATOR, creationBody } from './helpers/service-harness';
import { productionRoutes } from '../src/http/server';

// Spec 048 T9 (FR-829, FR-830, FR-831, FR-843): a join with a session is `discord:<id>`, a rejoin rotates the token, a
// discord-owned match opens to signed-in joins only, and the signed-out join is what it was.

afterEach(closeAllServers);

const DISCORD_CREDENTIAL = 'client-credential-discord-0123456789';
const PUBLIC = { maps: ['dev'], lobbyExpiryHours: 1, maxOpenLobbies: 20 } as const;
const LIMITS = { commands: 100_000, reads: 100_000, anonymous: 100_000, createSource: 100_000, createAll: 100_000, joinSource: 100_000, joinMatch: 100_000 };
const start = (options: ServerHarnessOptions = {}): Promise<Accounts> =>
  startWithAccounts({
    ...options,
    clients: [
      { namespace: 'discord', credential: DISCORD_CREDENTIAL },
      { namespace: 'web', credential: CLIENT_CREDENTIAL },
    ],
    service: { publicCreation: PUBLIC, ...(options.service ?? {}) },
    limits: { ...LIMITS, ...(options.limits ?? {}) },
  });

const post = (a: Accounts, path: string, body: unknown, headers: Record<string, string> = {}): Promise<ClientReply> => request(a.h.port, { method: 'POST', path, body, headers });
const createOpen = async (a: Accounts): Promise<string> => ((await post(a, '/matches', creationBody('o-1'))).json() as { matchId: string }).matchId;
const createOwned = async (a: Accounts, credential: string, id = 'c-1'): Promise<{ matchId: string; hostToken: string }> => {
  const reply = await post(a, '/matches', creationBody(id, { joinPolicy: 'client' }), { authorization: `Bearer ${credential}` });
  if (reply.status !== 201) throw new Error(reply.text);
  return reply.json() as { matchId: string; hostToken: string };
};
interface Joined {
  playerId: string;
  name: string;
  playerToken: string;
  match: { playerCount: number; lastSeq: number; clientOnly?: boolean };
}
const join = (a: Accounts, matchId: string, body: Record<string, unknown>, session?: string, origin: string | null = VIEWER): Promise<ClientReply> =>
  post(a, `/matches/${matchId}/players`, body, session === undefined ? {} : browser(session, origin));
const players = async (a: Accounts, matchId: string): Promise<{ playerId: string; name: string }[]> =>
  ((await request(a.h.port, { path: `/matches/${matchId}/players` })).json() as { items: { playerId: string; name: string }[] }).items;

describe('a join with a session (FR-829)', () => {
  it('is discord:<id>, named by the account when the body has no name, and the player is listed', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    const reply = await join(a, matchId, { requestId: 'j-1' }, session);
    expect(reply.status, reply.text).toBe(201);
    const joined = reply.json() as Joined;
    expect(joined.playerId).toBe(`discord:${ANA.id}`);
    expect(joined.name).toBe('Ana');
    expect(joined.playerToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(joined.match.playerCount).toBe(1);
    expect(await players(a, matchId)).toStrictEqual([{ playerId: `discord:${ANA.id}`, name: 'Ana', joinedSeq: 2 }].map(({ playerId, name }) => ({ playerId, name, joinedSeq: 2 })));
    const events = a.h.base.store.eventsAfter(matchId, 0).filter((e) => (e as { type?: string }).type === 'player-joined');
    expect(events).toHaveLength(1);
  });

  it('a name in the body is used instead of the account name, under the same name rules', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    const named = await join(a, matchId, { name: 'Anita', requestId: 'j-1' }, session);
    expect((named.json() as Joined).name).toBe('Anita');
    const bad = await join(a, matchId, { name: 'a<b', requestId: 'j-2' }, session);
    expect([bad.status, (bad.json() as { kind: string; items: string[] }).items]).toStrictEqual([400, ['name']]);
  });

  it('the default name is taken like any name: a second account called the same gets name-taken, and can choose another', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const first = await signInAs(a.h, a.discord, ANA);
    const second = await signInAs(a.h, a.discord, { ...BEN, displayName: 'ANA' });
    expect((await join(a, matchId, { requestId: 'j-1' }, first)).status).toBe(201);
    const clash = await join(a, matchId, { requestId: 'j-2' }, second);
    expect([clash.status, clash.text]).toStrictEqual([409, errorBody('name-taken')]);
    expect((await join(a, matchId, { name: 'Ben', requestId: 'j-3' }, second)).status).toBe(201);
    expect((await players(a, matchId)).map((p) => p.playerId)).toStrictEqual([`discord:${ANA.id}`, `discord:${BEN.id}`]);
  });

  it('a join from the viewer with the cookie needs the viewer origin (FR-833)', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    for (const origin of ['https://evil.example', null]) {
      const refused = await join(a, matchId, { requestId: 'j-1' }, session, origin);
      expect([refused.status, refused.text]).toStrictEqual([403, errorBody('forbidden-origin')]);
    }
    expect(a.h.base.store.playerCount(matchId)).toBe(0);
  });
});

describe('a session that cannot be read (storage failure)', () => {
  it('a join is unavailable (503), with or without a name, and stores nothing; an anonymous join still works', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    const store = a.h.base.store as { sessionByDigest: typeof a.h.base.store.sessionByDigest };
    const original = store.sessionByDigest.bind(a.h.base.store);
    store.sessionByDigest = () => {
      throw new StoreError('store-failure', 'planted');
    };
    try {
      for (const body of [{ requestId: 'j-1' }, { name: 'Anita', requestId: 'j-2' }]) {
        const refused = await join(a, matchId, body, session);
        expect([refused.status, refused.text], JSON.stringify(body)).toStrictEqual([503, errorBody('unavailable')]);
      }
      expect(a.h.base.store.playerCount(matchId)).toBe(0);
      const anonymous = await join(a, matchId, { name: 'Zoe', requestId: 'j-3' });
      expect((anonymous.json() as Joined).playerId).toMatch(/^player:/);
    } finally {
      store.sessionByDigest = original;
    }
  });
});

describe('a rejoin (FR-830)', () => {
  it('gives the same player a new token and the old token stops working; nothing else changes', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    const first = (await join(a, matchId, { requestId: 'j-1' }, session)).json() as Joined;
    const eventsBefore = a.h.base.store.eventsAfter(matchId, 0).length;
    const second = (await join(a, matchId, { name: 'Other', requestId: 'j-2' }, session)).json() as Joined;
    expect(second.playerId).toBe(first.playerId);
    expect(second.name).toBe('Ana');
    expect(second.playerToken).not.toBe(first.playerToken);
    expect(second.match.playerCount).toBe(1);
    expect(second.match.lastSeq).toBe(first.match.lastSeq);
    expect(a.h.base.store.eventsAfter(matchId, 0)).toHaveLength(eventsBefore);
    expect((await players(a, matchId)).map((p) => p.name)).toStrictEqual(['Ana']);
    const holder = (token: string) => a.h.base.store.playerByTokenDigest(matchId, credentialDigest(token))?.playerId;
    expect([holder(first.playerToken), holder(second.playerToken)]).toStrictEqual([undefined, first.playerId]);
  });

  it('works in a full match (the cap is for new players), but not in a finished one', async () => {
    const a = await start({ service: { maxPlayers: 1 } });
    const matchId = await createOpen(a);
    const session = await signInAs(a.h, a.discord, ANA);
    const other = await signInAs(a.h, a.discord, BEN);
    await join(a, matchId, { requestId: 'j-1' }, session);
    expect((await join(a, matchId, { requestId: 'j-2' }, session)).status).toBe(201);
    expect((await join(a, matchId, { requestId: 'j-3' }, other)).json()).toStrictEqual({ kind: 'match-full' });
    const stored = a.h.base.store.getMatch(matchId)!.match;
    a.h.base.store.transaction(() => a.h.base.store.updateMatch({ ...stored, stage: 'finished', lastSeq: stored.lastSeq + 1 } as never));
    const late = await join(a, matchId, { requestId: 'j-4' }, session);
    expect([late.status, late.text]).toStrictEqual([409, errorBody('match-finished')]);
  });

  it('the same request id replays the same reply (the token too); another account with it is another join', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const first = await signInAs(a.h, a.discord, ANA);
    const second = await signInAs(a.h, a.discord, BEN);
    const one = await join(a, matchId, { requestId: 'same' }, first);
    const again = await join(a, matchId, { requestId: 'same' }, first);
    expect(again.text).toBe(one.text);
    const other = await join(a, matchId, { requestId: 'same' }, second);
    expect((other.json() as Joined).playerId).toBe(`discord:${BEN.id}`);
  });
});

describe('a match owned by a client namespace (FR-843)', () => {
  it('a discord-owned match takes a signed-in join as discord:<id>, flagged client-only; a signed-out join is joins-closed', async () => {
    const a = await start();
    const { matchId } = await createOwned(a, DISCORD_CREDENTIAL);
    const session = await signInAs(a.h, a.discord, ANA);
    const reply = await join(a, matchId, { requestId: 'j-1' }, session);
    expect(reply.status, reply.text).toBe(201);
    const joined = reply.json() as Joined;
    expect([joined.playerId, joined.match.clientOnly]).toStrictEqual([`discord:${ANA.id}`, true]);
    for (const [headers, label] of [[{}, 'no credential'], [{ authorization: `Bearer ${DISCORD_CREDENTIAL}` }, 'the client credential'], [{ authorization: `Bearer ${OPERATOR}` }, 'the operator']] as const) {
      const closed = await post(a, `/matches/${matchId}/players`, { name: 'Zed', requestId: `z-${label.length}` }, { ...headers });
      expect([closed.status, closed.text], label).toStrictEqual([403, errorBody('joins-closed')]);
    }
  });

  it('a match owned by another namespace stays closed to a signed-in join, and stores nothing', async () => {
    const a = await start();
    const { matchId } = await createOwned(a, CLIENT_CREDENTIAL);
    const session = await signInAs(a.h, a.discord, ANA);
    const before = { players: a.h.base.store.playerCount(matchId), events: a.h.base.store.eventsAfter(matchId, 0).length, draws: a.h.base.draws.length };
    const closed = await join(a, matchId, { requestId: 'j-1' }, session);
    expect([closed.status, closed.text]).toStrictEqual([403, errorBody('joins-closed')]);
    expect({ players: a.h.base.store.playerCount(matchId), events: a.h.base.store.eventsAfter(matchId, 0).length, draws: a.h.base.draws.length }).toStrictEqual(before);
  });

  it('a user the bot already plays for joins from the web as the same player id, with the account name', async () => {
    const a = await start();
    const { matchId, hostToken } = await createOwned(a, DISCORD_CREDENTIAL);
    expect(a.h.service.startMatch({ credential: hostToken, matchId, body: {} }).ok).toBe(true);
    const bot = await post(a, `/matches/${matchId}/predictions`, { kind: 'winner', faction: 1, playerId: ANA.id, name: 'Ana del bot' }, { authorization: `Bearer ${DISCORD_CREDENTIAL}` });
    expect(bot.status, bot.text).toBe(200);
    const session = await signInAs(a.h, a.discord, ANA);
    const joined = (await join(a, matchId, { requestId: 'j-1' }, session)).json() as Joined;
    expect(joined.playerId).toBe(`discord:${ANA.id}`);
    expect(a.h.base.store.predictionsOf(matchId, `discord:${ANA.id}`)).toHaveLength(1);
  });
});

describe('signed-out joins are what they were (FR-831)', () => {
  it('an anonymous join is still player:<local id> and still needs a name; a cookie that is no session changes nothing', async () => {
    const a = await start();
    const matchId = await createOpen(a);
    const named = await join(a, matchId, { name: 'Zoe', requestId: 'j-1' });
    expect((named.json() as Joined).playerId).toMatch(/^player:[A-Za-z0-9_-]{12}$/);
    const nameless = await join(a, matchId, { requestId: 'j-2' });
    expect([nameless.status, (nameless.json() as { items: string[] }).items]).toStrictEqual([400, ['name']]);
    const junk = await post(a, `/matches/${matchId}/players`, { name: 'Yan', requestId: 'j-3' }, { cookie: `${SESSION_COOKIE}=${'x'.repeat(43)}`, origin: VIEWER });
    expect((junk.json() as Joined).playerId).toMatch(/^player:/);
  });

  it('while sign-in is off a cookie is ignored and the join is anonymous', async () => {
    const off = await startServer({ routes: productionRoutes, service: { publicCreation: PUBLIC }, limits: LIMITS });
    const matchId = ((await request(off.port, { method: 'POST', path: '/matches', body: creationBody('o-9') })).json() as { matchId: string }).matchId;
    const reply = await request(off.port, { method: 'POST', path: `/matches/${matchId}/players`, body: { name: 'Zoe', requestId: 'j-1' }, headers: { cookie: `${SESSION_COOKIE}=${'x'.repeat(43)}` } });
    expect((reply.json() as Joined).playerId).toMatch(/^player:/);
  });
});

