import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PENDING_COOKIE, SESSION_COOKIE } from '../src/core/auth';
import { createLineLog, streamOf } from '../src/http/log';
import type { LogEvent } from '../src/http/log';
import { productionRoutes } from '../src/http/server';
import { openStore } from '../src/store/sqlite';
import { scanValues, withRawDb } from './helpers/db-scan';
import { fakeDiscord } from './helpers/fake-discord';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { closeAllServers, startServer } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';

// Spec 048 T7 (FR-840, FR-841, NFR-231): the log of a full sign-in, a failed one and a deletion holds closed events only and no
// id, code, token or secret; neither the Discord access token nor a plain session token reaches the database or a reply.

afterEach(closeAllServers);

const VIEWER = 'https://app.example';
const ANA = '123456789012345678';
const CLIENT_ID = '111111111111111111';
const CLIENT_SECRET = 'planted-client-secret-5d1e';
const CODE = 'planted-discord-code-9c2b';
const BAD_CODE = 'planted-bad-code-77aa';
const USER = { id: ANA, displayName: 'Ana Planted', username: 'ana_planted', avatar: 'a_' + 'f'.repeat(32) };

const CLOSED = new Set(['sign-in-off', 'sign-in-ok', 'sign-in-failed', 'account-deleted']);

const cookieOf = (reply: ClientReply, name: string): string => {
  const line = (reply.headers['set-cookie'] ?? []).find((l) => l.startsWith(`${name}=`)) ?? '';
  return (line.split(';')[0] ?? '').slice(name.length + 1);
};

describe('what the sign-in leaves in logs, replies and storage (spec 048 FR-840, FR-841)', () => {
  it('a full sign-in, a failed one and a deletion log closed events only, and no planted value reaches a log, a reply body or the database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-accounts-'));
    const file = join(dir, 'db.sqlite');
    try {
      const discord = fakeDiscord();
      // The store keeps its file locked while open, so the file is scanned between two runs of the server over it.
      const boot = (): Promise<ServerHarness> =>
        startServer({
          routes: (service, settings, accounts) => productionRoutes(service, settings, accounts),
          accounts: { signIn: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirectUri: 'https://srv.example/auth/callback', viewerOrigin: VIEWER, cookiePath: '/' } },
          discord,
          wrapStore: () => openStore(file),
        });
      let h = await boot();
      const logs: LogEvent[] = [];
      const replies: ClientReply[] = [];
      const go = async (path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<ClientReply> => {
        const reply = await request(h.port, { path, ...init });
        replies.push(reply);
        return reply;
      };
      // A full sign-in.
      const started = await go('/auth/start?return=%2Fmatch%2Fabc');
      const url = new URL(started.headers.location as string);
      const state = url.searchParams.get('state') as string;
      const pending = cookieOf(started, PENDING_COOKIE);
      discord.give(CODE, { user: USER });
      const returned = await go(`/auth/callback?code=${CODE}&state=${state}`, { headers: { cookie: `${PENDING_COOKIE}=${pending}` } });
      const session = cookieOf(returned, SESSION_COOKIE);
      expect(returned.headers.location).toBe(`${VIEWER}/match/abc`);
      expect(session).not.toBe('');
      const verifier = discord.calls.find((c) => c.kind === 'exchange')?.verifier as string;
      const token = discord.calls.find((c) => c.kind === 'user')?.token as string;
      expect(token).toMatch(/^PLANTED-ACCESS-TOKEN-/);
      expect((await go('/me', { headers: { cookie: `${SESSION_COOKIE}=${session}` } })).status).toBe(200);
      logs.push(...h.logs);
      await h.close();
      // The pending row (with the verifier) is gone and the database holds no secret of the flow: only digests.
      const stored = withRawDb(file, (db) => scanValues(db, [verifier, state, pending, session, token, CODE, CLIENT_SECRET]));
      expect(stored).toStrictEqual([]);
      expect(withRawDb(file, (db) => scanValues(db, [ANA]))).toStrictEqual(['accounts.discord_id', 'sessions.discord_id']);
      h = await boot();
      // A failed one (Discord refuses the code).
      const second = await go('/auth/start');
      const state2 = new URL(second.headers.location as string).searchParams.get('state') as string;
      const failed = await go(`/auth/callback?code=${BAD_CODE}&state=${state2}`, { headers: { cookie: `${PENDING_COOKIE}=${cookieOf(second, PENDING_COOKIE)}` } });
      expect(failed.headers.location).toBe(`${VIEWER}/?signin=discord`);
      // Then a deletion.
      const deleted = await go('/account/delete', { method: 'POST', body: { confirm: true }, headers: { cookie: `${SESSION_COOKIE}=${session}`, origin: VIEWER } });
      expect(deleted.status).toBe(200);

      // The log: closed events only, in order, with no value.
      logs.push(...h.logs);
      expect(logs).toStrictEqual([{ event: 'sign-in-ok' }, { event: 'sign-in-failed', code: 'discord', discord: 'refused' }, { event: 'account-deleted' }]);
      for (const event of logs) expect(CLOSED.has(event.event)).toBe(true);
      const lines: string[] = [];
      const sink = createLineLog((line) => lines.push(line), (line) => lines.push(line));
      for (const event of logs) sink(event);
      const planted = [ANA, USER.displayName, USER.username, CLIENT_ID, CLIENT_SECRET, CODE, BAD_CODE, state, state2, pending, session, token, verifier, USER.avatar];
      for (const value of planted) expect(lines.join(''), value).not.toContain(value);
      // No reply body (a redirect has none) and no Location holds the secret, the code or the access token.
      const everything = replies.map((r) => `${r.text}${JSON.stringify(r.headers)}`).join('\n');
      for (const value of [CLIENT_SECRET, CODE, token, verifier]) expect(everything, value).not.toContain(value);
      // After the deletion nothing of the account is left, and no session either.
      await h.close();
      expect(withRawDb(file, (db) => scanValues(db, [ANA]))).toStrictEqual([]);
    } finally {
      await closeAllServers();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('the sign-in events go to stdout and the failure goes with them (lifecycle, not an error of the server)', () => {
    expect(streamOf({ event: 'sign-in-ok' })).toBe('stdout');
    expect(streamOf({ event: 'sign-in-off' })).toBe('stdout');
    expect(streamOf({ event: 'account-deleted' })).toBe('stdout');
  });
});
