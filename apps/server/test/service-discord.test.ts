import { describe, expect, it } from 'vitest';
import { DISCORD_TIMEOUT_MS, DISCORD_FAILURES, createDiscordOAuth } from '../src/service/discord';
import { fakeDiscord, fakeFetch, json } from './helpers/fake-discord';

// Spec 048 M1 T4: the Discord port. FR-820 (code exchange, who the user is), FR-841 (no token kept), NFR-234 (the platform's
// HTTP client, no dependency), NFR-236 (an in-process fake, no network). Every failure is one closed kind: nothing Discord sent
// (a body, a message, a token) travels in it.

const CLIENT = '123456789012345678';
const SECRET = 'PLANTED-client-secret-0123456789abcdef';
const REDIRECT = 'https://factionfall.example.test/api/auth/callback';
const VERIFIER = 'v'.repeat(43);
const TOKEN = 'PLANTED-ACCESS-TOKEN-xyz';
const UID = '987654321098765432';
const AVATAR = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

const portOver = (reply: Parameters<typeof fakeFetch>[0], timeoutMs?: number) => {
  const f = fakeFetch(reply);
  return { port: createDiscordOAuth({ clientId: CLIENT, clientSecret: SECRET, redirectUri: REDIRECT, fetch: f.fetch, ...(timeoutMs === undefined ? {} : { timeoutMs }) }), calls: f.calls };
};

describe('the real port: the code exchange', () => {
  it('FR-820 posts the code, the verifier and the application to the token endpoint and returns the access token', async () => {
    const { port, calls } = portOver(() => json({ access_token: TOKEN, token_type: 'Bearer', expires_in: 604800, refresh_token: 'PLANTED-REFRESH', scope: 'identify' }));
    expect(await port.exchange('CODE123', VERIFIER)).toStrictEqual({ ok: true, value: TOKEN });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe('https://discord.com/api/v10/oauth2/token');
    expect(call.method).toBe('POST');
    expect(call.headers['content-type']).toBe('application/x-www-form-urlencoded');
    const form = new URLSearchParams(call.body);
    expect(Object.fromEntries(form)).toStrictEqual({
      client_id: CLIENT,
      client_secret: SECRET,
      grant_type: 'authorization_code',
      code: 'CODE123',
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
    });
    expect(call.redirect).toBe('error');
    expect(call.hasSignal).toBe(true);
  });

  it('every value of the form is encoded: a code with separators cannot add a field', async () => {
    const { port, calls } = portOver(() => json({ access_token: TOKEN, token_type: 'Bearer' }));
    await port.exchange('a&grant_type=client_credentials', VERIFIER);
    const form = new URLSearchParams(calls[0]!.body);
    expect(form.getAll('grant_type')).toStrictEqual(['authorization_code']);
    expect(form.get('code')).toBe('a&grant_type=client_credentials');
  });

  it('FR-841 the refresh token and every other member of the reply are dropped: only the access token comes out', async () => {
    const { port } = portOver(() => json({ access_token: TOKEN, token_type: 'Bearer', refresh_token: 'PLANTED-REFRESH', scope: 'identify' }));
    const result = await port.exchange('c', VERIFIER);
    expect(JSON.stringify(result)).not.toContain('PLANTED-REFRESH');
    expect(Object.keys(result).sort()).toStrictEqual(['ok', 'value']);
  });

  it('a status of 400 to 499 is `refused`, with nothing of the reply in the result', async () => {
    for (const status of [400, 401, 403, 429]) {
      const { port } = portOver(() => json({ error: 'invalid_grant', error_description: `PLANTED-${status}` }, status));
      const result = await port.exchange('c', VERIFIER);
      expect(result, String(status)).toStrictEqual({ ok: false, kind: 'refused' });
    }
  });

  it('a status of 500 or more, and a network error, are `unreachable`', async () => {
    for (const status of [500, 502, 503]) {
      const { port } = portOver(() => new Response('PLANTED-body', { status }));
      expect(await port.exchange('c', VERIFIER), String(status)).toStrictEqual({ ok: false, kind: 'unreachable' });
    }
    const f = fakeFetch(() => {
      throw new TypeError('fetch failed PLANTED-detail');
    });
    const port = createDiscordOAuth({ clientId: CLIENT, clientSecret: SECRET, redirectUri: REDIRECT, fetch: f.fetch });
    expect(await port.exchange('c', VERIFIER)).toStrictEqual({ ok: false, kind: 'unreachable' });
  });

  it('a rejected fetch that is a timeout or an abort is `timeout`', async () => {
    for (const name of ['TimeoutError', 'AbortError']) {
      const f = fakeFetch(() => Promise.reject(new DOMException('PLANTED', name)));
      const port = createDiscordOAuth({ clientId: CLIENT, clientSecret: SECRET, redirectUri: REDIRECT, fetch: f.fetch });
      expect(await port.exchange('c', VERIFIER), name).toStrictEqual({ ok: false, kind: 'timeout' });
    }
  });

  it('NFR-234 a reply that never comes is cut by the 5 s limit (here 30 ms): `timeout`', async () => {
    expect(DISCORD_TIMEOUT_MS).toBe(5_000);
    const f = fakeFetch(() => new Promise<Response>(() => undefined));
    // The injected fetch honours the signal the port passes, as the platform's does.
    const slow: typeof fetch = (input, init) =>
      new Promise((_resolve, reject) => {
        (init?.signal as AbortSignal).addEventListener('abort', () => reject((init?.signal as AbortSignal).reason));
        void f.fetch(input, init);
      });
    const port = createDiscordOAuth({ clientId: CLIENT, clientSecret: SECRET, redirectUri: REDIRECT, fetch: slow, timeoutMs: 30 });
    expect(await port.exchange('c', VERIFIER)).toStrictEqual({ ok: false, kind: 'timeout' });
  });

  it('a reply that is not the expected JSON is `malformed`', async () => {
    const bad: (() => Response)[] = [
      () => new Response('not json', { status: 200 }),
      () => json([]),
      () => json({}),
      () => json({ access_token: 5, token_type: 'Bearer' }),
      () => json({ access_token: '', token_type: 'Bearer' }),
      () => json({ access_token: 'x'.repeat(2049), token_type: 'Bearer' }),
      () => json({ access_token: TOKEN, token_type: 'Basic' }),
      () => json({ access_token: TOKEN }),
      () => new Response('x'.repeat(70_000), { status: 200 }),
    ];
    for (const make of bad) {
      const { port } = portOver(() => make());
      expect(await port.exchange('c', VERIFIER)).toStrictEqual({ ok: false, kind: 'malformed' });
    }
  });
});

describe('the real port: who the user is', () => {
  it('FR-820 reads the user with the access token and returns the id, display name, username and avatar', async () => {
    const { port, calls } = portOver(() => json({ id: UID, username: 'ana', global_name: 'Ana G', avatar: AVATAR, discriminator: '0', email: 'PLANTED@example.test' }));
    expect(await port.user(TOKEN)).toStrictEqual({ ok: true, value: { id: UID, displayName: 'Ana G', username: 'ana', avatar: AVATAR } });
    const call = calls[0]!;
    expect(call.url).toBe('https://discord.com/api/v10/users/@me');
    expect(call.method).toBe('GET');
    expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.redirect).toBe('error');
    expect(call.hasSignal).toBe(true);
    expect(call.body).toBeUndefined();
  });

  it('a missing display name or avatar is null; an unusable avatar is null', async () => {
    const a = portOver(() => json({ id: UID, username: 'ana', global_name: null, avatar: null }));
    expect(await a.port.user(TOKEN)).toStrictEqual({ ok: true, value: { id: UID, displayName: null, username: 'ana', avatar: null } });
    const b = portOver(() => json({ id: UID, username: 'ana', avatar: '../x' }));
    expect(await b.port.user(TOKEN)).toStrictEqual({ ok: true, value: { id: UID, displayName: null, username: 'ana', avatar: null } });
  });

  it('only the four fields come out: nothing else of the reply (an e-mail, a locale) is read', async () => {
    const { port } = portOver(() => json({ id: UID, username: 'ana', global_name: 'Ana', avatar: null, email: 'PLANTED@example.test', locale: 'es-ES', mfa_enabled: true }));
    const result = await port.user(TOKEN);
    expect(JSON.stringify(result)).not.toMatch(/PLANTED|locale|mfa/);
  });

  it('refused, unreachable, timeout and malformed are told apart as for the exchange', async () => {
    expect(await portOver(() => json({ message: 'PLANTED' }, 401)).port.user(TOKEN)).toStrictEqual({ ok: false, kind: 'refused' });
    expect(await portOver(() => new Response('', { status: 503 })).port.user(TOKEN)).toStrictEqual({ ok: false, kind: 'unreachable' });
    expect(await portOver(() => Promise.reject(new DOMException('x', 'TimeoutError'))).port.user(TOKEN)).toStrictEqual({ ok: false, kind: 'timeout' });
    for (const body of [{}, { id: 5, username: 'a' }, { id: '12', username: 'a' }, { id: UID }, { id: UID, username: 5 }, { id: UID, username: 'a', global_name: 5 }]) {
      expect(await portOver(() => json(body)).port.user(TOKEN), JSON.stringify(body)).toStrictEqual({ ok: false, kind: 'malformed' });
    }
  });

  it('FR-841 the port keeps no token: it exposes only exchange and user, and a second call with another token carries only that token', async () => {
    const { port, calls } = portOver(() => json({ id: UID, username: 'ana' }));
    expect(Object.keys(port).sort()).toStrictEqual(['exchange', 'user']);
    await port.user('TOKEN-ONE');
    await port.user('TOKEN-TWO');
    expect(calls.map((c) => c.headers.authorization)).toStrictEqual(['Bearer TOKEN-ONE', 'Bearer TOKEN-TWO']);
  });

  it('the failure kinds are closed', () => {
    expect([...DISCORD_FAILURES]).toStrictEqual(['refused', 'timeout', 'unreachable', 'malformed']);
  });
});

describe('the fake', () => {
  it('NFR-236 gives a user for a code once, refuses an unknown or used code, and can time out at the exchange or at the user read', async () => {
    const fake = fakeDiscord();
    const user = { id: UID, displayName: 'Ana', username: 'ana', avatar: null };
    fake.give('good', { user });
    const token = await fake.exchange('good', VERIFIER);
    expect(token.ok).toBe(true);
    if (!token.ok) return;
    expect(await fake.user(token.value)).toStrictEqual({ ok: true, value: user });
    expect(await fake.exchange('good', VERIFIER)).toStrictEqual({ ok: false, kind: 'refused' });
    expect(await fake.exchange('never-given', VERIFIER)).toStrictEqual({ ok: false, kind: 'refused' });
    fake.give('slow', { failure: 'timeout' });
    expect(await fake.exchange('slow', VERIFIER)).toStrictEqual({ ok: false, kind: 'timeout' });
    fake.give('slow-user', { failure: 'timeout', at: 'user' });
    const second = await fake.exchange('slow-user', VERIFIER);
    expect(second.ok).toBe(true);
    if (second.ok) expect(await fake.user(second.value)).toStrictEqual({ ok: false, kind: 'timeout' });
    expect(fake.calls.map((c) => c.kind)).toStrictEqual(['exchange', 'user', 'exchange', 'exchange', 'exchange', 'exchange', 'user']);
  });
});
