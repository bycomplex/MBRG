import { connect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { errorReply } from '@mbrg/protocol';
import type { ErrorReply } from '@mbrg/protocol';
import type { UploadSink } from '../src/http/body';
import { createRouter } from '../src/http/router';
import type { Route } from '../src/http/router';
import { playerKey } from '../src/http/limits';
import { raw, head } from './helpers/http-client';
import { CLIENT_CREDENTIAL, closeAllServers, errorBody, startServer, testRoutes } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';

// Spec 052 T1.6 (FR-955, FR-963, FR-967, NFR-280): the `upload` body kind of the pipeline. Every refusal that needs no body byte
// comes BEFORE the first body byte is read and closes the connection; the body is streamed to the sink the route opened,
// at most 60 s in total; whatever happens, the sink is told the request is over. The routes here are test routes: the
// production route arrives in T1.7.

afterEach(closeAllServers);

const CAP = 100_000;
const VIEWER = 'https://viewer.example';
const SIGN_IN = { clientId: '111111111111111111', clientSecret: 'shh-secret', redirectUri: 'https://srv.example/auth/callback', viewerOrigin: VIEWER, cookiePath: '/' };
const bearer = { authorization: `Bearer ${CLIENT_CREDENTIAL}` };

interface Recorder {
  opened: number;
  aborted: number;
  ended: number;
  bytes: number;
  /** What the next opening answers instead of a sink. */
  openRefusal?: ErrorReply;
  /** The write that answers a refusal, counted from 1. */
  refuseWriteAt?: { readonly n: number; readonly error: ErrorReply };
  throwOnWrite?: boolean;
  refuseEnd?: ErrorReply;
  /** What `decide` answers once the body is complete. */
  decideError?: ErrorReply;
  writes: number;
}
const fresh = (): Recorder => ({ opened: 0, aborted: 0, ended: 0, bytes: 0, writes: 0 });

function sinkOf(rec: Recorder): UploadSink {
  return {
    async write(chunk) {
      rec.writes += 1;
      if (rec.throwOnWrite === true) throw new Error('disk exploded');
      rec.bytes += chunk.length;
      if (rec.refuseWriteAt !== undefined && rec.writes >= rec.refuseWriteAt.n) return rec.refuseWriteAt.error;
      return undefined;
    },
    async end() {
      rec.ended += 1;
      return rec.refuseEnd;
    },
    abort() {
      rec.aborted += 1;
    },
  };
}

const uploadRoutes = (rec: Recorder) => (service: Parameters<typeof testRoutes>[0], settings: Parameters<typeof testRoutes>[1]): readonly Route[] => [
  ...testRoutes(service, settings),
  {
    method: 'POST',
    path: '/upload',
    body: 'upload',
    maxUploadBytes: CAP,
    session: true,
    // "Signed in" stands for a client credential here; the real route asks for the account session (T1.7).
    authorize: (ctx) => (ctx.identity.role === 'client' ? undefined : errorReply('forbidden')),
    playerLimit: () => [{ key: playerKey('upload', 'a'), limit: 3 }],
    openUpload: () => {
      if (rec.openRefusal !== undefined) return { kind: 'error', error: rec.openRefusal };
      rec.opened += 1;
      return { kind: 'sink', sink: sinkOf(rec) };
    },
    decide: (ctx) => {
      expect(ctx.upload).toBeDefined();
      return rec.decideError === undefined ? { kind: 'success', status: 201, body: `{"bytes":${rec.bytes}}` } : { kind: 'error', error: rec.decideError };
    },
  },
];

async function start(rec: Recorder, options: { timeouts?: { body?: number; upload?: number }; signIn?: boolean } = {}): Promise<ServerHarness> {
  return startServer({
    routes: uploadRoutes(rec),
    ...(options.signIn === true ? { accounts: { signIn: SIGN_IN } } : {}),
    ...(options.timeouts === undefined ? {} : { timeouts: options.timeouts }),
  });
}

const post = (length: string | undefined, extra: Record<string, string> = {}): string =>
  head('POST', '/upload', { ...(length === undefined ? {} : { 'content-length': length }), connection: 'keep-alive', ...extra });
const body = (n: number): Buffer => Buffer.alloc(n, 0x61);
const until = async (check: () => boolean, ms = 3000): Promise<void> => {
  const stop = Date.now() + ms;
  while (!check() && Date.now() < stop) await new Promise((r) => setTimeout(r, 10));
};

describe('spec 052 T1.6 a good upload', () => {
  it('FR-963 the whole body reaches the sink in order, the route decides, the sink is told the request is over once', async () => {
    const rec = fresh();
    const h = await start(rec);
    const reply = await raw(h.port, [post('5000', bearer), body(5000)], 600);
    expect(reply.status).toBe(201);
    expect(JSON.parse(reply.body)).toStrictEqual({ bytes: 5000 });
    expect(rec).toMatchObject({ opened: 1, ended: 1, aborted: 1, bytes: 5000 });
  });

  it('FR-963 the cap itself is accepted, one byte more is too-large, both from the declared length alone', async () => {
    const rec = fresh();
    const h = await start(rec);
    expect((await raw(h.port, [post(String(CAP), bearer), body(CAP)], 600)).status).toBe(201);
    const over = await raw(h.port, [post(String(CAP + 1), bearer)]);
    expect(over.status).toBe(413);
    expect(over.body).toBe(errorBody('too-large'));
    expect(over.closed).toBe(true);
    expect(rec.opened).toBe(1);
  });

  it('FR-963 an upload is not limited to 4,096 bytes, and a normal route still is (4,097 stays too-large)', async () => {
    const rec = fresh();
    const h = await start(rec);
    expect((await raw(h.port, [post('4097', bearer), body(4097)], 600)).status).toBe(201);
    const echo = await raw(h.port, [head('POST', '/echo', { 'content-length': '4097', connection: 'close' })]);
    expect(echo.status).toBe(413);
  });

  it('FR-963 a decision that refuses after the body was read leaves the connection usable and still frees the sink', async () => {
    const rec = fresh();
    rec.decideError = errorReply('invalid-package', ['invalid-png']);
    const h = await start(rec);
    const reply = await raw(h.port, [post('10', bearer), body(10)], 800);
    expect(reply.status).toBe(422);
    expect(reply.headers.connection).not.toBe('close');
    expect(reply.closed).toBe(false);
    expect(rec.aborted).toBe(1);
  });
});

describe('spec 052 T1.6 every refusal comes before a body byte and closes the connection', () => {
  // Each case sends the head of a 50,000-byte upload and NOT ONE body byte: the server must answer anyway, then close.
  const cases: Array<[string, (rec: Recorder) => void, Record<string, string>, string | undefined, number, string, boolean]> = [
    ['signed out', () => undefined, {}, '50000', 403, errorBody('forbidden'), false],
    ['no Content-Length', () => undefined, bearer, undefined, 400, '{"kind":"invalid-request","items":["content-length"]}', false],
    ['declared over the cap', () => undefined, bearer, String(CAP + 1), 413, errorBody('too-large'), false],
    ['upload already in progress', (r) => (r.openRefusal = errorReply('upload-in-progress')), bearer, '50000', 409, errorBody('upload-in-progress'), false],
    ['daily quota used', (r) => (r.openRefusal = errorReply('upload-quota')), bearer, '50000', 429, errorBody('upload-quota'), false],
    ['too many maps', (r) => (r.openRefusal = errorReply('map-limit')), bearer, '50000', 409, errorBody('map-limit'), false],
    ['global volume full', (r) => (r.openRefusal = errorReply('storage-full')), bearer, '50000', 507, errorBody('storage-full'), false],
    ['account volume full', (r) => (r.openRefusal = errorReply('account-storage-full')), bearer, '50000', 409, errorBody('account-storage-full'), false],
  ];
  for (const [name, arrange, headers, length, status, text] of cases) {
    it(`FR-955 ${name}: ${status} sent with no body byte read, the connection closed, nothing opened`, async () => {
      const rec = fresh();
      arrange(rec);
      const h = await start(rec);
      const reply = await raw(h.port, [post(length, headers)]);
      expect(reply.status).toBe(status);
      expect(reply.body).toBe(text);
      expect(reply.closed).toBe(true);
      expect(reply.headers.connection).toBe('close');
      expect(rec).toMatchObject({ opened: 0, bytes: 0, writes: 0 });
    });
  }

  it('FR-955 a small upload (2,000 bytes, under the 4,096 of a normal body) is refused unread and closed all the same', async () => {
    const rec = fresh();
    const h = await start(rec);
    const reply = await raw(h.port, [post('2000', {})]);
    expect(reply.status).toBe(403);
    expect(reply.closed).toBe(true);
    expect(reply.headers.connection).toBe('close');
    const quota = fresh();
    quota.openRefusal = errorReply('upload-quota');
    const q = await start(quota);
    const refused = await raw(q.port, [post('2000', bearer)]);
    expect(refused.status).toBe(429);
    expect(refused.closed).toBe(true);
  });

  it('FR-955 chunked bodies are refused the same way: an upload needs its length first', async () => {
    const rec = fresh();
    const h = await start(rec);
    const reply = await raw(h.port, [head('POST', '/upload', { 'transfer-encoding': 'chunked', connection: 'close', ...bearer })]);
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.body)).toStrictEqual({ kind: 'invalid-request', items: ['content-length'] });
    expect(rec.opened).toBe(0);
  });

  it('FR-833 a request that carries the session cookie from another origin is forbidden-origin before the body', async () => {
    const rec = fresh();
    const h = await start(rec, { signIn: true });
    const cookie = { cookie: 'mbrg_session=x', ...bearer };
    for (const origin of [{ origin: 'https://evil.example' }, {}] as Array<Record<string, string>>) {
      const reply = await raw(h.port, [post('50000', { ...cookie, ...origin })]);
      expect(reply.status).toBe(403);
      expect(reply.body).toBe(errorBody('forbidden-origin'));
      expect(reply.closed).toBe(true);
    }
    expect(rec.opened).toBe(0);
    const good = await raw(h.port, [post('10', { ...cookie, origin: VIEWER }), body(10)], 600);
    expect(good.status).toBe(201);
  });

  it('FR-299 the per-account rate limit is answered before the body: the fourth upload of the minute is rate-limited', async () => {
    const rec = fresh();
    const h = await start(rec);
    for (let i = 0; i < 3; i++) expect((await raw(h.port, [post('10', bearer), body(10)], 600)).status).toBe(201);
    const fourth = await raw(h.port, [post('50000', bearer)]);
    expect(fourth.status).toBe(429);
    expect(JSON.parse(fourth.body)).toMatchObject({ kind: 'rate-limited' });
    expect(fourth.closed).toBe(true);
    expect(rec.opened).toBe(3);
  });

  it('FR-955 an unknown path and a wrong method are still unknown-path / method-not-allowed, before any upload rule', async () => {
    const rec = fresh();
    const h = await start(rec);
    expect((await raw(h.port, [head('POST', '/nope', { 'content-length': '50000', connection: 'close' })])).status).toBe(404);
    expect((await raw(h.port, [head('GET', '/upload', { connection: 'close' })])).status).toBe(405);
  });
});

describe('spec 052 T1.6 a body that does not arrive', () => {
  it('FR-967 a slow upload is cut at the upload timer: 408 with the fixed bytes, the connection closed, the sink aborted', async () => {
    const rec = fresh();
    const h = await start(rec, { timeouts: { upload: 300 } });
    const reply = await raw(h.port, [post('50000', bearer), body(100)], 2500);
    expect(reply.status).toBe(408);
    expect(reply.body).toBe(errorBody('invalid-request'));
    expect(reply.closed).toBe(true);
    expect(rec).toMatchObject({ opened: 1, ended: 0, aborted: 1, bytes: 100 });
  });

  it('FR-967 a client that leaves half way leaves nothing: the sink is aborted and no decision runs', async () => {
    const rec = fresh();
    const h = await start(rec);
    const socket = connect({ host: '127.0.0.1', port: h.port });
    socket.on('error', () => undefined);
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    socket.write(post('50000', bearer));
    socket.write(body(1000));
    await until(() => rec.bytes >= 1000);
    socket.destroy();
    await until(() => rec.aborted === 1);
    expect(rec).toMatchObject({ opened: 1, ended: 0, aborted: 1 });
  });

  it('FR-967 a sink that refuses while the body arrives (a full disk) ends the upload with that reply, closed, aborted', async () => {
    const rec = fresh();
    rec.refuseWriteAt = { n: 1, error: errorReply('storage-full') };
    const h = await start(rec);
    const reply = await raw(h.port, [post('50000', bearer), body(1000)]);
    expect(reply.status).toBe(507);
    expect(reply.closed).toBe(true);
    expect(rec.aborted).toBe(1);
    expect(rec.ended).toBe(0);
  });

  it('FR-967 a sink that refuses at the end gives that reply and is aborted', async () => {
    const rec = fresh();
    rec.refuseEnd = errorReply('invalid-package', ['size-mismatch']);
    const h = await start(rec);
    const reply = await raw(h.port, [post('20', bearer), body(20)], 600);
    expect(reply.status).toBe(422);
    expect(rec.aborted).toBe(1);
  });

  it('NFR-280 a sink that throws is a 500 with a closed log event (no message), and is aborted', async () => {
    const rec = fresh();
    rec.throwOnWrite = true;
    const h = await start(rec);
    const reply = await raw(h.port, [post('20', bearer), body(20)]);
    expect(reply.status).toBe(500);
    expect(reply.raw).not.toContain('disk exploded');
    expect(JSON.stringify(h.logs)).not.toContain('disk exploded');
    expect(h.logs.some((e) => e.event === 'request-failed')).toBe(true);
    expect(rec.aborted).toBe(1);
  });
});

describe('spec 052 T1.6 regression: normal bodies are exactly as before', () => {
  it('NFR-52 a slow NORMAL body still gets 408 at its own 30 s timer (shortened here), with the platform\'s bytes', async () => {
    const rec = fresh();
    const h = await start(rec, { timeouts: { body: 300 } });
    const reply = await raw(h.port, [head('POST', '/echo', { 'content-length': '50', connection: 'close' }), '{"a"'], 2500);
    expect(reply.status).toBe(408);
    expect(reply.raw.startsWith('HTTP/1.1 408 Request Timeout\r\n')).toBe(true);
    expect(reply.body).toBe(errorBody('invalid-request'));
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.headers.connection).toBe('close');
    expect(reply.closed).toBe(true);
  });

  it('NFR-52 a slow body on a route that takes none is cut by the same timer', async () => {
    const rec = fresh();
    const h = await start(rec, { timeouts: { body: 300 } });
    const reply = await raw(h.port, [head('POST', '/advance/x', { 'content-length': '50', connection: 'close' }), 'ab'], 2500);
    expect(reply.status).toBe(408);
  });

  it('NFR-52 a normal body that arrives in time is read as before, and an upload timer does not touch it', async () => {
    const rec = fresh();
    const h = await start(rec, { timeouts: { body: 2000, upload: 100 } });
    const reply = await raw(h.port, [head('POST', '/echo', { 'content-length': '7', connection: 'close' }), '{"a":1}']);
    expect(reply.status).toBe(200);
  });
});

describe('spec 052 T1.6 the route table', () => {
  it('an upload route needs a POST, a size cap and a sink', () => {
    const bad: Route[] = [
      { method: 'POST', path: '/u', body: 'upload', decide: () => ({ kind: 'error', error: errorReply('unknown-path') }) },
      { method: 'POST', path: '/u', body: 'upload', maxUploadBytes: 10, decide: () => ({ kind: 'error', error: errorReply('unknown-path') }) },
      { method: 'GET', path: '/u', body: 'upload', maxUploadBytes: 10, openUpload: () => ({ kind: 'error', error: errorReply('unknown-path') }), decide: () => ({ kind: 'error', error: errorReply('unknown-path') }) },
    ];
    for (const route of bad) expect(() => createRouter([route])).toThrow(RangeError);
  });
});
