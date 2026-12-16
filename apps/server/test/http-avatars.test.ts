import { afterEach, describe, expect, it } from 'vitest';
import type { MatchEvent } from '@mbrg/protocol';
import type { ResultRow } from '../src/core/scoring';
import { StoreError } from '../src/store/store';
import { ANA, BEN, browser, signInAs, startWithAccounts } from './helpers/account-flow';
import type { Accounts, DiscordPerson } from './helpers/account-flow';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { id, put, T0 } from './helpers/history-rows';
import { closeAllServers } from './helpers/server-harness';
import { creationBody } from './helpers/service-harness';
import { openStream } from './helpers/sse-reader';

// Spec 049 T3 (FR-844, FR-845, FR-846, FR-858, NFR-239): the avatar of a Discord account on the public reads (players list,
// leaderboard) and on the `player-joined` event, live and on replay. It is read from `accounts` every time, never stored in the
// events or the players, so an update or a deletion shows at once.

afterEach(closeAllServers);

const AV1 = 'a1'.repeat(16);
const AV2 = `a_${'b2'.repeat(16)}`;
const PUBLIC = { maps: ['dev'], lobbyExpiryHours: 1, maxOpenLobbies: 20 } as const;
const LIMITS = { commands: 100_000, reads: 100_000, anonymous: 100_000, createSource: 100_000, createAll: 100_000, joinSource: 100_000, joinMatch: 100_000, streamSource: 100_000, streamGlobal: 100_000 };
const AN: DiscordPerson = { ...ANA, displayName: 'Ana Account', avatar: AV1 };
const BE: DiscordPerson = { ...BEN, avatar: null };

const start = (): Promise<Accounts> => startWithAccounts({ service: { publicCreation: PUBLIC }, limits: LIMITS });
const post = (a: Accounts, path: string, body: unknown, headers: Record<string, string> = {}): Promise<ClientReply> => request(a.h.port, { method: 'POST', path, body, headers });
const createMatch = async (a: Accounts, requestId = 'o-1'): Promise<string> => ((await post(a, '/matches', creationBody(requestId))).json() as { matchId: string }).matchId;
const join = async (a: Accounts, matchId: string, body: Record<string, unknown>, session?: string): Promise<void> => {
  const reply = await post(a, `/matches/${matchId}/players`, body, session === undefined ? {} : browser(session));
  expect(reply.status, reply.text).toBe(201);
};
const get = (a: Accounts, path: string): Promise<ClientReply> => request(a.h.port, { path });
interface Item {
  playerId: string;
  name?: string;
  avatar?: string;
}
const itemsOf = async (a: Accounts, path: string): Promise<Item[]> => ((await get(a, path)).json() as { items: Item[] }).items;
const avatarsOf = (items: readonly Item[]): Record<string, string | undefined> => Object.fromEntries(items.map((i) => [i.playerId, i.avatar]));

/** A lobby with Ana (avatar), Ben (no avatar) and Zoe (anonymous), joined in that order. */
const lobbyOf = async (a: Accounts): Promise<{ matchId: string; ana: string; ben: string }> => {
  const matchId = await createMatch(a);
  const ana = await signInAs(a.h, a.discord, AN);
  const ben = await signInAs(a.h, a.discord, BE);
  await join(a, matchId, { name: 'Anita', requestId: 'j-1' }, ana);
  await join(a, matchId, { requestId: 'j-2' }, ben);
  await join(a, matchId, { name: 'Zoe', requestId: 'j-3' });
  return { matchId, ana, ben };
};

describe('FR-844 FR-845 the players list', () => {
  it('FR-844 an active Discord account with an avatar has it; the others have no member at all (FR-845), byte for byte as before', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const reply = await get(a, `/matches/${matchId}/players`);
    const items = (reply.json() as { items: Item[] }).items;
    expect(avatarsOf(items)).toStrictEqual({ [`discord:${ANA.id}`]: AV1, [`discord:${BEN.id}`]: undefined, [items[2]!.playerId]: undefined });
    const raws = (reply.text.match(/\{[^{}]*\}/g) ?? []).map((text) => text);
    expect(raws[0]).toBe(`{"playerId":"discord:${ANA.id}","name":"Anita","joinedSeq":${(items[0] as unknown as { joinedSeq: number }).joinedSeq},"avatar":"${AV1}"}`);
    expect(raws[1]).not.toContain('avatar');
    expect(raws[2]).not.toContain('avatar');
  });

  it('FR-846 a new sign-in with a new avatar is served at once, and an avatar removed on Discord is no longer served', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const path = `/matches/${matchId}/players`;
    await signInAs(a.h, a.discord, { ...AN, avatar: AV2 });
    expect(avatarsOf(await itemsOf(a, path))[`discord:${ANA.id}`]).toBe(AV2);
    await signInAs(a.h, a.discord, { ...AN, avatar: null });
    expect(avatarsOf(await itemsOf(a, path))[`discord:${ANA.id}`]).toBeUndefined();
  });

  it('FR-846 FR-858 a deleted account serves no avatar on the very next read, and the joined player stays listed', async () => {
    const a = await start();
    const { matchId, ana } = await lobbyOf(a);
    expect(avatarsOf(await itemsOf(a, `/matches/${matchId}/players`))[`discord:${ANA.id}`]).toBe(AV1);
    const deleted = await post(a, '/account/delete', { confirm: true }, browser(ana));
    expect(deleted.status).toBe(200);
    const after = await itemsOf(a, `/matches/${matchId}/players`);
    expect(after.map((i) => i.playerId)).toContain(`discord:${ANA.id}`);
    expect(avatarsOf(after)[`discord:${ANA.id}`]).toBeUndefined();
  });

  it('FR-844 only the avatar is added: no account name, flag, instant or other account field is on the read', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const reply = await get(a, `/matches/${matchId}/players`);
    expect(reply.text).not.toContain('Ana Account');
    expect(reply.text).not.toMatch(/admin|createdAt|created_ms|lastMs|username|discordId|session/i);
    for (const item of (reply.json() as { items: Record<string, unknown>[] }).items) expect(Object.keys(item).every((k) => ['playerId', 'name', 'joinedSeq', 'avatar'].includes(k))).toBe(true);
  });
});

describe('FR-844 FR-845 the leaderboard', () => {
  const rows = (...pairs: [string, number][]): ResultRow[] => pairs.map(([playerId, points]) => ({ playerId, kind: 'victim', round: 1, choice: 3, correct: points > 0, points }));

  it('FR-844 FR-845 rows of active Discord accounts with an avatar carry it; anonymous, no-avatar and unknown accounts do not', async () => {
    const a = await start();
    await signInAs(a.h, a.discord, AN);
    await signInAs(a.h, a.discord, BE);
    const matchId = id('a');
    put(a.h.base.store, { id: matchId, at: T0 + 10 });
    a.h.base.store.transaction(() =>
      a.h.base.store.putResults(matchId, rows([`discord:${ANA.id}`, 5], [`discord:${BEN.id}`, 3], ['player:Zoe1', 2], ['discord:923456789012345678', 1])),
    );
    const reply = await get(a, `/matches/${matchId}/leaderboard`);
    const items = (reply.json() as { items: (Item & { rank: number })[] }).items;
    expect(items.map((i) => i.playerId)).toStrictEqual([`discord:${ANA.id}`, `discord:${BEN.id}`, 'player:Zoe1', 'discord:923456789012345678']);
    expect(avatarsOf(items)).toStrictEqual({ [`discord:${ANA.id}`]: AV1, [`discord:${BEN.id}`]: undefined, 'player:Zoe1': undefined, 'discord:923456789012345678': undefined });
    expect(reply.text).toContain(`"correctWinner":0,"avatar":"${AV1}"}`);
    // The next read after a deletion has no avatar.
    const session = await signInAs(a.h, a.discord, AN);
    await post(a, '/account/delete', { confirm: true }, browser(session));
    expect(avatarsOf(await itemsOf(a, `/matches/${matchId}/leaderboard`))[`discord:${ANA.id}`]).toBeUndefined();
  });
});

describe('FR-844 FR-846 the player-joined event, live and on replay', () => {
  const joinedOf = (frames: readonly { data: string }[]): { playerId: string; avatar?: string }[] =>
    frames.map((f) => JSON.parse(f.data) as { type: string; playerId: string; avatar?: string }).filter((e) => e.type === 'player-joined');

  it('FR-844 the replay carries the live avatar of each Discord join, and the stored event holds none (PD1)', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const stored = a.h.base.store.eventsAfter(matchId, 0);
    expect(JSON.stringify(stored)).not.toContain('avatar');
    const reader = await openStream({ port: a.h.port, path: `/matches/${matchId}/events`, headers: { 'last-event-id': '0' } });
    const frames = await reader.takeEvents(stored.length);
    expect(avatarsOf(joinedOf(frames))).toStrictEqual({ [`discord:${ANA.id}`]: AV1, [`discord:${BEN.id}`]: undefined, [joinedOf(frames)[2]!.playerId]: undefined });
    const ana = frames.find((f) => f.data.includes(`discord:${ANA.id}`))!;
    expect(ana.data).toBe(`{"type":"player-joined","seq":${ana.id},"playerId":"discord:${ANA.id}","name":"Anita","avatar":"${AV1}"}`);
    reader.close();
  });

  it('FR-846 FR-858 a replay after the deletion of the account, or after a new avatar, serves what the account has now', async () => {
    const a = await start();
    const { matchId, ana } = await lobbyOf(a);
    const count = a.h.base.store.eventsAfter(matchId, 0).length;
    const avatarAfter = async (): Promise<string | undefined> => {
      const reader = await openStream({ port: a.h.port, path: `/matches/${matchId}/events`, headers: { 'last-event-id': '0' } });
      try {
        return avatarsOf(joinedOf(await reader.takeEvents(count)))[`discord:${ANA.id}`];
      } finally {
        reader.close();
      }
    };
    expect(await avatarAfter()).toBe(AV1);
    await signInAs(a.h, a.discord, { ...AN, avatar: AV2 });
    expect(await avatarAfter()).toBe(AV2);
    await post(a, '/account/delete', { confirm: true }, browser(ana));
    await post(a, '/account/delete', { confirm: true }, browser(await signInAs(a.h, a.discord, { ...AN, avatar: AV2 })));
    expect(await avatarAfter()).toBeUndefined();
  });

  it('FR-844 a live join is sent with the avatar to every stream of the match, the same bytes to each (framed once)', async () => {
    const a = await start();
    const matchId = await createMatch(a);
    const first = await openStream({ port: a.h.port, path: `/matches/${matchId}/events` });
    const second = await openStream({ port: a.h.port, path: `/matches/${matchId}/events` });
    const ana = await signInAs(a.h, a.discord, AN);
    const ben = await signInAs(a.h, a.discord, BE);
    await join(a, matchId, { requestId: 'j-1' }, ana);
    await join(a, matchId, { requestId: 'j-2' }, ben);
    const one = await first.takeEvents(2);
    const two = await second.takeEvents(2);
    expect(one.map((f) => f.raw)).toStrictEqual(two.map((f) => f.raw));
    expect(one[0]!.data).toContain(`"avatar":"${AV1}"`);
    expect(one[1]!.data).not.toContain('avatar');
    first.close();
    second.close();
  });

  it('FR-845 a join of a player who is not a Discord account is the event of before spec 049', async () => {
    const a = await start();
    const matchId = await createMatch(a);
    const reader = await openStream({ port: a.h.port, path: `/matches/${matchId}/events` });
    await join(a, matchId, { name: 'Zoe', requestId: 'j-1' });
    const [frame] = await reader.takeEvents(1);
    expect(frame!.data).toMatch(/^\{"type":"player-joined","seq":\d+,"playerId":"player:[^"]+","name":"Zoe"\}$/);
    reader.close();
  });

  it('FR-844 a store that cannot read the avatar does not stop the live event: it goes out without one', async () => {
    const a = await start();
    const matchId = await createMatch(a);
    const reader = await openStream({ port: a.h.port, path: `/matches/${matchId}/events` });
    const ana = await signInAs(a.h, a.discord, AN);
    const store = a.h.base.store as { accountAvatars: typeof a.h.base.store.accountAvatars };
    const original = store.accountAvatars.bind(a.h.base.store);
    store.accountAvatars = () => {
      throw new StoreError('store-failure', 'planted');
    };
    try {
      await join(a, matchId, { requestId: 'j-1' }, ana);
      const [frame] = await reader.takeEvents(1);
      expect(frame!.data).toBe(`{"type":"player-joined","seq":${frame!.id},"playerId":"discord:${ANA.id}","name":"Ana Account"}`);
      // A read that needs the avatar answers unavailable (nothing half-served), and recovers with the store.
      const failing = await get(a, `/matches/${matchId}/players`);
      expect([failing.status, failing.json()]).toStrictEqual([503, { kind: 'unavailable' }]);
    } finally {
      store.accountAvatars = original;
    }
    expect(avatarsOf(await itemsOf(a, `/matches/${matchId}/players`))[`discord:${ANA.id}`]).toBe(AV1);
    reader.close();
  });
});

describe('NFR-239 one batched lookup per page', () => {
  /** Wraps `accountAvatars` of the server's store and records the ids of each call. */
  const spy = (a: Accounts): string[][] => {
    const calls: string[][] = [];
    const store = a.h.base.store as { accountAvatars: typeof a.h.base.store.accountAvatars };
    const original = store.accountAvatars.bind(a.h.base.store);
    store.accountAvatars = (ids) => {
      calls.push([...ids]);
      return original(ids);
    };
    return calls;
  };

  it('NFR-239 a players page is one call with the Discord ids of the page only; a page of anonymous players makes none', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const calls = spy(a);
    await get(a, `/matches/${matchId}/players`);
    expect(calls.map((c) => [...c].sort())).toStrictEqual([[ANA.id, BEN.id]]);
    const anonymous = await createMatch(a, 'o-2');
    await join(a, anonymous, { name: 'Zoe', requestId: 'j-1' });
    await get(a, `/matches/${anonymous}/players`);
    expect(calls).toHaveLength(1);
  });

  it('NFR-239 a cursor page asks only for the ids of its own page', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const calls = spy(a);
    const first = await get(a, `/matches/${matchId}/players?limit=2`);
    const next = (first.json() as { next: string }).next;
    await get(a, `/matches/${matchId}/players?limit=2&cursor=${encodeURIComponent(next)}`);
    // The second page holds only the anonymous player: no lookup at all.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sort()).toStrictEqual([ANA.id, BEN.id]);
  });

  it('NFR-239 the leaderboard page, the replay of a stream and a live join are one call each', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const calls = spy(a);
    const reader = await openStream({ port: a.h.port, path: `/matches/${matchId}/events`, headers: { 'last-event-id': '0' } });
    await reader.takeEvents(a.h.base.store.eventsAfter(matchId, 0).length);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sort()).toStrictEqual([ANA.id, BEN.id]);
    const cal = await signInAs(a.h, a.discord, { id: '323456789012345678', displayName: 'Cal', username: 'cal', avatar: AV2 });
    await join(a, matchId, { requestId: 'j-4' }, cal);
    await reader.takeEvents(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toStrictEqual(['323456789012345678']);
    reader.close();
    const board = id('b');
    put(a.h.base.store, { id: board, at: T0 + 20 });
    a.h.base.store.transaction(() => a.h.base.store.putResults(board, [{ playerId: `discord:${ANA.id}`, kind: 'victim', round: 1, choice: 3, correct: true, points: 3 }]));
    await get(a, `/matches/${board}/leaderboard`);
    expect(calls).toHaveLength(3);
  });
});

describe('FR-844 the events keep their stored shape', () => {
  it('PD1 the stored players and events hold no avatar even after a Discord join with one', async () => {
    const a = await start();
    const { matchId } = await lobbyOf(a);
    const events: MatchEvent[] = a.h.base.store.eventsAfter(matchId, 0);
    expect(events.filter((e) => e.type === 'player-joined')).toHaveLength(3);
    for (const event of events) expect(Object.keys(event)).not.toContain('avatar');
  });
});
