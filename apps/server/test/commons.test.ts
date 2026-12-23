import { describe, expect, it } from 'vitest';
import { COMMONS_MAX_REPLY_BYTES, COMMONS_PER_MINUTE, createCommonsClient, createCommonsVerifier } from '../src/service/commons';
import type { CommonsCheck, CommonsClientOptions } from '../src/service/commons';
import { fakeClock } from './helpers/fake-clock';
import { fakeCommons, jsonResponse, pageReply } from './helpers/fake-commons';
import type { FakeCommons } from './helpers/fake-commons';

// Spec 052 T4.3 (FR-982, NFR-280; spec 051 FR-933): the one outside address an upload makes the server read. Fake `fetch` only.

const TITLE = 'File:Flag of X.svg';
const SHA1 = '0123456789abcdef0123456789abcdef01234567';
const GOOD = { sha1: SHA1, licence: 'Public domain' };
const check = (over: Partial<CommonsCheck> = {}): CommonsCheck => ({ slot: 0, title: TITLE, sha1: SHA1, ...over });

function rig(options: Omit<CommonsClientOptions, 'fetch'> = {}) {
  const commons = fakeCommons();
  commons.files.set(TITLE, GOOD);
  const clock = fakeClock(1_000_000);
  const client = createCommonsClient({ fetch: commons.fetch, ...options });
  return { commons, clock, client, verifier: createCommonsVerifier({ client, clock }) };
}
const refused = (...items: string[]) => ({ ok: false, items });
const unverified = refused('unverified-flag-licence', 'flag-0-unverified');

describe('spec 052 T4.3 the request', () => {
  it('NFR-280 goes to commons.wikimedia.org alone, follows no redirect, and carries no contact data or project name', async () => {
    const { commons, client } = rig();
    const found = await client.file(TITLE);
    expect(found).toStrictEqual({ ok: true, value: { sha1: SHA1, licence: 'Public domain', tags: ['Category:Flags', 'Template:PD-old'] } });
    expect(commons.calls).toHaveLength(1);
    const { url, init } = commons.calls[0]!;
    expect(url.origin).toBe('https://commons.wikimedia.org');
    expect(url.pathname).toBe('/w/api.php');
    expect(url.searchParams.get('titles')).toBe(TITLE);
    expect(url.searchParams.get('prop')).toBe('info|imageinfo|categories|templates');
    expect(url.searchParams.has('redirects')).toBe(false);
    expect([init.method, init.redirect]).toStrictEqual(['GET', 'error']);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toStrictEqual({ accept: 'application/json', 'user-agent': 'flag-licence-check/1.0' });
    expect(`${url.href} ${JSON.stringify(init.headers)}`).not.toMatch(/@|mbrg|factionfall|bycomplex|mailto/i);
  });

  it('NFR-280 a title cannot name a second page or another address, whatever it holds', async () => {
    const { commons, client } = rig();
    expect((await client.file('File:A.svg|File:B.svg')).ok).toBe(false);
    expect((await client.file('https://evil.example/x')).ok).toBe(false);
    expect(commons.calls).toHaveLength(0);
    await client.file('File:A&titles=File:B#x.svg');
    expect(commons.calls[0]!.url.searchParams.getAll('titles')).toStrictEqual(['File:A&titles=File:B#x.svg']);
    expect(commons.calls[0]!.url.host).toBe('commons.wikimedia.org');
  });
});

describe('spec 052 T4.3 no whole answer is no answer', () => {
  const cases: [string, (commons: FakeCommons) => void, string][] = [
    ['a redirect the platform refuses', (c) => (c.answer = async () => Promise.reject(new TypeError('unexpected redirect'))), 'unreachable'],
    ['a redirect status', (c) => (c.answer = async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })), 'unreachable'],
    ['a server error', (c) => (c.answer = async () => jsonResponse({}, 503)), 'unreachable'],
    ['a refusal', (c) => (c.answer = async () => jsonResponse({}, 429)), 'unreachable'],
    ['a network error', (c) => (c.answer = async () => Promise.reject(new Error('ECONNRESET'))), 'unreachable'],
    ['a cut JSON', (c) => (c.answer = async () => jsonResponse('{"batchcomplete":true,"query":{"pa')), 'malformed'],
    ['an API error', (c) => (c.answer = async () => jsonResponse({ error: { code: 'x' } })), 'malformed'],
    ['no page', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { pages: [] } })), 'malformed'],
    ['a list cut short', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { continue: { clcontinue: 'x' } }))), 'partial'],
    ['no batchcomplete', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { batchcomplete: false }))), 'partial'],
    ['a missing file', (c) => c.files.clear(), 'missing'],
    ['a redirect page', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { pages: [{ ns: 6, title: TITLE, redirect: true, imageinfo: [{ sha1: SHA1 }] }] } })), 'missing'],
    ['a page with no file', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { pages: [{ ns: 6, title: TITLE }] } })), 'missing'],
    ['a reply over 1 MiB', (c) => (c.answer = async () => jsonResponse(`${JSON.stringify(pageReply(TITLE, GOOD))}${' '.repeat(COMMONS_MAX_REPLY_BYTES)}`)), 'malformed'],
  ];
  it.each(cases)('FR-982 %s', async (_name, set, kind) => {
    const { commons, client, verifier } = rig();
    set(commons);
    expect(await client.file(TITLE)).toStrictEqual({ ok: false, kind });
    expect(await verifier.verify('ana', [check()])).toStrictEqual(unverified);
  });

  it('NFR-280 no answer within the limit is a timeout, and so is a body that stops half way', async () => {
    const { commons, client } = rig({ timeoutMs: 20 });
    commons.answer = (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    expect(await client.file(TITLE)).toStrictEqual({ ok: false, kind: 'timeout' });
    commons.answer = async () =>
      new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(JSON.stringify(pageReply(TITLE, GOOD)))) }));
    expect(await client.file(TITLE)).toStrictEqual({ ok: false, kind: 'timeout' });
  });
});

describe('spec 052 T4.3 the verdict of the flags of one upload', () => {
  it('FR-982 the declared SHA-1 and an eligible licence with clean tags pass; nothing is asked without a Commons flag', async () => {
    const { commons, verifier } = rig();
    expect(await verifier.verify('ana', [])).toStrictEqual({ ok: true });
    expect(commons.calls).toHaveLength(0);
    expect(await verifier.verify('ana', [check(), check({ slot: 3 })])).toStrictEqual({ ok: true });
    expect(commons.calls).toHaveLength(1);
  });

  it('FR-982 another original file (wrong SHA-1) is unverified, naming the slot', async () => {
    const { verifier } = rig();
    expect(await verifier.verify('ana', [check({ sha1: 'f'.repeat(40) })])).toStrictEqual(unverified);
  });

  it('FR-933 the dual template is forbidden, and an unknown licence is refused by name', async () => {
    const { commons, verifier } = rig();
    commons.files.set('File:Dual.svg', { sha1: SHA1, licence: 'Public domain', categories: ['Category:CC-BY-SA-4.0'] });
    commons.files.set('File:Odd.svg', { sha1: SHA1, licence: 'No restrictions' });
    commons.files.set('File:Bare.svg', { sha1: SHA1 });
    const verdict = await verifier.verify('ana', [check({ slot: 2, title: 'File:Bare.svg' }), check({ slot: 0, title: 'File:Dual.svg' }), check({ slot: 1, title: 'File:Odd.svg' })]);
    expect(verdict).toStrictEqual(refused('forbidden-flag-licence', 'unverified-flag-licence', 'flag-0-cc-by-sa', 'flag-1-no-restrictions', 'flag-2-unverified'));
  });

  it('FR-982 once Commons does not answer the rest is not asked, and all of it is unverified', async () => {
    const { commons, verifier } = rig();
    commons.answer = async () => jsonResponse({}, 503);
    const verdict = await verifier.verify('ana', [check(), check({ slot: 1, title: 'File:B.svg' })]);
    expect(verdict).toStrictEqual(refused('unverified-flag-licence', 'flag-0-unverified', 'flag-1-unverified'));
    expect(commons.calls).toHaveLength(1);
  });

  it('NFR-280 the time of one upload is bounded over all its files', async () => {
    const { commons, clock, verifier } = rig();
    commons.files.set('File:B.svg', GOOD);
    commons.answer = async (url) => {
      clock.advance(20_000);
      return jsonResponse(pageReply(url.searchParams.get('titles') as string, GOOD));
    };
    expect(await verifier.verify('ana', [check(), check({ slot: 1, title: 'File:B.svg' })])).toStrictEqual(refused('unverified-flag-licence', 'flag-1-unverified'));
    expect(commons.calls).toHaveLength(1);
  });

  it('NFR-272 ten requests a minute per account: past it nothing is asked; another account and a later minute are free', async () => {
    const { commons, clock, verifier } = rig();
    const files = (n: number): CommonsCheck[] =>
      Array.from({ length: n }, (_, slot) => {
        commons.files.set(`File:F${slot}.svg`, GOOD);
        return check({ slot, title: `File:F${slot}.svg` });
      });
    expect(await verifier.verify('ana', files(COMMONS_PER_MINUTE))).toStrictEqual({ ok: true });
    expect(await verifier.verify('ana', files(1))).toStrictEqual(refused('unverified-flag-licence', 'commons-rate-limit'));
    expect(commons.calls).toHaveLength(COMMONS_PER_MINUTE);
    expect(await verifier.verify('ben', files(1))).toStrictEqual({ ok: true });
    clock.advance(59_999);
    expect((await verifier.verify('ana', files(1))).ok).toBe(false);
    clock.advance(1);
    expect(await verifier.verify('ana', files(1))).toStrictEqual({ ok: true });
    // More files than a minute allows can never be confirmed: said so, and nothing is asked.
    const before = commons.calls.length;
    expect(await verifier.verify('cy', files(COMMONS_PER_MINUTE + 1))).toStrictEqual(refused('unverified-flag-licence', 'too-many-commons-flags'));
    expect(commons.calls).toHaveLength(before);
  });
});
