// A signed-in browser for the HTTP tests of spec 048 (M2): a server with sign-in on, a scripted Discord, and the whole
// sign-in flow run through the real routes, so the session cookie is the one the server issued. Tests only.
import { PENDING_COOKIE, SESSION_COOKIE } from '../../src/core/auth';
import { productionRoutes } from '../../src/http/server';
import { fakeDiscord } from './fake-discord';
import type { FakeDiscord } from './fake-discord';
import { request } from './http-client';
import type { ClientReply } from './http-client';
import { startServer } from './server-harness';
import type { ServerHarness, ServerHarnessOptions } from './server-harness';

export const VIEWER = 'https://app.example';
export const SIGN_IN = { clientId: '111111111111111111', clientSecret: 'shh-secret', redirectUri: 'https://srv.example/auth/callback', viewerOrigin: VIEWER, cookiePath: '/' };
export const ANA = { id: '123456789012345678', displayName: 'Ana', username: 'ana', avatar: null };
export const BEN = { id: '223456789012345678', displayName: 'Ben', username: 'ben', avatar: null };
export type DiscordPerson = { id: string; displayName: string; username: string; avatar: string | null };

export interface Accounts {
  readonly h: ServerHarness;
  readonly discord: FakeDiscord;
}

/** A production-route server with sign-in on; `options` are the usual harness options. */
export async function startWithAccounts(options: ServerHarnessOptions = {}): Promise<Accounts> {
  const discord = fakeDiscord();
  const h = await startServer({ routes: productionRoutes, ...options, accounts: { signIn: SIGN_IN, ...(options.accounts ?? {}) }, discord });
  return { h, discord };
}

const cookieValue = (reply: ClientReply, name: string): string => {
  const line = (reply.headers['set-cookie'] ?? []).find((l) => l.startsWith(`${name}=`)) ?? '';
  return (line.split(';')[0] ?? '').slice(name.length + 1);
};

/** Signs `person` in from a fresh browser and returns the session cookie value. */
export async function signInAs(h: ServerHarness, discord: FakeDiscord, person: DiscordPerson): Promise<string> {
  const started = await request(h.port, { path: '/auth/start' });
  const state = new URL(started.headers.location as string).searchParams.get('state') as string;
  const code = `code-${discord.calls.length}-${person.id}`;
  discord.give(code, { user: person });
  const reply = await request(h.port, {
    path: `/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: `${PENDING_COOKIE}=${cookieValue(started, PENDING_COOKIE)}` },
  });
  const session = cookieValue(reply, SESSION_COOKIE);
  if (session === '') throw new Error(`sign-in failed: ${String(reply.headers.location)}`);
  return session;
}

/** The headers of a browser request of the viewer with this session. */
export const browser = (session: string | undefined, origin: string | null = VIEWER): Record<string, string> => ({
  ...(session === undefined ? {} : { cookie: `${SESSION_COOKIE}=${session}` }),
  ...(origin === null ? {} : { origin }),
});
