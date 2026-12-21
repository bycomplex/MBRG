import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createServerClient } from '../../bot/src/io/server-client';
import type { Result } from '../../bot/src/io/server-client';
import { ANA, BEN, browser, signInAs } from './helpers/account-flow';
import { KEY_A } from './helpers/history-kit';
import { MAP_ID, rowPackage, seedVersion, versionId } from './helpers/private-match-kit';
import { DISCORD_CREDENTIAL, TIMING, createOwned, finish, get, post, privateHarness, removeVolumes, signed, start } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';

// Spec 052 T2.8 (FR-976, NFR-281, NFR-289): the bot's own client against a server that also holds private matches, and a sweep of the
// log over the private routes.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const NAME = 'Secret Valley';
const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(JSON.stringify(result.failure));
  return result.value;
};

async function world() {
  const made = await privateHarness();
  const { h, volume, discord } = made;
  const owner = await signInAs(h, discord, ANA);
  const guest = await signInAs(h, discord, BEN);
  seedVersion(h.base.store, volume, { owner: ANA.id, name: NAME, pkg: rowPackage(4) });
  const match = await createOwned(h, owner, 'private-finished');
  const joined = await post(h, `/matches/${match.matchId}/players`, { requestId: 'guest-joins' }, browser(guest));
  expect(joined.status).toBe(201);
  await start(h, match);
  finish(h, match.matchId);
  const running = await createOwned(h, owner, 'private-running');
  await start(h, running);
  return { ...made, owner, guest, match, running };
}

describe('the bot beside private matches (FR-976, NFR-289)', () => {
  it('creates, starts and reads its own match; its history, ranking, catalogue and capture sizes show no private one', async () => {
    const { h, match, running } = await world();
    const client = createServerClient({ baseUrl: `http://127.0.0.1:${h.port}`, credential: DISCORD_CREDENTIAL, timeoutMs: 20_000 });

    const config = value(await client.config());
    expect(config.maps).toStrictEqual(['dev']);

    const created = value(await client.create({ mapId: 'dev', timing: TIMING, requestId: 'bot-match', community: KEY_A }));
    value(await client.start(created.matchId, created.hostToken));
    const living = value(await client.match(created.matchId));
    value(await client.submit(created.matchId, { kind: 'victim', round: 1, faction: 1, playerId: ANA.id }));
    finish(h, created.matchId);
    h.clock.advance(60_000);
    expect(living.mapId).toBe('dev');

    const history = value(await client.history({ community: KEY_A, playerId: ANA.id }));
    expect(history.items.map((item) => item.matchId)).toStrictEqual([created.matchId]);
    const ranking = value(await client.ranking({ community: KEY_A, order: 'points', playerId: ANA.id }));
    const seen = JSON.stringify([config, history, ranking, value(await client.leaderboard(created.matchId))]);
    for (const secret of [match.matchId, running.matchId, MAP_ID, versionId(1), NAME]) expect(seen).not.toContain(secret);

    // Captures read the public map addresses, where a private map does not exist; the bot cannot open a match on it either.
    expect(await client.mapSize(MAP_ID)).toBeUndefined();
    expect(await client.territories(MAP_ID)).toBeUndefined();
    expect((await client.factions(MAP_ID)).ok).toBe(false);
    expect((await client.create({ mapId: MAP_ID, timing: TIMING, requestId: 'bot-private' })).ok).toBe(false);
    expect(await client.mapSize('dev')).toBeDefined();
  });
});

describe('the log over the private routes (NFR-281)', () => {
  it('holds no map id, version id, map name, account id, token or volume path', async () => {
    const { h, volume, owner, guest, match } = await world();
    const paths = [`/matches/${match.matchId}`, `/matches/${match.matchId}/map`, `/matches/${match.matchId}/map/map.json`, `/matches/${match.matchId}/map/ids.png`, `/matches/${match.matchId}/map/flags.png`, `/maps/${MAP_ID}/map.json`, '/account/maps', '/account/profile'];
    for (const path of paths) await get(h, path, browser(owner));
    await post(h, `/account/maps/${MAP_ID}/matches`, { timing: TIMING, requestId: 'guest-try' }, signed(guest));
    await post(h, `/account/maps/${MAP_ID}/discard`, {}, signed(owner));
    await post(h, `/account/maps/${MAP_ID}/versions`, { broken: true }, signed(owner));
    // A file gone from the volume, read by a match that was not loaded yet.
    rmSync(`${volume.versionDir(MAP_ID, versionId(1))}/ids.png`);
    await get(h, `/matches/${match.matchId}/map/ids.png`);

    const logged = h.logs.map((event) => JSON.stringify(event)).join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    for (const secret of [MAP_ID, versionId(1), NAME, ANA.id, BEN.id, owner, guest, match.hostToken, DISCORD_CREDENTIAL, 'user-maps']) expect(logged).not.toContain(secret);
  });
});
