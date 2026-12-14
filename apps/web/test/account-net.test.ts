// Spec 048 FR-825..FR-827, FR-837, FR-839 (web side): the account calls of the player interface. Only these calls and the signed-in
// join send credentials (`credentials: 'include'`); every other call of the interface stays credential-free.
import { describe, expect, it } from 'vitest';
import { encodeError, encodeJoinReply, encodeMe, errorReply } from '@mbrg/protocol';
import type { Me } from '@mbrg/protocol';
import { createPlayNet } from '../src/ui/live-net';
import type { FetchLike } from '../src/ui/live-net';
import { MATCH_ID, publicAt, scripted } from './helpers/scripted-match';

const BASE = 'https://mbrg.test/api';
const REQUEST = '0123456789abcdef0123456789abcdef';
const ACCOUNT: Me = { signedIn: true, discordId: '123456789012345678', name: 'Ana', avatar: 'a'.repeat(32), admin: false };

interface Seen {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials | undefined;
  readonly body: string | undefined;
}
type Answer = Response | 'network';

function fake(answers: Answer[]): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: FetchLike = async (url, init) => {
    seen.push({ url, method: init?.method ?? 'GET', headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) }, credentials: init?.credentials, body: typeof init?.body === 'string' ? init.body : undefined });
    const next = answers.shift();
    if (next === undefined || next === 'network') throw new TypeError('network');
    return next;
  };
  return { fetch, seen };
}
const ok = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'application/json' } });
const refused = (kind: Parameters<typeof errorReply>[0], status: number): Response => new Response(encodeError(errorReply(kind)), { status, headers: { 'content-type': 'application/json' } });

describe('FR-825 who am I', () => {
  it('FR-825 a signed-out visitor is an answer: GET /me with credentials', async () => {
    const { fetch, seen } = fake([ok(encodeMe({ signedIn: false }))]);
    expect(await createPlayNet({ base: BASE, fetch }).me()).toStrictEqual({ ok: true, value: { signedIn: false } });
    expect(seen).toStrictEqual([{ url: `${BASE}/me`, method: 'GET', headers: {}, credentials: 'include', body: undefined }]);
  });

  it('FR-825 a signed-in visitor is the account the server answered', async () => {
    const { fetch } = fake([ok(encodeMe(ACCOUNT))]);
    expect(await createPlayNet({ base: BASE, fetch }).me()).toStrictEqual({ ok: true, value: ACCOUNT });
  });

  it('FR-818 sign-in off is the outcome sign-in-disabled, a failing store is unavailable, and nothing else leaks', async () => {
    const { fetch } = fake([refused('sign-in-disabled', 404), refused('unavailable', 503), ok('{"signedIn":"yes"}'), 'network']);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'sign-in-disabled', status: 404 });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'unavailable', status: 503 });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'unreadable' });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'network' });
  });
});

describe('FR-826 sign out and FR-827 delete', () => {
  it('FR-826 POST /auth/signout carries the credentials and has no Authorization header', async () => {
    const { fetch, seen } = fake([ok('{"signedIn":false}')]);
    expect(await createPlayNet({ base: BASE, fetch }).signOut()).toStrictEqual({ ok: true, value: undefined });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BASE}/auth/signout`, method: 'POST', credentials: 'include' });
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('authorization');
  });

  it('FR-826 a refused or failed sign-out is a failure with its outcome', async () => {
    const { fetch } = fake([refused('forbidden-origin', 403), 'network']);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.signOut()).toMatchObject({ ok: false, outcome: 'forbidden-origin', status: 403 });
    expect(await net.signOut()).toMatchObject({ ok: false, outcome: 'network' });
  });

  it('FR-827 POST /account/delete sends the confirmation and the credentials', async () => {
    const { fetch, seen } = fake([ok('{"deleted":true}')]);
    expect(await createPlayNet({ base: BASE, fetch }).deleteAccount()).toStrictEqual({ ok: true, value: undefined });
    expect(seen[0]).toMatchObject({ url: `${BASE}/account/delete`, method: 'POST', credentials: 'include', body: '{"confirm":true}' });
    expect(seen[0]!.headers['Content-Type']).toBe('application/json');
  });

  it('FR-827 a visitor who is no longer signed in, a limited source and an unreadable answer are failures', async () => {
    const { fetch } = fake([refused('forbidden', 403), refused('sign-in-disabled', 404), ok('{"deleted":false}')]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.deleteAccount()).toMatchObject({ ok: false, outcome: 'forbidden', status: 403 });
    expect(await net.deleteAccount()).toMatchObject({ ok: false, outcome: 'sign-in-disabled' });
    expect(await net.deleteAccount()).toMatchObject({ ok: false, outcome: 'unreadable' });
  });
});

describe('FR-837 the signed-in join', () => {
  const joined = async (): Promise<string> =>
    encodeJoinReply({ playerId: 'discord:123456789012345678', name: 'Ana', playerToken: 'T0kenT0kenT0kenT0kenT0kenT0ken_-', match: publicAt(await scripted(), 0, { stage: 'lobby', playerCount: 1 }) });

  it('FR-837 joins with the credentials, no name and no Authorization header', async () => {
    const { fetch, seen } = fake([ok(await joined(), 201)]);
    const read = await createPlayNet({ base: BASE, fetch }).joinAsAccount(MATCH_ID, REQUEST);
    expect(read.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BASE}/matches/${MATCH_ID}/players`, method: 'POST', credentials: 'include', body: JSON.stringify({ requestId: REQUEST }) });
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('authorization');
  });

  it('FR-837 a malformed match id is refused before any request, and the refusals keep their outcome', async () => {
    const { fetch, seen } = fake([refused('joins-closed', 403), refused('unavailable', 503)]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.joinAsAccount('nope', REQUEST)).toMatchObject({ ok: false, outcome: 'invalid-match' });
    expect(seen).toHaveLength(0);
    expect(await net.joinAsAccount(MATCH_ID, REQUEST)).toMatchObject({ ok: false, outcome: 'joins-closed', status: 403 });
    expect(await net.joinAsAccount(MATCH_ID, REQUEST)).toMatchObject({ ok: false, outcome: 'unavailable', status: 503 });
  });

  it('FR-831 the anonymous join stays credential-free', async () => {
    const { fetch, seen } = fake([ok(await joined(), 201)]);
    await createPlayNet({ base: BASE, fetch }).join(MATCH_ID, { name: 'Ana', requestId: REQUEST });
    expect(seen[0]!.credentials).toBe('omit');
  });
});
