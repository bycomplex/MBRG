import { afterEach, describe, expect, it } from 'vitest';
import { errorReply } from '@mbrg/protocol';
import { SESSION_COOKIE, tokenText } from '../src/core/auth';
import type { Route } from '../src/http/router';
import { credentialDigest } from '../src/service/ids';
import { StoreError } from '../src/store/store';
import type { Store } from '../src/store/store';
import { request } from './helpers/http-client';
import { closeAllServers, startServer } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';

// Spec 048 T5: the session stage of the pipeline (stage 1), the cookie/redirect reply plumbing and the Origin check of
// cookie-carrying writes (FR-833). Custom routes over the real server; the accounts are real, the store is in memory.

afterEach(closeAllServers);

const VIEWER = 'https://app.example';
const ANA = '123456789012345678';
const SIGN_IN = { clientId: '111111111111111111', clientSecret: 'shh-secret', redirectUri: 'https://srv.example/auth/callback', viewerOrigin: VIEWER, cookiePath: '/' };
const bytes = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);
const TOKEN = tokenText(bytes(7));

const json = (body: string): { kind: 'success'; status: 200; body: string } => ({ kind: 'success', status: 200, body });

const routes = (): readonly Route[] => [
  { method: 'GET', path: '/who', body: 'none', session: true, decide: (ctx) => json(JSON.stringify({ id: ctx.session?.discordId ?? null, name: ctx.session?.name ?? null, admin: ctx.session?.admin ?? null, failed: ctx.sessionFailed })) },
  { method: 'GET', path: '/plain', body: 'none', decide: (ctx) => json(JSON.stringify({ seen: ctx.session !== undefined, cookies: ctx.cookies ?? null })) },
  { method: 'POST', path: '/write', body: 'object', decide: () => json('{"ok":true}') },
  { method: 'POST', path: '/write-shape', body: 'object', shape: () => errorReply('invalid-request', ['x']), decide: () => json('{"ok":true}') },
  { method: 'POST', path: '/write-auth', body: 'object', authorize: () => errorReply('forbidden'), decide: () => json('{"ok":true}') },
  { method: 'GET', path: '/cookies', body: 'none', decide: () => ({ kind: 'success', status: 200, body: '{"ok":true}', cookies: ['a=1; Path=/', 'b=2; Path=/'] }) },
  { method: 'GET', path: '/go', body: 'none', decide: () => ({ kind: 'redirect', location: 'https://discord.example/x?y=1', cookies: ['c=3; Path=/'] }) },
  { method: 'GET', path: '/account-only', body: 'none', signIn: true, decide: () => json('{"ok":true}') },
];

interface Spy {
  sessionReads: number;
  fail: boolean;
}

async function start(on: boolean, adminIds: readonly string[] = []): Promise<{ h: ServerHarness; spy: Spy }> {
  const spy: Spy = { sessionReads: 0, fail: false };
  const h = await startServer({
    routes,
    accounts: on ? { signIn: SIGN_IN, adminIds } : {},
    wrapStore: (store: Store): Store =>
      new Proxy(store, {
        get(target, key, receiver) {
          if (key === 'sessionByDigest') {
            return (digest: string, nowMs: number) => {
              spy.sessionReads += 1;
              if (spy.fail) throw new StoreError('store-failure', 'planted');
              return target.sessionByDigest(digest, nowMs);
            };
          }
          const value: unknown = Reflect.get(target, key, receiver);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      }),
  });
  return { h, spy };
}

/** Stores the account and a session of `token` that ends `ttlMs` after the clock. */
function signedIn(h: ServerHarness, token = TOKEN, ttlMs = 60_000, id = ANA): void {
  const store = h.base.store;
  const now = h.clock.now();
  store.transaction(() => {
    store.putAccount({ discordId: id, name: 'Ana', avatar: null }, now);
    store.insertSession(credentialDigest(token), id, now + ttlMs);
  });
}

const cookie = (token = TOKEN): Record<string, string> => ({ cookie: `${SESSION_COOKIE}=${token}` });
const who = async (h: ServerHarness, headers: Record<string, string>): Promise<{ id: string | null; name: string | null; admin: boolean | null; failed: boolean }> =>
  (await request(h.port, { path: '/who', headers })).json() as { id: string | null; name: string | null; admin: boolean | null; failed: boolean };

describe('the session stage (spec 048 FR-822, FR-823, NFR-232)', () => {
  it('a live session cookie gives the account, with one indexed store read', async () => {
    const { h, spy } = await start(true);
    signedIn(h);
    expect(await who(h, cookie())).toStrictEqual({ id: ANA, name: 'Ana', admin: false, failed: false });
    expect(spy.sessionReads).toBe(1);
  });

  it('FR-832 an id of the admin list reads as admin', async () => {
    const { h } = await start(true, [ANA]);
    signedIn(h);
    expect((await who(h, cookie())).admin).toBe(true);
  });

  it('a session is live strictly before its expiry (the boundary instant is signed out) and is never extended', async () => {
    const { h } = await start(true);
    signedIn(h, TOKEN, 1_000);
    h.clock.advance(999);
    expect((await who(h, cookie())).id).toBe(ANA);
    h.clock.advance(1);
    expect((await who(h, cookie())).id).toBeNull();
  });

  it('no cookie, an unknown token, a revoked one, a malformed one and a repeated cookie all read as signed out', async () => {
    const { h } = await start(true);
    signedIn(h);
    const other = tokenText(bytes(9));
    expect((await who(h, {})).id).toBeNull();
    expect((await who(h, cookie(other))).id).toBeNull();
    expect((await who(h, { cookie: `${SESSION_COOKIE}=short` })).id).toBeNull();
    expect((await who(h, { cookie: `${SESSION_COOKIE}=${TOKEN}; ${SESSION_COOKIE}=${other}` })).id).toBeNull();
    const store = h.base.store;
    store.transaction(() => store.revokeSession(credentialDigest(TOKEN)));
    expect((await who(h, cookie())).id).toBeNull();
  });

  it('a route that does not declare the session reads nothing: no store call, no account', async () => {
    const { h, spy } = await start(true);
    signedIn(h);
    const reply = (await request(h.port, { path: '/plain', headers: cookie() })).json() as { seen: boolean; cookies: string | null };
    expect(reply.seen).toBe(false);
    expect(reply.cookies).toBe(`${SESSION_COOKIE}=${TOKEN}`);
    expect(spy.sessionReads).toBe(0);
  });

  it('FR-816 while sign-in is off the cookie is ignored (no read) and an account route is sign-in-disabled', async () => {
    const { h, spy } = await start(false);
    signedIn(h);
    expect((await who(h, cookie())).id).toBeNull();
    expect(spy.sessionReads).toBe(0);
    const closed = await request(h.port, { path: '/account-only' });
    expect(closed.status).toBe(404);
    expect(closed.json()).toStrictEqual({ kind: 'sign-in-disabled' });
  });

  it('a storage failure on the session read is signed out with `failed` set (the route decides), not a 500', async () => {
    const { h, spy } = await start(true);
    signedIn(h);
    spy.fail = true;
    const read = await who(h, cookie());
    expect(read).toStrictEqual({ id: null, name: null, admin: null, failed: true });
    expect(h.logs.filter((event) => event.event === 'request-failed')).toHaveLength(0);
  });
});

describe('the Origin check of writes that carry the session cookie (spec 048 FR-833)', () => {
  const write = (h: ServerHarness, headers: Record<string, string>, path = '/write') => request(h.port, { method: 'POST', path, body: {}, headers });

  it('the viewer origin passes; a foreign, a missing, a null and a repeated Origin are forbidden-origin (403)', async () => {
    const { h } = await start(true);
    signedIn(h);
    expect((await write(h, { ...cookie(), origin: VIEWER })).status).toBe(200);
    for (const origin of ['https://evil.example', 'null', 'https://app.example.evil.test', `${VIEWER}/`]) {
      const refused = await write(h, { ...cookie(), origin });
      expect(refused.status, origin).toBe(403);
      expect(refused.json()).toStrictEqual({ kind: 'forbidden-origin' });
    }
    const missing = await write(h, cookie());
    expect(missing.status).toBe(403);
    expect(missing.json()).toStrictEqual({ kind: 'forbidden-origin' });
  });

  it('a cookie that is not even valid still needs the proof (the check looks at the name, not at the account)', async () => {
    const { h } = await start(true);
    const refused = await write(h, { cookie: `${SESSION_COOKIE}=junk`, origin: 'https://evil.example' });
    expect(refused.status).toBe(403);
  });

  it('a write without the session cookie, and any GET, are unaffected (the bot and the credentialed clients send no cookie)', async () => {
    const { h } = await start(true);
    expect((await write(h, {})).status).toBe(200);
    expect((await write(h, { origin: 'https://evil.example' })).status).toBe(200);
    expect((await write(h, { cookie: 'other=1' })).status).toBe(200);
    expect((await request(h.port, { path: '/plain', headers: { ...cookie(), origin: 'https://evil.example' } })).status).toBe(200);
  });

  it('while sign-in is off the check does not apply', async () => {
    const { h } = await start(false);
    expect((await write(h, { ...cookie(), origin: 'https://evil.example' })).status).toBe(200);
  });

  it('the check comes after the shape (invalid-request first) and before authorization (forbidden-origin before forbidden)', async () => {
    const { h } = await start(true);
    const foreign = { ...cookie(), origin: 'https://evil.example' };
    expect((await write(h, foreign, '/write-shape')).json()).toStrictEqual({ kind: 'invalid-request', items: ['x'] });
    expect((await write(h, foreign, '/write-auth')).json()).toStrictEqual({ kind: 'forbidden-origin' });
    expect((await write(h, { ...cookie(), origin: VIEWER }, '/write-auth')).json()).toStrictEqual({ kind: 'forbidden' });
  });
});

describe('cookies and redirects in replies (spec 048 FR-823, FR-820)', () => {
  it('a success carries each cookie as its own Set-Cookie header', async () => {
    const { h } = await start(true);
    const reply = await request(h.port, { path: '/cookies' });
    expect(reply.status).toBe(200);
    expect(reply.headers['set-cookie']).toStrictEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  it('a redirect is a 302 with the location, the cookies, no body, no caching and no referrer', async () => {
    const { h } = await start(true);
    const reply = await request(h.port, { path: '/go' });
    expect(reply.status).toBe(302);
    expect(reply.headers.location).toBe('https://discord.example/x?y=1');
    expect(reply.headers['set-cookie']).toStrictEqual(['c=3; Path=/']);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['referrer-policy']).toBe('no-referrer');
    expect(reply.text).toBe('');
  });
});
