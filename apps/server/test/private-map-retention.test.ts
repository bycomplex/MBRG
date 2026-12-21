import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOBBY_RETENTION_MS } from '../src/store/store';
import type { Store } from '../src/store/store';
import { ANA, BEN, browser, signInAs } from './helpers/account-flow';
import { request } from './helpers/http-client';
import { baseEnv, spawnMain } from './helpers/main-child';
import { MAP_ID, rowPackage, seedVersion, versionId } from './helpers/private-match-kit';
import { createOwned, finish, get, post, privateHarness, removeVolumes, signed, start } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';

// Spec 052 T2.6 (NFR-286, FR-971): what a match refers to stays when its map or its owner goes, what nothing refers to is
// removed; a purged expired lobby frees its version.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const SPARE = `u-${'b'.repeat(26)}`;
const spareVersion = (store: Store): string | undefined => store.mapVersions(SPARE)[0]?.id;

describe('deleting the account (NFR-286)', () => {
  it('removes what no match uses, keeps without owner what a match uses, and discards the pending edit', async () => {
    const { h, volume, discord } = await privateHarness();
    const owner = await signInAs(h, discord, ANA);
    const guest = await signInAs(h, discord, BEN);
    const store = h.base.store;
    seedVersion(store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    seedVersion(store, volume, { owner: ANA.id, mapId: SPARE, pkg: rowPackage(6) });
    const spare = spareVersion(store)!;
    const played = await createOwned(h, owner, 'r-1');
    await start(h, played);
    finish(h, played.matchId);
    const running = await createOwned(h, owner, 'r-2');
    await start(h, running);
    const pending = seedVersion(store, volume, { owner: ANA.id, number: 2, pkg: rowPackage(8), pointer: 'pending' });

    const gone = await post(h, '/account/delete', { confirm: true }, signed(owner));
    expect(gone.status, gone.text).toBe(200);
    // Before any sweep: nothing is promoted for a map with no owner, even when its last match ends.
    finish(h, running.matchId);
    expect(store.userMap(MAP_ID)).toMatchObject({ owner: null, pendingVersion: pending });

    await h.userMaps!.sweep(false);
    expect(store.userMap(SPARE)).toBeUndefined();
    expect(store.mapVersion(spare)).toBeUndefined();
    expect(existsSync(volume.versionDir(SPARE, spare))).toBe(false);
    expect(store.userMap(MAP_ID)).toMatchObject({ owner: null, activeVersion: null, pendingVersion: null });
    expect(store.mapVersion(pending)).toBeUndefined();
    expect(existsSync(volume.versionDir(MAP_ID, pending))).toBe(false);
    expect(store.mapVersions(MAP_ID).map((v) => v.id)).toStrictEqual([versionId(1)]);
    for (const match of [played, running]) {
      expect((await get(h, `/matches/${match.matchId}/map/ids.png`)).status).toBe(200);
      expect((await get(h, `/matches/${match.matchId}`)).status).toBe(200);
    }
    expect((await request(h.port, { path: '/account/profile', headers: browser(guest) })).status).toBe(200);
  });
});

describe('the purge of an expired lobby (FR-971)', () => {
  it('frees the version it was bound to, which the next sweep removes', async () => {
    const { h, volume, discord } = await privateHarness();
    const owner = await signInAs(h, discord, ANA);
    const store = h.base.store;
    seedVersion(store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    const lobby = await createOwned(h, owner, 'r-1');
    seedVersion(store, volume, { owner: ANA.id, number: 2, pkg: rowPackage(6), pointer: 'pending' });
    h.clock.set(store.getLobby(lobby.matchId)!.expiresMs);
    h.service.start();
    expect(store.getMatch(lobby.matchId)!.match.stage).toBe('expired');
    await h.userMaps!.sweep(false);
    expect(store.mapVersion(versionId(1))).toBeDefined(); // the expired lobby is still stored, and bound

    h.clock.advance(LOBBY_RETENTION_MS + 1);
    h.service.start();
    expect(store.getMatch(lobby.matchId)).toBeUndefined();
    await h.userMaps!.sweep(false);
    expect(store.mapVersions(MAP_ID).map((v) => v.number)).toStrictEqual([2]);
    expect(existsSync(volume.versionDir(MAP_ID, versionId(1)))).toBe(false);
  });
});

describe('the sweeps with the switch off (wired in main.ts)', () => {
  const sweeps = async (used: boolean): Promise<boolean> => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-off-'));
    if (used) mkdirSync(join(dir, 'user-maps', 'maps'), { recursive: true });
    const child = spawnMain(baseEnv({ MBRG_USER_MAPS_DIR: join(dir, 'user-maps') }));
    try {
      for (let i = 0; i < 400 && !child.stdout().includes('"listening"'); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
      expect(child.stdout()).toContain('"listening"');
      await new Promise((resolve) => setTimeout(resolve, 200));
      return child.stdout().includes('user-maps-sweep');
    } finally {
      await child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };

  it('never used: nothing runs', async () => {
    expect(await sweeps(false)).toBe(false);
  }, 30_000);

  it('used before: the retention still runs', async () => {
    expect(await sweeps(true)).toBe(true);
  }, 30_000);
});
