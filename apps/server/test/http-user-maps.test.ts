import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errorReply, readOwnMap, readOwnMapList } from '@mbrg/protocol';
import type { OwnMap } from '@mbrg/protocol';
import { productionRoutes } from '../src/http/server';
import { createMapCatalog, mapForStep } from '../src/service/maps';
import { StoreError } from '../src/store/store';
import type { Store } from '../src/store/store';
import { ANA, BEN, VIEWER, browser, signInAs, startWithAccounts } from './helpers/account-flow';
import type { Accounts } from './helpers/account-flow';
import { raw, request, head } from './helpers/http-client';
import { closeAllServers, errorBody } from './helpers/server-harness';
import { bytesOf, frameOf, gridPackage, inProcessValidator } from './helpers/user-map-kit';
import type { InProcessValidator } from './helpers/user-map-kit';

// Spec 052 T1.7 (FR-952 to FR-954, FR-966 to FR-969, FR-971, FR-974): the private-map routes over a real listener, with the
// real service, the real volume (a temporary folder) and the validator child's own code run in this process. The real child
// process is exercised in `validator-child.test.ts` and once at the end of this file.

afterEach(closeAllServers);
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mbrg-usermaps-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The staging file is removed after the answer went out (nothing waits for it): poll until the folder is empty. */
async function stagingEmpties(): Promise<string[]> {
  let left: string[] = readdirSync(join(dir, 'staging'));
  for (let i = 0; i < 100 && left.length > 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    left = readdirSync(join(dir, 'staging'));
  }
  return left;
}

const bindOf = (target: object, key: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, key);
  return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
};

const pkg = gridPackage({ cols: 3, rows: 2, cell: 4 });
const frame = (name = 'Mi mapa'): Uint8Array => frameOf(pkg, name);

interface Rig {
  readonly a: Accounts;
  readonly validator: InProcessValidator;
  readonly ana: string;
  readonly ben: string;
}
async function rig(caps: Record<string, number> = {}, options: { wrapStore?: (store: Store) => Store } = {}): Promise<Rig> {
  const validator = inProcessValidator();
  const a = await startWithAccounts({ routes: productionRoutes, limits: { anonymous: 10_000, reads: 10_000, commands: 10_000, account: 1000 }, userMaps: { directory: dir, validator, caps: { uploadsPerMinute: 1000, ...caps } }, ...options });
  const ana = await signInAs(a.h, a.discord, ANA);
  const ben = await signInAs(a.h, a.discord, BEN);
  return { a, validator, ana, ben };
}
const upload = (r: Rig, session: string | undefined, bytes: Uint8Array = frame(), extra: Record<string, string> = {}) =>
  request(r.a.h.port, { method: 'POST', path: '/account/maps', headers: { 'content-type': 'application/octet-stream', ...browser(session), ...extra }, body: Buffer.from(bytes) });
const get = (r: Rig, session: string | undefined, path: string) => request(r.a.h.port, { path, headers: browser(session) });
const del = (r: Rig, session: string | undefined, path: string) => request(r.a.h.port, { method: 'POST', path, headers: browser(session) });
const created = async (r: Rig, session: string, name = 'Mi mapa'): Promise<OwnMap> => {
  const reply = await upload(r, session, frame(name));
  expect(reply.status, reply.text).toBe(201);
  const map = readOwnMap(reply.json());
  if (!map.ok) throw new Error('not an own map');
  return map.value;
};

describe('spec 052 T1.7 the switch is off: the routes do not exist', () => {
  it('FR-954 every private-map path is unknown-path, byte for byte like a path that never existed', async () => {
    const a = await startWithAccounts({});
    const session = await signInAs(a.h, a.discord, ANA);
    const nothing = await request(a.h.port, { path: '/account/nothing-here', headers: browser(session) });
    expect(nothing.status).toBe(404);
    for (const [method, path] of [['POST', '/account/maps'], ['GET', '/account/maps'], ['GET', '/account/maps/u-abcdefghijklmnopqrstuvwxyz/files/map.json'], ['POST', '/account/maps/u-abcdefghijklmnopqrstuvwxyz/delete']] as const) {
      const reply = await request(a.h.port, { method, path, headers: browser(session) });
      expect(reply.status, path).toBe(404);
      expect(reply.text, path).toBe(nothing.text);
    }
  });

  it('FR-954 /config is exactly as before while off, and only gains "userMaps":true while on', async () => {
    const off = await startWithAccounts({});
    const offBody = (await request(off.h.port, { path: '/config' })).text;
    expect(offBody).not.toContain('userMaps');
    const on = await rig();
    const onBody = (await request(on.a.h.port, { path: '/config' })).text;
    expect(onBody).toBe(offBody.replace(/\}$/, ',"userMaps":true}'));
  });

  it('FR-954 with the switch on, the public routes (/matches, /maps/*) answer the very bytes they answer with it off', async () => {
    const off = await startWithAccounts({});
    const on = await rig();
    for (const path of ['/maps/dev/map.json', '/maps/u-abcdefghijklmnopqrstuvwxyz/map.json', '/maps/dev/presentation.json']) {
      const a = await request(off.h.port, { path });
      const b = await request(on.a.h.port, { path });
      expect([b.status, b.text], path).toStrictEqual([a.status, a.text]);
    }
  });
});

describe('spec 052 T1.7 only a signed-in account', () => {
  it('FR-952 signed out: unauthorized on every route, and the body is never read (the connection closes)', async () => {
    const r = await rig();
    for (const [method, path] of [['GET', '/account/maps'], ['GET', '/account/maps/u-abcdefghijklmnopqrstuvwxyz/files/map.json'], ['POST', '/account/maps/u-abcdefghijklmnopqrstuvwxyz/delete']] as const) {
      const reply = await request(r.a.h.port, { method, path, headers: { origin: VIEWER } });
      expect([reply.status, reply.text], path).toStrictEqual([401, errorBody('unauthorized')]);
    }
    const hung = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': '5000', connection: 'keep-alive' })]);
    expect([hung.status, hung.body, hung.closed]).toStrictEqual([401, errorBody('unauthorized'), true]);
    expect(r.validator.jobs).toHaveLength(0);
  });

  it('FR-833 an upload from another origin with the session cookie is forbidden-origin before its body', async () => {
    const r = await rig();
    const hung = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': '5000', cookie: `mbrg_session=${r.ana}`, origin: 'https://evil.example', connection: 'keep-alive' })]);
    expect([hung.status, hung.body, hung.closed]).toStrictEqual([403, errorBody('forbidden-origin'), true]);
  });
});

describe('spec 052 T1.7 create, list, read, delete', () => {
  it('FR-967 FR-969 a valid package becomes a private map: 201, listed, its three files served byte for byte as private, no-store', async () => {
    const r = await rig();
    const map = await created(r, r.ana, 'Mi mapa');
    expect(map).toMatchObject({ name: 'Mi mapa', version: 1, territories: 6, factions: 2, flags: false });
    expect(map.id).toMatch(/^u-[a-z0-9]{26}$/);
    expect(map.bytes).toBe(pkg.map.length + pkg.ids.length + pkg.presentation.length);
    const list = readOwnMapList((await get(r, r.ana, '/account/maps')).json());
    expect(list.ok && list.value.items).toStrictEqual([map]);
    for (const [name, bytes, type] of [['map.json', pkg.map, 'application/json'], ['ids.png', pkg.ids, 'image/png'], ['presentation.json', pkg.presentation, 'application/json']] as const) {
      const file = await get(r, r.ana, `/account/maps/${map.id}/files/${name}`);
      expect(file.status, name).toBe(200);
      expect(Buffer.from(file.bytes).equals(Buffer.from(bytes)), name).toBe(true);
      expect(file.headers['content-type']).toBe(type);
      expect(file.headers['cache-control']).toBe('private, no-store');
    }
    // The folder is under the opaque ids only, and nothing is left staged.
    const [versionFolder] = readdirSync(join(dir, 'maps', map.id));
    expect(versionFolder).toMatch(/^v-[a-z0-9]{26}$/);
    expect(await stagingEmpties()).toStrictEqual([]);
  });

  it('FR-974 the new map loads without a restart: its digest is the one a catalogue computes from its folder', async () => {
    const r = await rig();
    const map = await created(r, r.ana);
    const [versionId] = readdirSync(join(dir, 'maps', map.id));
    const catalog = createMapCatalog({ [map.id]: join(dir, 'maps', map.id, versionId as string) });
    expect(catalog.load(map.id)?.digest).toBe(map.digest);
    expect(mapForStep(catalog, map.id, map.digest)).not.toBeNull();
  });

  it('FR-968 the map name is never part of a path: a hostile name stores under the ids and is shown as sent', async () => {
    const r = await rig();
    const map = await created(r, r.ana, '../../etc/passwd');
    expect(map.name).toBe('../../etc/passwd');
    expect(existsSync(join(dir, 'maps', map.id))).toBe(true);
    expect(readdirSync(dir).sort()).toStrictEqual(['maps', 'staging']);
  });

  it('FR-953 another account, a deleted map, an unknown id and a malformed id all get the same bytes', async () => {
    const r = await rig();
    const map = await created(r, r.ana);
    const unknown = errorBody('unknown-map');
    for (const path of [
      `/account/maps/${map.id}/files/map.json`, // Ben asks for Ana's map
      '/account/maps/u-zzzzzzzzzzzzzzzzzzzzzzzzzz/files/map.json',
      '/account/maps/not-an-id/files/map.json',
      `/account/maps/${map.id}/files/flags.png`, // no atlas in this milestone
    ]) {
      const reply = await get(r, path.includes('files/flags.png') ? r.ana : r.ben, path);
      expect([reply.status, reply.text], path).toStrictEqual([404, unknown]);
    }
    for (const path of [`/account/maps/${map.id}/delete`, '/account/maps/u-zzzzzzzzzzzzzzzzzzzzzzzzzz/delete', '/account/maps/not-an-id/delete']) {
      const reply = await del(r, r.ben, path);
      expect([reply.status, reply.text], path).toStrictEqual([404, unknown]);
    }
    // Ana's map is untouched, and Ben lists nothing.
    expect((await get(r, r.ana, `/account/maps/${map.id}/files/map.json`)).status).toBe(200);
    const list = readOwnMapList((await get(r, r.ben, '/account/maps')).json());
    expect(list.ok && list.value.items).toStrictEqual([]);
  });

  it('FR-971 deleting a map hides it at once, removes its files and rows, frees the quota, and a second delete is unknown-map', async () => {
    const r = await rig({ mapsPerAccount: 1 });
    const map = await created(r, r.ana);
    expect((await upload(r, r.ana)).status).toBe(409); // map-limit
    const done = await del(r, r.ana, `/account/maps/${map.id}/delete`);
    expect([done.status, done.text]).toStrictEqual([200, '{"deleted":true}']);
    expect(existsSync(join(dir, 'maps', map.id))).toBe(false);
    expect(r.a.h.base.store.userMap(map.id)).toBeUndefined();
    expect(r.a.h.base.store.mapVersions(map.id)).toStrictEqual([]);
    const list = readOwnMapList((await get(r, r.ana, '/account/maps')).json());
    expect(list.ok && list.value.items).toStrictEqual([]);
    expect((await del(r, r.ana, `/account/maps/${map.id}/delete`)).status).toBe(404);
    expect((await get(r, r.ana, `/account/maps/${map.id}/files/map.json`)).status).toBe(404);
    expect((await upload(r, r.ana)).status).toBe(201); // the slot of the map count is free again
  });
});

describe('spec 052 T1.7 refusals', () => {
  it('FR-964 a package that does not validate is 422 invalid-package with its closed items, nothing stored, nothing staged, no quota used', async () => {
    const r = await rig({ uploadsPerDay: 1 });
    const bad = await upload(r, r.ana, frameOf({ ...pkg, ids: bytesOf('not a png at all') }));
    expect([bad.status, bad.json()]).toStrictEqual([422, { kind: 'invalid-package', items: ['invalid-png'] }]);
    const flagged = await upload(r, r.ana, frameOf(pkg, 'F', [{ name: 'flags.png', bytes: bytesOf('x') }]));
    expect([flagged.status, flagged.json()]).toStrictEqual([422, { kind: 'invalid-package', items: ['unknown-file'] }]);
    expect(await stagingEmpties()).toStrictEqual([]);
    expect(readdirSync(join(dir, 'maps'))).toStrictEqual([]);
    expect(r.a.h.base.store.uploadsSince('123456789012345678', 0)).toBe(0);
    // The one upload of the day is still there.
    expect((await upload(r, r.ana)).status).toBe(201);
  });

  it('FR-966 the daily quota is charged only on success and frees after 24 hours', async () => {
    const r = await rig({ uploadsPerDay: 2 });
    r.validator.answers.push({ ok: false, kind: 'validator-timeout' });
    expect((await upload(r, r.ana)).status).toBe(503); // a validator timeout used nothing
    expect((await upload(r, r.ana)).status).toBe(201);
    expect((await upload(r, r.ana)).status).toBe(201);
    const third = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': String(frame().length), cookie: `mbrg_session=${r.ana}`, origin: VIEWER, connection: 'keep-alive' })]);
    expect([third.status, third.body, third.closed]).toStrictEqual([429, errorBody('upload-quota'), true]);
    r.a.h.clock.set(r.a.h.clock.now() + 24 * 3600 * 1000 + 1);
    expect((await upload(r, r.ana)).status).toBe(201);
  });

  it('FR-965 one upload per account at a time: the second answers upload-in-progress before its body, and the slot frees afterwards', async () => {
    const r = await rig();
    let open!: () => void;
    r.validator.gate = new Promise<void>((resolve) => (open = resolve));
    const first = upload(r, r.ana);
    while (r.validator.jobs.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': '5000', cookie: `mbrg_session=${r.ana}`, origin: VIEWER, connection: 'keep-alive' })]);
    expect([second.status, second.body, second.closed]).toStrictEqual([409, errorBody('upload-in-progress'), true]);
    // Ben has his own slot.
    r.validator.gate = undefined;
    expect((await upload(r, r.ben)).status).toBe(201);
    open();
    expect((await first).status).toBe(201);
    expect((await upload(r, r.ana)).status).toBe(201);
  });

  it('FR-965 the caps: map count, account bytes and the volume are refused before the body, with their own kinds', async () => {
    for (const [caps, kind, status] of [
      [{ mapsPerAccount: 1 }, 'map-limit', 409],
      [{ accountBytes: 100 }, 'account-storage-full', 409],
      [{ totalBytes: 100 }, 'storage-full', 507],
    ] as const) {
      const r = await rig(caps);
      if (kind === 'map-limit') await created(r, r.ana);
      const hung = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': String(frame().length), cookie: `mbrg_session=${r.ana}`, origin: VIEWER, connection: 'keep-alive' })]);
      expect([hung.status, hung.body, hung.closed], kind).toStrictEqual([status, errorBody(kind), true]);
      await r.a.h.close();
    }
  });

  it('FR-965 a full validator queue is validator-busy, before the body when it is already full and after it when it filled meanwhile', async () => {
    const r = await rig();
    r.validator.busy = true;
    const early = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': '5000', cookie: `mbrg_session=${r.ana}`, origin: VIEWER, connection: 'keep-alive' })]);
    expect([early.status, early.body, early.closed]).toStrictEqual([503, errorBody('validator-busy'), true]);
    r.validator.busy = false;
    r.validator.answers.push({ ok: false, kind: 'validator-busy' });
    const late = await upload(r, r.ana);
    expect([late.status, late.text]).toStrictEqual([503, errorBody('validator-busy')]);
    expect(await stagingEmpties()).toStrictEqual([]);
  });

  it('FR-964 a validator that crashes is unavailable (503) and leaves nothing', async () => {
    const r = await rig();
    r.validator.answers.push({ ok: false, kind: 'unavailable' });
    const reply = await upload(r, r.ana);
    expect([reply.status, reply.text]).toStrictEqual([503, errorBody('unavailable')]);
    expect(await stagingEmpties()).toStrictEqual([]);
    expect(readdirSync(join(dir, 'maps'))).toStrictEqual([]);
  });

  it('FR-963 a frame with a bad magic is refused as soon as its first bytes arrive: 422 without waiting for the rest', async () => {
    const r = await rig();
    const body = Buffer.from(frame());
    body[0] = 0x58;
    const reply = await raw(r.a.h.port, [head('POST', '/account/maps', { 'content-length': String(body.length), cookie: `mbrg_session=${r.ana}`, origin: VIEWER, connection: 'keep-alive' }), body.subarray(0, 40)]);
    expect([reply.status, JSON.parse(reply.body), reply.closed]).toStrictEqual([422, { kind: 'invalid-package', items: ['bad-magic'] }, true]);
    expect(r.validator.jobs).toHaveLength(0);
    expect(await stagingEmpties()).toStrictEqual([]);
  });

  it('FR-963 a frame whose sizes do not add up to its Content-Length is invalid-package size-mismatch', async () => {
    const r = await rig();
    const body = Buffer.concat([Buffer.from(frame()), Buffer.from([1, 2, 3])]);
    const reply = await upload(r, r.ana, body);
    expect([reply.status, reply.json()]).toStrictEqual([422, { kind: 'invalid-package', items: ['size-mismatch'] }]);
    expect(r.validator.jobs).toHaveLength(0);
  });

  it('FR-967 a full disk while the body arrives is storage-full (507) and nothing is left; a full disk when the file opens is the same', async () => {
    const enospc = Object.assign(new Error('no space'), { code: 'ENOSPC' });
    for (const where of ['write', 'open'] as const) {
      const validator = inProcessValidator();
      const a = await startWithAccounts({
        routes: productionRoutes,
        limits: { anonymous: 10_000, reads: 10_000, commands: 10_000, account: 1000 },
        userMaps: {
          directory: join(dir, where),
          validator,
          caps: { uploadsPerMinute: 1000 },
          wrapVolume: (volume) => ({
            ...volume,
            openStaging: async (staging) => {
              if (where === 'open') throw enospc;
              const handle = await volume.openStaging(staging);
              return new Proxy(handle, { get: (target, key) => (key === 'write' ? () => Promise.reject(enospc) : bindOf(target, key)) });
            },
          }),
        },
      });
      const session = await signInAs(a.h, a.discord, ANA);
      const reply = await request(a.h.port, { method: 'POST', path: '/account/maps', headers: { ...browser(session), 'content-type': 'application/octet-stream' }, body: Buffer.from(frame()) });
      expect([reply.status, reply.text], where).toStrictEqual([507, errorBody('storage-full')]);
      expect(validator.jobs, where).toHaveLength(0);
      let left = readdirSync(join(dir, where, 'staging'));
      for (let i = 0; i < 100 && left.length > 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        left = readdirSync(join(dir, where, 'staging'));
      }
      expect(left, where).toStrictEqual([]);
      expect(a.h.base.store.userMapCount(ANA.id), where).toBe(0);
    }
  });

  it('FR-969 a failure of the database after the files moved removes them: 503, no folder, no row, no quota used', async () => {
    const r = await rig({}, {
      wrapStore: (store: Store): Store =>
        new Proxy(store, {
          get(target, key, receiver) {
            const value: unknown = Reflect.get(target, key, receiver);
            if (key === 'insertUpload') return () => { throw new StoreError('store-failure', 'planted'); };
            return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
          },
        }),
    });
    const reply = await upload(r, r.ana);
    expect([reply.status, reply.text]).toStrictEqual([503, errorBody('unavailable')]);
    expect(readdirSync(join(dir, 'maps'))).toStrictEqual([]);
    expect(r.a.h.base.store.userMapCount('123456789012345678')).toBe(0);
  });
});

describe('spec 052 T1.7 sweeps', () => {
  it('FR-967 at start every staged upload goes; later only those older than an hour', async () => {
    const r = await rig();
    const volume = r.a.h.volume!;
    const old = volume.staging('a'.repeat(32));
    const fresh = volume.staging('b'.repeat(32));
    writeFileSync(old.file, 'x');
    mkdirSync(fresh.out);
    writeFileSync(fresh.file, 'y');
    const longAgo = new Date(r.a.h.clock.now() - 2 * 3600 * 1000);
    utimesSync(old.file, longAgo, longAgo);
    const hourly = await r.a.h.userMaps!.sweep(false);
    expect(hourly.staging).toBe(1);
    expect(existsSync(old.file)).toBe(false);
    expect(existsSync(fresh.file)).toBe(true);
    const atStart = await r.a.h.userMaps!.sweep(true);
    expect(atStart.staging).toBe(1);
    expect(await stagingEmpties()).toStrictEqual([]);
  });

  it('FR-969 a package that moved in and was never committed (a kill between the rename and the commit) is removed at the next start', async () => {
    const r = await rig();
    const stray = join(dir, 'maps', 'u-aaaaaaaaaaaaaaaaaaaaaaaaaa', 'v-bbbbbbbbbbbbbbbbbbbbbbbbbb');
    mkdirSync(stray, { recursive: true });
    writeFileSync(join(stray, 'map.json'), '{}');
    const map = await created(r, r.ana);
    const report = await r.a.h.userMaps!.sweep(true);
    expect(report.folders).toBe(1);
    expect(existsSync(join(dir, 'maps', 'u-aaaaaaaaaaaaaaaaaaaaaaaaaa'))).toBe(false);
    // A good map is not touched.
    expect((await get(r, r.ana, `/account/maps/${map.id}/files/map.json`)).status).toBe(200);
    // A stray folder inside a live map is removed too.
    const inside = join(dir, 'maps', map.id, 'v-cccccccccccccccccccccccccc');
    mkdirSync(inside);
    expect((await r.a.h.userMaps!.sweep(true)).folders).toBe(1);
    expect(existsSync(inside)).toBe(false);
  });

  it('FR-971 the maps of a deleted account are nobody\'s: the sweep removes them, rows and files', async () => {
    const r = await rig();
    const map = await created(r, r.ana);
    const gone = await request(r.a.h.port, { method: 'POST', path: '/account/delete', headers: browser(r.ana), body: { confirm: true } });
    expect(gone.status, gone.text).toBe(200);
    expect(r.a.h.base.store.userMap(map.id)?.owner).toBeNull();
    const report = await r.a.h.userMaps!.sweep(true);
    expect(report.versions).toBe(1);
    expect(report.maps).toBe(1);
    expect(existsSync(join(dir, 'maps', map.id))).toBe(false);
    expect(r.a.h.base.store.userMap(map.id)).toBeUndefined();
  });

  it('FR-966 the upload rows older than two days are purged', async () => {
    const r = await rig();
    await created(r, r.ana);
    const store = r.a.h.base.store;
    expect(store.uploadsSince('123456789012345678', 0)).toBe(1);
    r.a.h.clock.set(r.a.h.clock.now() + 3 * 24 * 3600 * 1000);
    await r.a.h.userMaps!.sweep(false);
    expect(store.uploadsSince('123456789012345678', 0)).toBe(0);
  });
});

describe('spec 052 T1.7 closed logs', () => {
  it('NFR-281 the events are closed words and counts: no account id, map id, name, path or size', async () => {
    const r = await rig({ uploadsPerDay: 1 });
    const map = await created(r, r.ana, 'Secret Name');
    await upload(r, r.ana, frameOf({ ...pkg, ids: bytesOf('png?') })); // refused: quota (before) -> upload-refused
    await del(r, r.ana, `/account/maps/${map.id}/delete`);
    await r.a.h.userMaps!.sweep(true);
    const events = r.a.h.logs.filter((e) => ['user-map-saved', 'user-map-deleted', 'upload-refused', 'validator', 'user-maps-sweep'].includes(e.event));
    expect(events.map((e) => e.event)).toStrictEqual(expect.arrayContaining(['user-map-saved', 'user-map-deleted', 'upload-refused']));
    const text = JSON.stringify(r.a.h.logs);
    for (const secret of [map.id, 'Secret Name', dir, '123456789012345678', ANA.displayName, map.digest]) expect(text, secret).not.toContain(secret);
    expect(errorReply('upload-quota').kind).toBe('upload-quota');
  });
});

describe('spec 052 T1.7 the real validator child, end to end', () => {
  it('FR-964 a package uploaded through the server is validated by a child process and stored', async () => {
    const { createPackageValidator } = await import('../src/service/package-validator');
    const validator = createPackageValidator({ heapMb: 384, timeoutMs: 30_000, queue: 4 });
    const a = await startWithAccounts({ routes: productionRoutes, userMaps: { directory: dir, validator, caps: { uploadsPerMinute: 100 } } });
    try {
      const session = await signInAs(a.h, a.discord, ANA);
      const reply = await request(a.h.port, { method: 'POST', path: '/account/maps', headers: { ...browser(session), 'content-type': 'application/octet-stream' }, body: Buffer.from(frame('Real')) });
      expect(reply.status, reply.text).toBe(201);
      const map = readOwnMap(reply.json());
      expect(map.ok && map.value.name).toBe('Real');
      const [version] = readdirSync(join(dir, 'maps', (map.ok ? map.value.id : '') as string));
      expect(readFileSync(join(dir, 'maps', (map.ok ? map.value.id : '') as string, version as string, 'ids.png')).equals(Buffer.from(pkg.ids))).toBe(true);
    } finally {
      await validator.close();
    }
  }, 60_000);
});

describe('spec 052 T1.7 races found in review', () => {
  it('FR-969 an account deleted while its package is validated gets unauthorized, not a 500: no row, no folder, no failure line', async () => {
    const r = await rig();
    let open!: () => void;
    r.validator.gate = new Promise<void>((resolve) => (open = resolve));
    const pending = upload(r, r.ana);
    while (r.validator.jobs.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    const gone = await request(r.a.h.port, { method: 'POST', path: '/account/delete', headers: browser(r.ana), body: { confirm: true } });
    expect(gone.status, gone.text).toBe(200);
    open();
    const reply = await pending;
    expect([reply.status, reply.text]).toStrictEqual([401, errorBody('unauthorized')]);
    expect(readdirSync(join(dir, 'maps'))).toStrictEqual([]);
    expect(await stagingEmpties()).toStrictEqual([]);
    expect(r.a.h.base.store.userMapCount(ANA.id)).toBe(0);
    expect(r.a.h.logs.filter((e) => e.event === 'request-failed')).toStrictEqual([]);
    expect(r.a.h.logs.filter((e) => e.event === 'user-map-saved')).toStrictEqual([]);
  });

  it('FR-969 a sweep that runs between the creation of the map folder and the move into it leaves the upload valid', async () => {
    const { rename } = await import('node:fs/promises');
    let swept: { folders: number } | undefined;
    let service: { sweep(atStart: boolean): Promise<{ folders: number }> } | undefined;
    const validator = inProcessValidator();
    const a = await startWithAccounts({
      routes: productionRoutes,
      limits: { anonymous: 10_000, reads: 10_000, commands: 10_000, account: 1000 },
      userMaps: {
        directory: dir,
        validator,
        caps: { uploadsPerMinute: 1000 },
        wrapVolume: (volume) => ({
          ...volume,
          // The very order of the real commit (mkdir, then rename), with the sweep forced in between.
          commit: async (staging, mapId, versionId) => {
            mkdirSync(join(dir, 'maps', mapId), { recursive: true });
            swept = await (service as NonNullable<typeof service>).sweep(true);
            await rename(staging.out, volume.versionDir(mapId, versionId));
          },
        }),
      },
    });
    service = a.h.userMaps as NonNullable<typeof service>;
    const session = await signInAs(a.h, a.discord, ANA);
    const reply = await request(a.h.port, { method: 'POST', path: '/account/maps', headers: { ...browser(session), 'content-type': 'application/octet-stream' }, body: Buffer.from(frame()) });
    expect(reply.status, reply.text).toBe(201);
    expect(swept?.folders).toBe(0); // the empty folder of the map being committed was not taken for a stray
    const map = readOwnMap(reply.json());
    expect(map.ok && existsSync(join(dir, 'maps', map.value.id))).toBe(true);
    const file = await request(a.h.port, { path: `/account/maps/${map.ok ? map.value.id : ''}/files/map.json`, headers: browser(session) });
    expect(file.status).toBe(200);
  });
});
