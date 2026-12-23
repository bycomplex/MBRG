import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMONS_BATCH, COMMONS_MAX_FILES, COMMONS_MAX_REPLY_BYTES, COMMONS_MAX_TITLES_LENGTH, COMMONS_PER_MINUTE, commonsBatches, createCommonsClient, createCommonsVerifier } from '../src/service/commons';
import type { CommonsCheck, CommonsClient, CommonsClientOptions, CommonsResult } from '../src/service/commons';
import { fakeClock } from './helpers/fake-clock';
import { fakeCommons, jsonResponse, pageOf, pageReply, reply, titlesAsked } from './helpers/fake-commons';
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
const one = async (client: CommonsClient, title: string): Promise<CommonsResult> => (await client.files([title])).get(title)!;
/** `n` good files the fake knows, one per slot. */
const many = (commons: FakeCommons, n: number): CommonsCheck[] =>
  Array.from({ length: n }, (_, slot) => {
    commons.files.set(`File:F${slot}.svg`, GOOD);
    return check({ slot, title: `File:F${slot}.svg` });
  });
interface Recorded {
  readonly titles: string[];
  readonly replies: unknown[];
}
/** Real answers of Commons (December 2026), cut to a few pages. */
const recorded = (name: string): Recorded => JSON.parse(readFileSync(new URL(`./fixtures/commons/${name}.json`, import.meta.url), 'utf8')) as Recorded;
/** Answers the requests with these replies, in order. */
const script = (commons: FakeCommons, replies: readonly unknown[]): void => {
  let next = 0;
  commons.answer = async () => jsonResponse(replies[next++]);
};

describe('spec 052 T4.3 the request', () => {
  it('NFR-280 goes to commons.wikimedia.org alone, follows no redirect, and carries no contact data or project name', async () => {
    const { commons, client } = rig();
    const found = await one(client, TITLE);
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
    expect((await one(client, 'File:A.svg|File:B.svg')).ok).toBe(false);
    expect((await one(client, 'https://evil.example/x')).ok).toBe(false);
    expect((await one(client, 'File:A\u001fB.svg')).ok).toBe(false);
    expect(commons.calls).toHaveLength(0);
    // A bad title among good ones is left out of the request.
    await client.files([TITLE, 'File:A.svg|File:B.svg']);
    expect(titlesAsked(commons.calls[0]!.url)).toStrictEqual([TITLE]);
    commons.calls.length = 0;
    await one(client, 'File:A&titles=File:B#x.svg');
    expect(commons.calls[0]!.url.searchParams.getAll('titles')).toStrictEqual(['File:A&titles=File:B#x.svg']);
    expect(commons.calls[0]!.url.host).toBe('commons.wikimedia.org');
  });
});

describe('spec 052 T4.3 no whole answer is no answer', () => {
  const cases: [string, (commons: FakeCommons) => void, string][] = [
    ['a redirect the platform refuses', (c) => (c.answer = async () => Promise.reject(new TypeError('unexpected redirect'))), 'unreachable'],
    ['a redirect status', (c) => (c.answer = async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })), 'unreachable'],
    ['a server error', (c) => (c.answer = async () => jsonResponse({}, 503)), 'unreachable'],
    ['a refusal', (c) => (c.answer = async () => jsonResponse({}, 403)), 'unreachable'],
    ['a network error', (c) => (c.answer = async () => Promise.reject(new Error('ECONNRESET'))), 'unreachable'],
    ['a cut JSON', (c) => (c.answer = async () => jsonResponse('{"batchcomplete":true,"query":{"pa')), 'malformed'],
    ['an API error', (c) => (c.answer = async () => jsonResponse({ error: { code: 'x' } })), 'malformed'],
    ['no page', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { pages: [] } })), 'malformed'],
    ['a list cut short whose continuation does not move', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { continue: { clcontinue: 'x' } }))), 'partial'],
    ['a continuation of an unknown kind', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { continue: { llcontinue: 'x' } }))), 'partial'],
    ['only older versions left with the lists not said whole', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { batchcomplete: false, continue: { iistart: '2001', continue: '||info|categories' } }))), 'partial'],
    ['a page that was not asked for', (c) => (c.answer = async () => jsonResponse(reply([pageOf(TITLE, GOOD), pageOf('File:Other.svg', GOOD)]))), 'malformed'],
    ['the same page twice', (c) => (c.answer = async () => jsonResponse(reply([pageOf(TITLE, GOOD), pageOf(TITLE, GOOD)]))), 'malformed'],
    ['a rename of a title that was not asked', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { normalized: [{ fromencoded: false, from: 'File:Y.svg', to: TITLE }], pages: [pageOf(TITLE, GOOD)] } })), 'malformed'],
    ['no batchcomplete', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { batchcomplete: false }))), 'partial'],
    ['a missing file', (c) => c.files.clear(), 'missing'],
    ['a redirect page', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { pages: [{ ns: 6, title: TITLE, redirect: true, imageinfo: [{ sha1: SHA1 }] }] } })), 'missing'],
    ['a page with no file', (c) => (c.answer = async () => jsonResponse({ batchcomplete: true, query: { pages: [{ ns: 6, title: TITLE }] } })), 'missing'],
    ['a reply over 1 MiB', (c) => (c.answer = async () => jsonResponse(`${JSON.stringify(pageReply(TITLE, GOOD))}${' '.repeat(COMMONS_MAX_REPLY_BYTES)}`)), 'malformed'],
  ];
  it.each(cases)('FR-982 %s', async (_name, set, kind) => {
    const { commons, client, verifier } = rig();
    set(commons);
    expect(await one(client, TITLE)).toStrictEqual({ ok: false, kind });
    expect(await verifier.verify('ana', [check()])).toStrictEqual(unverified);
  });

  it('NFR-280 no answer within the limit is a timeout, and so is a body that stops half way', async () => {
    const { commons, client } = rig({ timeoutMs: 20 });
    commons.answer = (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    expect(await one(client, TITLE)).toStrictEqual({ ok: false, kind: 'timeout' });
    commons.answer = async () =>
      new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(JSON.stringify(pageReply(TITLE, GOOD)))) }));
    expect(await one(client, TITLE)).toStrictEqual({ ok: false, kind: 'timeout' });
  });
});

describe('spec 052 T4.3 several files in one request', () => {
  it('FR-982 one request names them all, and each answer is matched by title, not by order, through `normalized`', async () => {
    const { commons, client } = rig();
    commons.answer = async () =>
      jsonResponse({
        batchcomplete: true,
        query: {
          normalized: [{ fromencoded: false, from: 'File:a b.svg', to: 'File:A b.svg' }],
          pages: [pageOf('File:Z.svg', { sha1: 'b'.repeat(40), licence: 'CC0' }), pageOf('File:Gone.svg', undefined), pageOf('File:A b.svg', GOOD)],
        },
      });
    const found = await client.files(['File:a b.svg', 'File:Gone.svg', 'File:Z.svg']);
    expect(commons.calls).toHaveLength(1);
    expect(commons.calls[0]!.url.searchParams.get('titles')).toBe('File:a b.svg|File:Gone.svg|File:Z.svg');
    expect(found.get('File:a b.svg')).toMatchObject({ ok: true, value: { sha1: SHA1 } });
    expect(found.get('File:Z.svg')).toMatchObject({ ok: true, value: { sha1: 'b'.repeat(40), licence: 'CC0' } });
    expect(found.get('File:Gone.svg')).toStrictEqual({ ok: false, kind: 'missing' });
  });

  it('FR-982 a file missing from the answer or sent twice is unconfirmed; the others keep their own reason', async () => {
    const { commons, verifier } = rig();
    const sa = { sha1: SHA1, licence: 'CC BY-SA 4.0' };
    commons.answer = async () => jsonResponse(reply([pageOf('File:Sa.svg', sa), pageOf('File:Twice.svg', GOOD), pageOf('File:Twice.svg', GOOD)]));
    const verdict = await verifier.verify('ana', ['File:Twice.svg', 'File:Absent.svg', 'File:Sa.svg'].map((title, slot) => check({ slot, title })));
    expect(verdict).toStrictEqual(refused('forbidden-flag-licence', 'unverified-flag-licence', 'flag-0-unverified', 'flag-1-unverified', 'flag-2-cc-by-sa'));
  });

  it('FR-933 the lists are continued until whole: a forbidden marker in a later part refuses its own file only', async () => {
    const { commons, verifier } = rig();
    const part = (templates: string[]) => ({ sha1: SHA1, licence: 'Public domain', categories: [], templates });
    script(commons, [
      reply([pageOf('File:A.svg', part(['Template:PD-old'])), pageOf('File:B.svg', part(['Template:PD-old']))], { batchcomplete: false, continue: { tlcontinue: '1|10|X', continue: '||info|imageinfo|categories' } }),
      reply([pageOf('File:A.svg', part(['Template:Own'])), pageOf('File:B.svg', part(['Template:Cc-by-sa-4.0']))]),
    ]);
    const verdict = await verifier.verify('ana', [check({ title: 'File:A.svg' }), check({ slot: 1, title: 'File:B.svg' })]);
    expect(verdict).toStrictEqual(refused('forbidden-flag-licence', 'flag-1-cc-by-sa'));
    expect(commons.calls.map((c) => c.url.searchParams.get('tlcontinue'))).toStrictEqual([null, '1|10|X']);
    expect(commons.calls[1]!.url.searchParams.get('continue')).toBe('||info|imageinfo|categories');
  });

  it('FR-982 a continuation that fails leaves every file of the batch unconfirmed', async () => {
    const { commons, verifier } = rig();
    script(commons, [pageReply(TITLE, GOOD, { batchcomplete: false, continue: { tlcontinue: '1|10|X', continue: '||info' } }), '{"batch']);
    expect(await verifier.verify('ana', [check()])).toStrictEqual(unverified);
  });

  it('FR-982 the real answer for a file uploaded more than once is whole, and the current version is the one compared', async () => {
    const { commons, client, verifier } = rig();
    const { titles, replies } = recorded('history');
    script(commons, replies);
    const found = await one(client, titles[0]!);
    // The first reply has no `batchcomplete`: only older versions are left, so nothing more is asked.
    expect(commons.calls).toHaveLength(1);
    expect(found).toMatchObject({ ok: true, value: { sha1: 'abf7a9fa001f7ac0b01fe33be2fa069bb47f7899', licence: 'Public domain' } });
    script(commons, replies);
    expect(await verifier.verify('ana', [check({ title: titles[0]!, sha1: 'abf7a9fa001f7ac0b01fe33be2fa069bb47f7899' })])).toStrictEqual({ ok: true });
  });

  it('FR-933 the real continued answer of four files: PD and CC0 pass, CC BY-SA and a missing page do not', async () => {
    const { commons, client } = rig();
    const { titles, replies } = recorded('batch');
    script(commons, replies);
    const found = await client.files(titles);
    expect(commons.calls).toHaveLength(3);
    const checks = titles.map((title, slot) => {
      const file = found.get(title)!;
      return check({ slot, title, sha1: file.ok ? file.value.sha1 : SHA1 });
    });
    script(commons, replies);
    const verdict = await createCommonsVerifier({ client, clock: fakeClock(1) }).verify('ana', checks);
    expect(verdict).toStrictEqual(refused('forbidden-flag-licence', 'unverified-flag-licence', 'flag-1-cc-by-sa', 'flag-3-unverified'));
  });

  it('NFR-280 titles go in batches the API and a URL can carry', () => {
    const titles = Array.from({ length: 60 }, (_, i) => `File:F${i}.svg`);
    expect(commonsBatches(titles).map((b) => b.length)).toStrictEqual([COMMONS_BATCH, 10]);
    const long = Array.from({ length: 30 }, (_, i) => `File:${'\u00e9'.repeat(100)}${i}.svg`);
    const batches = commonsBatches(long);
    expect(batches.flat()).toStrictEqual(long);
    for (const batch of batches) expect(encodeURIComponent(batch.join('|')).length).toBeLessThanOrEqual(COMMONS_MAX_TITLES_LENGTH);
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
    const checks = many(commons, COMMONS_BATCH + 1);
    const verdict = await verifier.verify('ana', checks);
    expect(verdict).toMatchObject({ ok: false });
    expect((verdict as { items: readonly string[] }).items).toContain(`flag-${COMMONS_BATCH}-unverified`);
    expect(commons.calls).toHaveLength(1);
  });

  it('NFR-280 Commons asking to slow down is said as the rate limit', async () => {
    const { commons, verifier } = rig();
    commons.answer = async () => jsonResponse('You are making too many requests to the API.', 429);
    expect(await verifier.verify('ana', [check()])).toStrictEqual(refused('unverified-flag-licence', 'flag-0-unverified', 'commons-rate-limit'));
  });

  it('NFR-280 the time of one upload is bounded over all its requests', async () => {
    const { commons, clock, verifier } = rig();
    commons.answer = async (url) => {
      clock.advance(20_000);
      return jsonResponse(reply(titlesAsked(url).map((title) => pageOf(title, GOOD))));
    };
    const verdict = await verifier.verify('ana', many(commons, COMMONS_BATCH + 1));
    expect(verdict).toStrictEqual(refused('unverified-flag-licence', `flag-${COMMONS_BATCH}-unverified`));
    expect(commons.calls).toHaveLength(1);
  });

  it('NFR-272 ten requests a minute per account: past it nothing is asked; another account and a later minute are free', async () => {
    const { commons, clock, verifier } = rig();
    for (let i = 0; i < COMMONS_PER_MINUTE; i += 1) expect(await verifier.verify('ana', [check()])).toStrictEqual({ ok: true });
    expect(await verifier.verify('ana', [check()])).toStrictEqual(refused('unverified-flag-licence', 'commons-rate-limit'));
    expect(commons.calls).toHaveLength(COMMONS_PER_MINUTE);
    expect(await verifier.verify('ben', [check()])).toStrictEqual({ ok: true });
    clock.advance(59_999);
    expect((await verifier.verify('ana', [check()])).ok).toBe(false);
    clock.advance(1);
    expect(await verifier.verify('ana', [check()])).toStrictEqual({ ok: true });
  });

  it('NFR-272 continuation requests count too: an endless list stops at the tenth and confirms nothing', async () => {
    const { commons, verifier } = rig();
    let n = 0;
    commons.answer = async () => jsonResponse(pageReply(TITLE, GOOD, { batchcomplete: false, continue: { tlcontinue: `${n++}`, continue: '||info' } }));
    expect(await verifier.verify('ana', [check()])).toStrictEqual(refused('unverified-flag-licence', 'flag-0-unverified', 'commons-rate-limit'));
    expect(commons.calls).toHaveLength(COMMONS_PER_MINUTE);
    commons.answer = undefined;
    expect(await verifier.verify('ana', [check()])).toStrictEqual(refused('unverified-flag-licence', 'commons-rate-limit'));
    expect(commons.calls).toHaveLength(COMMONS_PER_MINUTE);
  });

  it('FR-982 a map may name sixty Commons files; with one more nothing is asked', async () => {
    const { commons, verifier } = rig();
    expect(COMMONS_MAX_FILES).toBe(60);
    expect(await verifier.verify('ana', many(commons, COMMONS_MAX_FILES))).toStrictEqual({ ok: true });
    expect(commons.calls).toHaveLength(2);
    expect(await verifier.verify('cy', many(commons, COMMONS_MAX_FILES + 1))).toStrictEqual(refused('unverified-flag-licence', 'too-many-commons-flags'));
    expect(commons.calls).toHaveLength(2);
  });
});
