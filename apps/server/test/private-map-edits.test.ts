import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readOwnMap, readOwnMapList } from '@mbrg/protocol';
import type { OwnMap, StepKind } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { createBoundMaps, createMapCatalog } from '../src/service/maps';
import { createMatchService } from '../src/service/matches';
import type { MatchService } from '../src/service/matches';
import { StoreError } from '../src/store/store';
import type { Store } from '../src/store/store';
import { openStore } from '../src/store/sqlite';
import { ANA, BEN, browser, signInAs } from './helpers/account-flow';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { MAP_ID, rowPackage, seedVersion, versionId, volumeIn } from './helpers/private-match-kit';
import { RULES, TIMING, create, createOwned, errorOf, finish, get, post, privateHarness, removeVolumes, signed, start } from './helpers/private-server-kit';
import type { OwnedMatch } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';
import { serviceHarness, withTempDir } from './helpers/service-harness';
import { frameOf } from './helpers/user-map-kit';

// Spec 052 T2.5 (FR-972, FR-973, FR-971): a re-import applies at once with no match in lobby or running, waits otherwise,
// and applies in the very transaction that ends the last one; it can be discarded; a delete drops it.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const HOUR = 3_600_000;

async function rig(cacheSize?: number) {
  const { h, volume, discord } = await privateHarness({}, true, undefined, cacheSize);
  const owner = await signInAs(h, discord, ANA);
  const other = await signInAs(h, discord, BEN);
  seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
  return { h, volume, owner, other };
}
type Rig = Awaited<ReturnType<typeof rig>>;

const upload = (h: ServerHarness, session: string, cells: number, path = `/account/maps/${MAP_ID}/versions`, name = `Cells ${cells}`): Promise<ClientReply> =>
  request(h.port, { method: 'POST', path, headers: { 'content-type': 'application/octet-stream', ...browser(session) }, body: Buffer.from(frameOf(rowPackage(cells), name)) });
const mapOf = (reply: ClientReply): OwnMap => {
  const read = readOwnMap(reply.json());
  if (!read.ok) throw new Error(reply.text);
  return read.value;
};
const listed = async (r: Rig): Promise<OwnMap[]> => {
  const read = readOwnMapList((await get(r.h, '/account/maps', browser(r.owner))).json());
  if (!read.ok) throw new Error('bad list');
  return [...read.value.items];
};
const pointers = (store: Store): [string | null, string | null] => {
  const map = store.userMap(MAP_ID)!;
  return [map.activeVersion, map.pendingVersion];
};
const versions = (store: Store): number[] => store.mapVersions(MAP_ID).map((v) => v.number);
const folderOf = (r: Rig, id: string): string => r.volume.versionDir(MAP_ID, id);
const stageOf = (r: Rig, m: OwnedMatch): string => r.h.base.store.getMatch(m.matchId)!.match.stage;
const host = (service: MatchService, m: OwnedMatch, round: number, step: StepKind): boolean => service.advance({ credential: m.hostToken, matchId: m.matchId, body: { round, step } }).ok;
const hostToEnd = (service: MatchService, m: OwnedMatch): void => {
  for (const round of [1, 2, 3]) for (const step of ['phase-1-close', 'phase-2-close', 'application'] as const) expect(host(service, m, round, step)).toBe(true);
};

describe('a re-import with no match on the map (FR-972)', () => {
  it('is the active version at once and the superseded files go', async () => {
    const r = await rig();
    const reply = await upload(r.h, r.owner, 6);
    expect(reply.status, reply.text).toBe(201);
    expect(mapOf(reply)).toMatchObject({ id: MAP_ID, version: 2, name: 'Cells 6', territories: 6 });
    expect(mapOf(reply).pending).toBeUndefined();
    expect(versions(r.h.base.store)).toStrictEqual([2]);
    expect(existsSync(folderOf(r, versionId(1)))).toBe(false);
    expect((await create(r.h, r.owner, 'r-1')).status).toBe(201);
  });

  it('keeps the version a finished match played', async () => {
    const r = await rig();
    const m = await createOwned(r.h, r.owner, 'r-1');
    await start(r.h, m);
    finish(r.h, m.matchId);
    expect(mapOf(await upload(r.h, r.owner, 6)).version).toBe(2);
    expect(versions(r.h.base.store)).toStrictEqual([1, 2]);
    expect((await get(r.h, `/matches/${m.matchId}/map/map.json`)).bytes.equals(Buffer.from(rowPackage(4).map))).toBe(true);
  });
});

describe('a re-import while matches are on the map (FR-973)', () => {
  it('waits, counts the matches, blocks new ones and applies when the last one ends', async () => {
    const r = await rig();
    const running = await createOwned(r.h, r.owner, 'r-1');
    await start(r.h, running);
    const lobby = await createOwned(r.h, r.owner, 'r-2');
    const reply = await upload(r.h, r.owner, 6);
    expect(mapOf(reply)).toMatchObject({ version: 1, pending: { version: 2, runningMatches: 2 } });
    expect((await listed(r))[0]).toMatchObject({ version: 1, pending: { version: 2, runningMatches: 2 } });
    expect(errorOf(await create(r.h, r.owner, 'r-3'))).toBe('map-edit-pending');
    finish(r.h, running.matchId);
    // Only the lobby is left (its expiry is an hour away).
    expect((await listed(r))[0]).toMatchObject({ pending: { runningMatches: 1 } });
    r.h.clock.set(r.h.base.store.getLobby(lobby.matchId)!.expiresMs);
    r.h.service.start();
    expect(stageOf(r, lobby)).toBe('expired');
    expect((await listed(r))[0]).toMatchObject({ version: 2, territories: 6 });
    expect((await listed(r))[0]!.pending).toBeUndefined();
    expect((await create(r.h, r.owner, 'r-4')).status).toBe(201);
  });

  it('is replaced by a newer one, and discarded on request', async () => {
    const r = await rig();
    const m = await createOwned(r.h, r.owner, 'r-1');
    await upload(r.h, r.owner, 6);
    const second = r.h.base.store.userMap(MAP_ID)!.pendingVersion!;
    expect(mapOf(await upload(r.h, r.owner, 8))).toMatchObject({ pending: { version: 3, runningMatches: 1 } });
    expect(r.h.base.store.mapVersion(second)).toBeUndefined();
    expect(existsSync(folderOf(r, second))).toBe(false);
    const third = r.h.base.store.userMap(MAP_ID)!.pendingVersion!;
    const discarded = await post(r.h, `/account/maps/${MAP_ID}/discard`, {}, signed(r.owner));
    expect(discarded.status, discarded.text).toBe(200);
    expect(mapOf(discarded).pending).toBeUndefined();
    expect(pointers(r.h.base.store)).toStrictEqual([versionId(1), null]);
    expect(existsSync(folderOf(r, third))).toBe(false);
    expect((await post(r.h, `/account/maps/${MAP_ID}/discard`, {}, signed(r.owner))).status).toBe(200);
    expect((await create(r.h, r.owner, 'r-2')).status).toBe(201);
    expect(stageOf(r, m)).toBe('lobby');
  });

  it('is dropped by a delete, while the running match keeps its version to the end', async () => {
    const r = await rig();
    const m = await createOwned(r.h, r.owner, 'r-1');
    await start(r.h, m);
    await upload(r.h, r.owner, 6);
    const pending = r.h.base.store.userMap(MAP_ID)!.pendingVersion!;
    expect((await post(r.h, `/account/maps/${MAP_ID}/delete`, {}, signed(r.owner))).status).toBe(200);
    expect(existsSync(folderOf(r, pending))).toBe(false);
    expect(await listed(r)).toStrictEqual([]);
    expect(errorOf(await upload(r.h, r.owner, 6))).toBe('unknown-map');
    finish(r.h, m.matchId);
    expect(pointers(r.h.base.store)).toStrictEqual([null, null]);
    expect(existsSync(folderOf(r, versionId(1)))).toBe(true);
  });

  it('is refused for another account, an unknown map and an exhausted quota, storing nothing', async () => {
    const r = await rig();
    for (const [session, path] of [[r.other, `/account/maps/${MAP_ID}/versions`], [r.owner, `/account/maps/u-${'z'.repeat(26)}/versions`]] as const) {
      const reply = await upload(r.h, session, 6, path);
      expect([reply.status, reply.json()], path).toStrictEqual([404, { kind: 'unknown-map' }]);
    }
    expect(errorOf(await post(r.h, `/account/maps/${MAP_ID}/discard`, {}, signed(r.other)))).toBe('unknown-map');
    expect(versions(r.h.base.store)).toStrictEqual([1]);
  });
});

describe('promotion in the transaction that ends the last match (FR-973.6, .7)', () => {
  const pend = async (cacheSize?: number, ...names: string[]) => {
    const r = await rig(cacheSize);
    const matches: OwnedMatch[] = [];
    for (const name of names.length === 0 ? ['r-1'] : names) {
      const m = await createOwned(r.h, r.owner, name);
      await start(r.h, m);
      matches.push(m);
    }
    await upload(r.h, r.owner, 6);
    expect(pointers(r.h.base.store)[1]).not.toBeNull();
    return { r, m: matches[0]!, pending: pointers(r.h.base.store)[1]! };
  };

  it('finished by the host', async () => {
    const { r, m, pending } = await pend();
    hostToEnd(r.h.service, m);
    expect(pointers(r.h.base.store)).toStrictEqual([pending, null]);
  });

  it.each([
    ['a clock step', (r: Rig, m: OwnedMatch) => (r.h.clock.set(r.h.service.publicMatch(m.matchId)!.schedule!.c1), r.h.service.tick())],
    ['a host advance', (r: Rig, m: OwnedMatch) => host(r.h.service, m, 1, 'phase-1-close')],
    ['the start check', (r: Rig, _m: OwnedMatch) => r.h.service.start()],
  ])('halted by %s', async (_, end) => {
    const { r, m, pending } = await pend(0);
    appendFileSync(join(folderOf(r, versionId(1)), 'map.json'), ' ');
    end(r, m);
    expect(stageOf(r, m)).toBe('halted');
    expect(pointers(r.h.base.store)).toStrictEqual([pending, null]);
  });

  it('expired by the clock and expired at start', async () => {
    for (const end of [(r: Rig) => r.h.service.tick(), (r: Rig) => r.h.service.start()]) {
      const r = await rig();
      await createOwned(r.h, r.owner, 'r-1');
      await upload(r.h, r.owner, 6);
      const pending = pointers(r.h.base.store)[1];
      r.h.clock.advance(HOUR + 1);
      end(r);
      expect(pointers(r.h.base.store)).toStrictEqual([pending, null]);
    }
  });

  it('left behind with no match at all, applies at start', async () => {
    const r = await rig();
    const id = seedVersion(r.h.base.store, r.volume, { owner: ANA.id, number: 2, pkg: rowPackage(6), pointer: 'pending' });
    r.h.service.start();
    expect(pointers(r.h.base.store)).toStrictEqual([id, null]);
  });
});

describe('a kill around the commit that ends the last match (NFR-290 style)', () => {
  /** A lobby-less match bound and started, with a pending edit, on a database file. */
  function scene(dir: string) {
    const file = join(dir, 'db.sqlite');
    const volume = volumeIn(dir);
    const store = openStore(file);
    const h = serviceHarness({ store, boundMaps: createBoundMaps(volume.versionDir), publicCreation: RULES });
    seedVersion(store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    const out = h.service.createOnOwnMap({ discordId: ANA.id, mapId: MAP_ID, body: { timing: TIMING, requestId: 'r-1' } });
    if (!out.ok) throw new Error(JSON.stringify(out.error));
    const m = { matchId: out.reply.matchId, hostToken: out.reply.hostToken };
    expect(h.service.startMatch({ credential: m.hostToken, matchId: m.matchId, body: {} }).ok).toBe(true);
    const pending = seedVersion(store, volume, { owner: ANA.id, number: 2, pkg: rowPackage(6), pointer: 'pending' });
    const serviceOn = (over: Store): MatchService => createMatchService({ store: over, clock: h.clock, maps: createMapCatalog({}), boundMaps: createBoundMaps(volume.versionDir), settings: h.settings });
    // Play up to the last step.
    const service = serviceOn(store);
    for (const round of [1, 2, 3]) {
      for (const step of ['phase-1-close', 'phase-2-close', 'application'] as const) {
        if (round === 3 && step === 'application') break;
        expect(host(service, m, round, step)).toBe(true);
      }
    }
    return { file, store, m, pending, serviceOn };
  }

  const killing = (store: Store, when: 'before' | 'after'): Store => {
    let promoted = false;
    const die = (): never => {
      store.close();
      throw new StoreError('store-failure', 'killed');
    };
    return {
      ...store,
      settleUserMap: (mapId, nowMs) => {
        if (when === 'before') die();
        promoted = true;
        return store.settleUserMap(mapId, nowMs);
      },
      transaction: <T>(fn: () => T): T => {
        const result = store.transaction(fn);
        if (promoted) die();
        return result;
      },
    };
  };

  it.each(['before', 'after'] as const)('%s the commit leaves all or nothing, and the restart ends promoted', (when) => {
    withTempDir((dir) => {
      const { file, store, m, pending, serviceOn } = scene(dir);
      serviceOn(killing(store, when)).advance({ credential: m.hostToken, matchId: m.matchId, body: { round: 3, step: 'application' } });
      const again = openStore(file);
      const done = again.getMatch(m.matchId)!.match.stage === 'finished';
      expect(done).toBe(when === 'after');
      expect(pointers(again)).toStrictEqual(when === 'after' ? [pending, null] : [versionId(1), pending]);
      if (!done) expect(host(serviceOn(again), m, 3, 'application')).toBe(true);
      expect(again.getMatch(m.matchId)!.match.stage).toBe('finished');
      expect(pointers(again)).toStrictEqual([pending, null]);
      again.close();
    });
  });
});

describe('a failed commit of a re-import', () => {
  it('removes only the new version and leaves the map as it was', async () => {
    const { h, volume, discord } = await privateHarness({
      wrapStore: (store) => ({
        ...store,
        insertUpload: () => {
          throw new StoreError('store-failure', 'planted');
        },
      }),
    });
    const owner = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    const reply = await upload(h, owner, 6);
    expect(errorOf(reply)).toBe('unavailable');
    expect(versions(h.base.store)).toStrictEqual([1]);
    expect(volume.listMaps()).toStrictEqual([{ mapId: MAP_ID, versions: [versionId(1)] }]);
  });
});
