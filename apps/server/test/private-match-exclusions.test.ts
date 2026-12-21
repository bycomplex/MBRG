import { afterEach, describe, expect, it } from 'vitest';
import type { MatchSummary, ProfileReply } from '@mbrg/protocol';
import { readProfile } from '@mbrg/protocol';
import { ANA, BEN, browser, signInAs } from './helpers/account-flow';
import type { DiscordPerson } from './helpers/account-flow';
import { bearerHeader } from './helpers/http-client';
import { KEY_A } from './helpers/history-kit';
import { T0, id, put } from './helpers/history-rows';
import { MAP_ID, rowPackage, seedVersion, versionId } from './helpers/private-match-kit';
import { DISCORD_CREDENTIAL, createOwned, finish, get, post, privateHarness, removeVolumes, start } from './helpers/private-server-kit';
import type { OwnedMatch } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';
import { creationBody } from './helpers/service-harness';

// Spec 052 T2.3 (FR-976, NFR-281): a match on a private map is in no public reply, in any stage; each of its signed-in players
// finds it, with the map's name, in the own profile.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const NAME = 'Secret Valley';
const CARL: DiscordPerson = { id: '323456789012345678', displayName: 'Carl', username: 'carl', avatar: null };

async function join(h: ServerHarness, match: OwnedMatch, session: string): Promise<string> {
  const reply = await post(h, `/matches/${match.matchId}/players`, { requestId: `j-${session.slice(0, 8)}` }, browser(session));
  if (reply.status !== 201) throw new Error(reply.text);
  return (reply.json() as { playerToken: string }).playerToken;
}
const predict = async (h: ServerHarness, match: OwnedMatch, player: DiscordPerson, token: string): Promise<void> => {
  const reply = await post(h, `/matches/${match.matchId}/predictions`, { kind: 'winner', faction: 1, playerId: player.id }, bearerHeader(token));
  if (reply.status !== 200) throw new Error(reply.text);
};
const profileOf = async (h: ServerHarness, session: string): Promise<ProfileReply> => {
  const read = readProfile((await get(h, '/account/profile', browser(session))).json());
  if (!read.ok) throw new Error('bad profile');
  return read.value;
};
const listed = async (h: ServerHarness, limit: number): Promise<string[]> => {
  const ids: string[] = [];
  let cursor = '';
  for (;;) {
    const page = (await get(h, `/matches?limit=${limit}${cursor}`)).json() as { items: MatchSummary[]; next?: string };
    ids.push(...page.items.map((m) => m.matchId));
    if (page.next === undefined) return ids;
    cursor = `&cursor=${page.next}`;
  }
};

describe('a private match in every stage (FR-976, NFR-281)', () => {
  it('is in no public reply, leaves no gap in the pages, and is in the profile of its players only', async () => {
    const { h, volume, discord } = await privateHarness();
    const owner = await signInAs(h, discord, ANA);
    const guest = await signInAs(h, discord, BEN);
    const other = await signInAs(h, discord, CARL);
    seedVersion(h.base.store, volume, { owner: ANA.id, name: NAME, pkg: rowPackage(4) });
    const open = async (requestId: string): Promise<string> => ((await post(h, '/matches', creationBody(requestId, { timing: { i: 120, l1: 30, l2: 10 } }))).json() as { matchId: string }).matchId;

    const before = await open('p-1');
    h.clock.advance(1);
    const expired = await createOwned(h, owner, 'expired');
    h.clock.advance(3_600_001);
    h.service.tick();
    const between = await open('p-2');
    h.clock.advance(1);
    const finished = await createOwned(h, owner, 'finished');
    const guestToken = await join(h, finished, guest);
    const ownerToken = await join(h, finished, owner);
    await start(h, finished);
    await predict(h, finished, ANA, ownerToken);
    await predict(h, finished, BEN, guestToken);
    finish(h, finished.matchId);
    const running = await createOwned(h, owner, 'running');
    await start(h, running);
    const halted = await createOwned(h, owner, 'halted');
    await start(h, halted);
    h.base.store.transaction(() => {
      const view = h.base.store.getMatch(halted.matchId)!.match;
      h.base.store.updateMatch({ ...view, stage: 'halted', haltReason: 'map-changed', anchors: null });
    });
    const lobby = await createOwned(h, owner, 'lobby');
    h.clock.advance(1);
    const after = await open('p-3');

    const stages = [expired, finished, running, halted, lobby].map((m) => h.base.store.getMatch(m.matchId)!.match.stage);
    expect(stages).toStrictEqual(['expired', 'finished', 'phase-1', 'halted', 'lobby']);
    for (const limit of [1, 2, 500]) expect(await listed(h, limit)).toStrictEqual([before, between, after]);

    const secrets = [expired, finished, running, halted, lobby].map((m) => m.matchId).concat(MAP_ID, versionId(1), NAME);
    const texts = [
      (await get(h, '/matches')).text,
      (await get(h, '/config')).text,
      (await post(h, '/history', { community: KEY_A }, bearerHeader(DISCORD_CREDENTIAL))).text,
      (await post(h, '/ranking', { community: KEY_A }, bearerHeader(DISCORD_CREDENTIAL))).text,
      (await get(h, '/account/profile', browser(other))).text,
    ];
    for (const text of texts) for (const secret of secrets) expect(text).not.toContain(secret);

    for (const session of [owner, guest]) {
      const profile = await profileOf(h, session);
      expect(profile.recentMatches).toMatchObject([{ matchId: finished.matchId, mapId: MAP_ID, mapName: NAME }]);
    }
    expect((await profileOf(h, other)).recentMatches).toStrictEqual([]);
  });

  it('is left out of history and ranking by its binding, even if a community row named it', async () => {
    const { h, volume } = await privateHarness();
    const store = h.base.store;
    seedVersion(store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    for (const [matchId, at] of [[id('a'), T0 + 100], [id('b'), T0 + 200], [id('c'), T0 + 300]] as const) {
      put(store, { id: matchId, at, community: KEY_A, namespace: 'discord' });
      store.transaction(() => store.putResults(matchId, [{ playerId: 'discord:123', kind: 'victim', round: 1, choice: 3, correct: true, points: 4 }]));
      store.transaction(() => store.putClientName(matchId, 'discord:123', `Name ${matchId}`));
    }
    store.transaction(() => store.bindMatchVersion(id('b'), versionId(1)));
    const far = T0 + 10_000_000;
    expect(store.historyAfter(KEY_A, 'discord', far, undefined, undefined, 50).map((m) => m.matchId)).toStrictEqual([id('c'), id('a')]);
    expect(store.historyCount(KEY_A, 'discord', far, undefined)).toBe(2);
    expect(store.rankingResults(KEY_A, 'discord', undefined).map((r) => r.matchId)).toStrictEqual([id('c'), id('a')]);
    expect(store.rankingNames(KEY_A, 'discord', undefined).map((r) => r.matchId)).toStrictEqual([id('c'), id('a')]);
    expect(store.listMatches(undefined, 50).map((m) => m.matchId)).toStrictEqual([id('a'), id('c')]);
  });
});
