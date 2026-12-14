import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { PENDING_COOKIE, SESSION_COOKIE } from '../src/core/auth';
import { productionRoutes } from '../src/http/server';
import { StoreError } from '../src/store/store';
import type { Store } from '../src/store/store';
import { fakeDiscord } from './helpers/fake-discord';
import type { FakeDiscord } from './helpers/fake-discord';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { closeAllServers, startServer } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';

// Spec 048 T6: the account routes over the real server, the real account service and a scripted Discord port (NFR-236).

afterEach(closeAllServers);

const VIEWER = 'https://app.example';
const ANA = '123456789012345678';
const BEN = '223456789012345678';
const SIGN_IN = { clientId: '111111111111111111', clientSecret: 'shh-secret', redirectUri: 'https://srv.example/auth/callback', viewerOrigin: VIEWER, cookiePath: '/' };
const ANA_USER = { id: ANA, displayName: 'Ana', username: 'ana', avatar: 'a_ffffffffffffffffffffffffffffffff' };
const BEN_USER = { id: BEN, displayName: null as unknown as string, username: 'ben', avatar: null };
const DAY_SECONDS = 86_400;

interface Spy {
  failTake: boolean;
  calls: string[];
}

async function start(
  options: { on?: boolean; limits?: { signIn?: number; account?: number }; adminIds?: readonly string[] } = {},
): Promise<{ h: ServerHarness; discord: FakeDiscord; spy: Spy }> {
  const discord = fakeDiscord();
  const spy: Spy = { failTake: false, calls: [] };
  const h = await startServer({
    routes: (service, settings, accounts) => productionRoutes(service, settings, accounts),
    accounts: options.on === false ? {} : { signIn: SIGN_IN, adminIds: options.adminIds ?? [] },
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    discord,
    wrapStore: (store: Store): Store =>
      new Proxy(store, {
        get(target, key, receiver) {
          const value: unknown = Reflect.get(target, key, receiver);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            if (typeof key === 'string') spy.calls.push(key);
            if (key === 'takePending' && spy.failTake) throw new StoreError('store-failure', 'planted');
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      }),
  });
  return { h, discord, spy };
}

const b64url = (buffer: Buffer): string => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const challengeOf = (verifier: string): string => b64url(createHash('sha256').update(verifier, 'ascii').digest());

/** The `name=value` pairs of the Set-Cookie headers of a reply (a cleared cookie has an empty value). */
function cookiesOf(reply: ClientReply): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of reply.headers['set-cookie'] ?? []) {
    const [pair] = line.split(';');
    const at = (pair ?? '').indexOf('=');
    if (at > 0) out[(pair as string).slice(0, at)] = (pair as string).slice(at + 1);
  }
  return out;
}
const setCookieLine = (reply: ClientReply, name: string): string => (reply.headers['set-cookie'] ?? []).find((line) => line.startsWith(`${name}=`)) ?? '';
const jar = (pairs: Record<string, string | undefined>): string =>
  Object.entries(pairs)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');

interface Started {
  readonly state: string;
  readonly challenge: string;
  readonly pending: string;
  readonly reply: ClientReply;
}

async function begin(h: ServerHarness, returnTo?: string): Promise<Started> {
  const path = returnTo === undefined ? '/auth/start' : `/auth/start?return=${encodeURIComponent(returnTo)}`;
  const reply = await request(h.port, { path });
  expect(reply.status, reply.text).toBe(302);
  const url = new URL(reply.headers.location as string);
  return { state: url.searchParams.get('state') as string, challenge: url.searchParams.get('code_challenge') as string, pending: cookiesOf(reply)[PENDING_COOKIE] as string, reply };
}

const callback = (h: ServerHarness, query: Record<string, string>, cookies: Record<string, string | undefined>): Promise<ClientReply> =>
  request(h.port, { path: `/auth/callback?${new URLSearchParams(query).toString()}`, headers: { cookie: jar(cookies) } });

/** A whole sign-in: start, then the return with a code that Discord (the fake) redeems for `user`. */
async function signIn(
  h: ServerHarness,
  discord: FakeDiscord,
  user: { id: string; displayName: string; username: string; avatar: string | null },
  options: { returnTo?: string; session?: string; code?: string } = {},
): Promise<{ session: string; reply: ClientReply; started: Started }> {
  const started = await begin(h, options.returnTo);
  const code = options.code ?? `code-${discord.calls.length}-${user.id}`;
  discord.give(code, { user });
  const reply = await callback(h, { code, state: started.state }, { [PENDING_COOKIE]: started.pending, [SESSION_COOKIE]: options.session });
  return { session: cookiesOf(reply)[SESSION_COOKIE] ?? '', reply, started };
}

const me = async (h: ServerHarness, session: string | undefined): Promise<unknown> =>
  (await request(h.port, { path: '/me', headers: session === undefined ? {} : { cookie: jar({ [SESSION_COOKIE]: session }) } })).json();
const post = (h: ServerHarness, path: string, session: string | undefined, body?: unknown, origin: string | null = VIEWER): Promise<ClientReply> =>
  request(h.port, {
    method: 'POST',
    path,
    ...(body === undefined ? {} : { body }),
    headers: { ...(session === undefined ? {} : { cookie: jar({ [SESSION_COOKIE]: session }) }), ...(origin === null ? {} : { origin }) },
  });

describe('sign-in is off (spec 048 FR-816)', () => {
  it('every account route answers sign-in-disabled (404) and nothing is stored', async () => {
    const { h } = await start({ on: false });
    for (const [method, path] of [
      ['GET', '/auth/start'],
      ['GET', '/auth/callback?code=x&state=y'],
      ['GET', '/me'],
      ['POST', '/auth/signout'],
      ['POST', '/account/delete'],
    ] as const) {
      const reply = await request(h.port, { method, path, ...(method === 'POST' && path === '/account/delete' ? { body: { confirm: true } } : {}) });
      expect(reply.status, path).toBe(404);
      expect(reply.json(), path).toStrictEqual({ kind: 'sign-in-disabled' });
    }
    expect(h.base.store.authOldestExpiryMs()).toBeUndefined();
  });

  it('FR-818 the public config says signIn: false while off and true while on', async () => {
    const off = await start({ on: false });
    expect(((await request(off.h.port, { path: '/config' })).json() as { signIn: boolean }).signIn).toBe(false);
    const on = await start();
    expect(((await request(on.h.port, { path: '/config' })).json() as { signIn: boolean }).signIn).toBe(true);
  });
});

describe('starting a sign-in (FR-819)', () => {
  it('redirects to Discord with the identify scope, a state and an S256 challenge, and sets the pending cookie', async () => {
    const { h } = await start();
    const started = await begin(h, '/match/x#top');
    const url = new URL(started.reply.headers.location as string);
    expect(`${url.origin}${url.pathname}`).toBe('https://discord.com/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: SIGN_IN.clientId,
      scope: 'identify',
      redirect_uri: SIGN_IN.redirectUri,
      code_challenge_method: 'S256',
    });
    expect(started.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.pending).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const line = setCookieLine(started.reply, PENDING_COOKIE);
    expect(line).toContain('HttpOnly');
    expect(line).toContain('Secure');
    expect(line).toContain('SameSite=Lax');
    expect(line).toContain('Path=/');
    expect(line).toContain('Max-Age=600');
    expect(started.reply.text).toBe('');
  });

  it('two starts draw different values (state, challenge, binding)', async () => {
    const { h } = await start();
    const a = await begin(h);
    const b = await begin(h);
    expect(new Set([a.state, b.state]).size).toBe(2);
    expect(new Set([a.challenge, b.challenge]).size).toBe(2);
    expect(new Set([a.pending, b.pending]).size).toBe(2);
  });

  it('an unknown query parameter is invalid-request naming it', async () => {
    const { h } = await start();
    const reply = await request(h.port, { path: '/auth/start?x=1' });
    expect(reply.status).toBe(400);
    expect(reply.json()).toStrictEqual({ kind: 'invalid-request', items: ['x'] });
  });

  it('FR-820 a return address is a path of the viewer: anything else comes back as /', async () => {
    const { h, discord } = await start();
    for (const [given, expected] of [
      ['/match/abc?x=1#top', '/match/abc?x=1#top'],
      ['//evil.example/x', '/'],
      ['https://evil.example/', '/'],
      ['/\\evil.example', '/'],
      ['/a b', '/'],
      [`/${'a'.repeat(600)}`, '/'],
    ] as const) {
      const done = await signIn(h, discord, ANA_USER, { returnTo: given });
      expect(done.reply.headers.location, given).toBe(`${VIEWER}${expected}`);
    }
  });
});

describe('returning from Discord (FR-820, FR-821, FR-822)', () => {
  it('a valid return creates the account, a session and goes back to the page; the PKCE verifier travels to Discord', async () => {
    const { h, discord } = await start({ adminIds: [ANA] });
    const done = await signIn(h, discord, ANA_USER, { returnTo: '/match/abc' });
    expect(done.reply.status).toBe(302);
    expect(done.reply.headers.location).toBe(`${VIEWER}/match/abc`);
    expect(done.session).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const line = setCookieLine(done.reply, SESSION_COOKIE);
    expect(line).toContain('HttpOnly');
    expect(line).toContain('Secure');
    expect(line).toContain('SameSite=Lax');
    expect(line).toContain(`Max-Age=${30 * DAY_SECONDS}`);
    expect(cookiesOf(done.reply)[PENDING_COOKIE]).toBe('');
    expect(setCookieLine(done.reply, PENDING_COOKIE)).toContain('Max-Age=0');
    const exchange = discord.calls.find((call) => call.kind === 'exchange');
    expect(exchange?.verifier).toBeDefined();
    expect(challengeOf(exchange?.verifier as string)).toBe(done.started.challenge);
    expect(await me(h, done.session)).toStrictEqual({ signedIn: true, discordId: ANA, name: 'Ana', avatar: 'a_ffffffffffffffffffffffffffffffff', admin: true });
    expect(h.base.store.getAccount(ANA)?.name).toBe('Ana');
  });

  it('with no display name the username is the name', async () => {
    const { h, discord } = await start();
    const done = await signIn(h, discord, BEN_USER);
    expect(await me(h, done.session)).toMatchObject({ signedIn: true, discordId: BEN, name: 'ben', admin: false });
  });

  it('a state is single-use: the second return with it is refused and issues no session', async () => {
    const { h, discord } = await start();
    const started = await begin(h);
    discord.give('c1', { user: ANA_USER });
    const first = await callback(h, { code: 'c1', state: started.state }, { [PENDING_COOKIE]: started.pending });
    expect(first.headers.location).toBe(`${VIEWER}/`);
    discord.give('c2', { user: ANA_USER });
    const again = await callback(h, { code: 'c2', state: started.state }, { [PENDING_COOKIE]: started.pending });
    expect(again.status).toBe(302);
    expect(again.headers.location).toBe(`${VIEWER}/?signin=state`);
    expect(cookiesOf(again)[SESSION_COOKIE]).toBeUndefined();
    expect(discord.calls.filter((call) => call.kind === 'exchange')).toHaveLength(1);
  });

  it('an expired state (10 minutes) is refused; one second before it is accepted', async () => {
    const { h, discord } = await start();
    const early = await begin(h);
    h.clock.advance(599_999);
    discord.give('c1', { user: ANA_USER });
    const ok = await callback(h, { code: 'c1', state: early.state }, { [PENDING_COOKIE]: early.pending });
    expect(ok.headers.location).toBe(`${VIEWER}/`);
    const late = await begin(h);
    h.clock.advance(600_000);
    discord.give('c2', { user: ANA_USER });
    const refused = await callback(h, { code: 'c2', state: late.state }, { [PENDING_COOKIE]: late.pending });
    expect(refused.headers.location).toBe(`${VIEWER}/?signin=state`);
    expect(cookiesOf(refused)[SESSION_COOKIE]).toBeUndefined();
  });

  it('a state started in another browser (no binding cookie, or another one) is refused', async () => {
    const { h, discord } = await start();
    const victim = await begin(h);
    const attacker = await begin(h);
    discord.give('c1', { user: BEN_USER });
    const noCookie = await callback(h, { code: 'c1', state: victim.state }, {});
    expect(noCookie.headers.location).toBe(`${VIEWER}/?signin=state`);
    const wrong = await callback(h, { code: 'c1', state: victim.state }, { [PENDING_COOKIE]: attacker.pending });
    expect(wrong.headers.location).toBe(`${VIEWER}/?signin=state`);
    expect(cookiesOf(wrong)[SESSION_COOKIE]).toBeUndefined();
    expect(discord.calls).toHaveLength(0);
    expect(h.base.store.getAccount(BEN)).toBeUndefined();
  });

  it('a missing, unknown or malformed state or code is a closed code and changes nothing', async () => {
    const { h, discord } = await start();
    const started = await begin(h);
    const cookies = { [PENDING_COOKIE]: started.pending };
    for (const query of [{}, { code: 'c' }, { state: 'nope', code: 'c' }, { state: 'A'.repeat(43), code: 'c' }] as Record<string, string>[]) {
      const reply = await callback(h, query, cookies);
      expect(reply.headers.location, JSON.stringify(query)).toBe(`${VIEWER}/?signin=state`);
    }
    const noCode = await callback(h, { state: started.state }, cookies);
    expect(noCode.headers.location).toBe(`${VIEWER}/?signin=state`);
    expect(discord.calls).toHaveLength(0);
  });

  it('a refusal at Discord (access_denied) is `denied` and keeps the page it started from', async () => {
    const { h } = await start();
    const started = await begin(h, '/match/abc');
    const reply = await callback(h, { error: 'access_denied', state: started.state }, { [PENDING_COOKIE]: started.pending });
    expect(reply.headers.location).toBe(`${VIEWER}/match/abc?signin=denied`);
    expect(cookiesOf(reply)[SESSION_COOKIE]).toBeUndefined();
  });

  it('a failed exchange or user read is `discord`, with no session and no account', async () => {
    const { h, discord } = await start();
    for (const outcome of [
      { failure: 'refused' as const },
      { failure: 'timeout' as const },
      { failure: 'unreachable' as const, at: 'user' as const },
      { failure: 'malformed' as const, at: 'user' as const },
    ]) {
      const started = await begin(h);
      discord.give('c', outcome);
      const reply = await callback(h, { code: 'c', state: started.state }, { [PENDING_COOKIE]: started.pending });
      expect(reply.headers.location, JSON.stringify(outcome)).toBe(`${VIEWER}/?signin=discord`);
      expect(cookiesOf(reply)[SESSION_COOKIE]).toBeUndefined();
    }
    expect(h.base.store.getAccount(ANA)).toBeUndefined();
  });

  it('a storage failure while the state is read is `unavailable`, never a 500', async () => {
    const { h, discord, spy } = await start();
    const started = await begin(h);
    spy.failTake = true;
    discord.give('c', { user: ANA_USER });
    const reply = await callback(h, { code: 'c', state: started.state }, { [PENDING_COOKIE]: started.pending });
    expect(reply.status).toBe(302);
    expect(reply.headers.location).toBe(`${VIEWER}/?signin=unavailable`);
    expect(h.logs.filter((event) => event.event === 'request-failed')).toHaveLength(0);
  });

  it('FR-822 a sign-in from a browser that holds a session revokes that session (no fixation)', async () => {
    const { h, discord } = await start();
    const first = await signIn(h, discord, ANA_USER);
    expect(await me(h, first.session)).toMatchObject({ signedIn: true });
    const second = await signIn(h, discord, ANA_USER, { session: first.session });
    expect(second.session).not.toBe(first.session);
    expect(await me(h, first.session)).toStrictEqual({ signedIn: false });
    expect(await me(h, second.session)).toMatchObject({ signedIn: true, discordId: ANA });
  });

  it('a sign-in from another browser leaves the first browser signed in (sessions are per browser)', async () => {
    const { h, discord } = await start();
    const first = await signIn(h, discord, ANA_USER);
    const other = await signIn(h, discord, ANA_USER);
    expect(await me(h, first.session)).toMatchObject({ signedIn: true });
    expect(await me(h, other.session)).toMatchObject({ signedIn: true });
  });

  it('the name is refreshed from Discord at each sign-in', async () => {
    const { h, discord } = await start();
    await signIn(h, discord, ANA_USER);
    const renamed = await signIn(h, discord, { ...ANA_USER, displayName: 'Ana B', avatar: '00000000000000000000000000000000' });
    expect(await me(h, renamed.session)).toMatchObject({ name: 'Ana B', avatar: '00000000000000000000000000000000' });
  });
});

describe('who am I, sign out, delete the account (FR-825, FR-826, FR-827, FR-828)', () => {
  it('FR-825 signed out is {"signedIn":false} with a 200', async () => {
    const { h } = await start();
    const reply = await request(h.port, { path: '/me' });
    expect(reply.status).toBe(200);
    expect(reply.text).toBe('{"signedIn":false}');
    expect(reply.headers['cache-control']).toBe('no-store');
    expect((await request(h.port, { path: '/me?x=1' })).status).toBe(400);
  });

  it('FR-826 sign out revokes this session only and clears the cookie; repeating it is fine', async () => {
    const { h, discord } = await start();
    const a = await signIn(h, discord, ANA_USER);
    const b = await signIn(h, discord, ANA_USER);
    const out = await post(h, '/auth/signout', a.session);
    expect(out.status).toBe(200);
    expect(cookiesOf(out)[SESSION_COOKIE]).toBe('');
    expect(setCookieLine(out, SESSION_COOKIE)).toContain('Max-Age=0');
    expect(await me(h, a.session)).toStrictEqual({ signedIn: false });
    expect(await me(h, b.session)).toMatchObject({ signedIn: true });
    expect((await post(h, '/auth/signout', a.session)).status).toBe(200);
    const nobody = await post(h, '/auth/signout', undefined, undefined, null);
    expect(nobody.status).toBe(200);
    expect(cookiesOf(nobody)[SESSION_COOKIE]).toBe('');
  });

  it('FR-833 a sign out that carries the cookie needs the viewer origin', async () => {
    const { h, discord } = await start();
    const a = await signIn(h, discord, ANA_USER);
    for (const origin of ['https://evil.example', null]) {
      const refused = await post(h, '/auth/signout', a.session, undefined, origin);
      expect(refused.status).toBe(403);
      expect(refused.json()).toStrictEqual({ kind: 'forbidden-origin' });
    }
    expect(await me(h, a.session)).toMatchObject({ signedIn: true });
  });

  it('FR-827 deletion needs {"confirm":true}: anything else is invalid-request and deletes nothing', async () => {
    const { h, discord } = await start();
    const a = await signIn(h, discord, ANA_USER);
    for (const [body, items] of [
      [{}, ['confirm']],
      [{ confirm: false }, ['confirm']],
      [{ confirm: 'true' }, ['confirm']],
      [{ confirm: true, x: 1 }, ['x']],
    ] as const) {
      const reply = await post(h, '/account/delete', a.session, body);
      expect(reply.status, JSON.stringify(body)).toBe(400);
      expect(reply.json()).toStrictEqual({ kind: 'invalid-request', items });
    }
    expect(h.base.store.getAccount(ANA)).toBeDefined();
  });

  it('FR-827 a signed-out deletion is forbidden', async () => {
    const { h } = await start();
    const reply = await post(h, '/account/delete', undefined, { confirm: true }, null);
    expect(reply.status).toBe(403);
    expect(reply.json()).toStrictEqual({ kind: 'forbidden' });
  });

  it('FR-827 deletion removes the account and every session of it in one transaction, and touches nothing else', async () => {
    const { h, discord, spy } = await start();
    const a = await signIn(h, discord, ANA_USER);
    const b = await signIn(h, discord, ANA_USER);
    const ben = await signIn(h, discord, BEN_USER);
    spy.calls.length = 0;
    const deleted = await post(h, '/account/delete', a.session, { confirm: true });
    expect(deleted.status).toBe(200);
    expect(deleted.json()).toStrictEqual({ deleted: true });
    expect(cookiesOf(deleted)[SESSION_COOKIE]).toBe('');
    expect(h.base.store.getAccount(ANA)).toBeUndefined();
    expect(await me(h, a.session)).toStrictEqual({ signedIn: false });
    expect(await me(h, b.session)).toStrictEqual({ signedIn: false });
    expect(await me(h, ben.session)).toMatchObject({ signedIn: true, discordId: BEN });
    const writes = spy.calls.filter((call) => !['sessionByDigest', 'transaction', 'getAccount', 'authOldestExpiryMs'].includes(call));
    expect(writes).toStrictEqual(['deleteAccount']);
  });

  it('FR-828 the same Discord user signing in after deletion gets a new account', async () => {
    const { h, discord } = await start();
    const a = await signIn(h, discord, ANA_USER);
    const created = h.base.store.getAccount(ANA)?.createdMs as number;
    await post(h, '/account/delete', a.session, { confirm: true });
    h.clock.advance(5_000);
    const again = await signIn(h, discord, { ...ANA_USER, displayName: 'Ana Nueva' });
    expect(await me(h, again.session)).toMatchObject({ signedIn: true, name: 'Ana Nueva' });
    expect(h.base.store.getAccount(ANA)?.createdMs).toBe(created + 5_000);
  });

  it('a session ends at its expiry (30 days) and is not extended by use', async () => {
    const { h, discord } = await start();
    const a = await signIn(h, discord, ANA_USER);
    h.clock.advance(30 * DAY_SECONDS * 1000 - 1);
    expect(await me(h, a.session)).toMatchObject({ signedIn: true });
    h.clock.advance(1);
    expect(await me(h, a.session)).toStrictEqual({ signedIn: false });
  });

  it('a storage failure on the session read makes /me unavailable (503)', async () => {
    const { h, discord, spy } = await start();
    const a = await signIn(h, discord, ANA_USER);
    const original = h.base.store.sessionByDigest.bind(h.base.store);
    (h.base.store as { sessionByDigest: Store['sessionByDigest'] }).sessionByDigest = () => {
      throw new StoreError('store-failure', 'planted');
    };
    const reply = await request(h.port, { path: '/me', headers: { cookie: jar({ [SESSION_COOKIE]: a.session }) } });
    (h.base.store as { sessionByDigest: Store['sessionByDigest'] }).sessionByDigest = original;
    expect(spy.calls).toContain('sessionByDigest');
    expect(reply.status).toBe(503);
    expect(reply.json()).toStrictEqual({ kind: 'unavailable' });
  });
});

describe('rate limits of the account routes (FR-834)', () => {
  it('sign-in starts and returns count apart, per source; the over-limit one is rate-limited', async () => {
    const { h, discord } = await start({ limits: { signIn: 2 } });
    const a = await begin(h);
    await begin(h);
    const limited = await request(h.port, { path: '/auth/start' });
    expect(limited.status).toBe(429);
    expect(limited.json()).toMatchObject({ kind: 'rate-limited' });
    discord.give('c', { user: ANA_USER });
    const returned = await callback(h, { code: 'c', state: a.state }, { [PENDING_COOKIE]: a.pending });
    expect(returned.status).toBe(302);
    await callback(h, { code: 'x', state: 'y' }, {});
    const returnLimited = await callback(h, { code: 'x', state: 'y' }, {});
    expect(returnLimited.status).toBe(429);
  });

  it('deletions are limited apart from sign-ins', async () => {
    const { h, discord } = await start({ limits: { account: 1 } });
    const a = await signIn(h, discord, ANA_USER);
    const bad = await post(h, '/account/delete', a.session, { confirm: true });
    expect(bad.status).toBe(200);
    const b = await signIn(h, discord, ANA_USER);
    const limited = await post(h, '/account/delete', b.session, { confirm: true });
    expect(limited.status).toBe(429);
    expect(await me(h, b.session)).toMatchObject({ signedIn: true });
  });
});

describe('the purge of expired rows (NFR-233)', () => {
  it('removes expired sessions and pending sign-ins, and keeps the live ones', async () => {
    const { h, discord } = await start();
    const old = await signIn(h, discord, ANA_USER);
    await begin(h);
    h.clock.advance(31 * DAY_SECONDS * 1000);
    const fresh = await signIn(h, discord, BEN_USER);
    const gone = h.accounts.purge();
    expect(gone.sessions).toBe(1);
    expect(gone.pendings).toBeGreaterThanOrEqual(1);
    expect(await me(h, old.session)).toStrictEqual({ signedIn: false });
    expect(await me(h, fresh.session)).toMatchObject({ signedIn: true });
  });
});
