import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkFlagProvenanceFields } from '../src/core/flag-provenance-fields';
import type { CommonsSearchItem } from '../src/core/commons-search';
import {
  COMMONS_API,
  COMMONS_TIMEOUT_MS,
  createCommonsFlags,
  type CommonsResolvedFlag,
} from '../src/ui/commons-flags';

// Spec 052 FR-979, FR-980, NFR-280: the browser Commons client with a fake fetch (never the network): search, licence
// checks with categories/templates, bounded download, SHA-1 match, cancellation, redirects and plain-text metadata.

const sha1 = (bytes: Uint8Array): string => createHash('sha1').update(bytes).digest('hex');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="#c00"/></svg>');
const SVG_SHA1 = sha1(SVG);

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const searchPayload = (pages: Record<string, unknown>) => ({ batchcomplete: true, query: { pages } });
const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as unknown;

function searchItem(over: Partial<CommonsSearchItem> = {}): CommonsSearchItem {
  return {
    title: 'File:Flag of Galicia.svg',
    name: 'Flag of Galicia',
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag_of_Galicia.svg',
    thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Flag_of_Galicia.svg/120px.png',
    sha1: SVG_SHA1,
    licenceSummary: 'Public domain',
    author: 'Ana',
    ...over,
  };
}

function pagePayload(over: Record<string, unknown> = {}, continuation?: Record<string, string>): unknown {
  return {
    ...(continuation === undefined ? { batchcomplete: true } : { continue: continuation }),
    query: {
      pages: [
        {
          title: 'File:Flag of Galicia.svg',
          ns: 6,
          imageinfo: [
            {
              sha1: SVG_SHA1,
              extmetadata: {
                LicenseShortName: { value: 'Public domain' },
                Artist: { value: '<a href="/wiki/User:Ana">Ana</a> &amp; <b>Luis</b>' },
              },
            },
          ],
          categories: [{ title: 'Category:Flags of Galicia' }],
          templates: [{ title: 'Template:PD-old' }],
          ...over,
        },
      ],
    },
  };
}

interface FakeDom {
  readonly calls: string[];
}

function installFakeDom(): FakeDom {
  const calls: string[] = [];
  const cell = new Uint8ClampedArray(64 * 42 * 4).fill(17);
  vi.stubGlobal('document', {
    createElement: (tag: string): unknown => {
      calls.push(tag);
      if (tag === 'img') {
        return {
          naturalWidth: 100,
          naturalHeight: 50,
          setAttribute: () => undefined,
          decode: () => Promise.resolve(),
        };
      }
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: () => undefined,
            drawImage: () => undefined,
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: cell, width: w, height: h }),
          }),
        };
      }
      throw new Error(`unexpected element ${tag}`);
    },
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:flag-commons');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  return { calls };
}

let dom: FakeDom;
beforeEach(() => {
  dom = installFakeDom();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const searchCall = (url: string): URL => new URL(url);

describe('spec 052 Commons browser search', () => {
  it('fetches nothing until a search, with origin=*, GET, no cookies, no referrer and only commons.wikimedia.org', async () => {
    const fetchFake = vi.fn(async () =>
      json(
        searchPayload({
          '2': {
            index: 2,
            title: 'File:Flag of Galicia.svg',
            imageinfo: [{ url: 'https://upload.wikimedia.org/a.svg', sha1: SVG_SHA1, extmetadata: { LicenseShortName: { value: 'Public domain' }, Artist: { value: '<i>Ana</i>' } } }],
          },
          '1': {
            index: 1,
            title: 'File:Coat of arms of Galicia.png',
            imageinfo: [{ url: 'https://upload.wikimedia.org/b.png', sha1: 'b'.repeat(40), extmetadata: { LicenseShortName: { value: 'Public domain' } } }],
          },
        }),
      ),
    );
    const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
    expect(fetchFake).not.toHaveBeenCalled();
    expect(COMMONS_TIMEOUT_MS).toBe(5_000);
    const outcome = await client.search('Galicia');
    expect(fetchFake).toHaveBeenCalledTimes(1);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || 'cancelled' in outcome) throw new Error('search failed');
    expect(outcome.value.map((item) => item.title)).toStrictEqual(['File:Flag of Galicia.svg', 'File:Coat of arms of Galicia.png']);
    expect(outcome.value[0]!.author).toBe('Ana');
    const [url, init] = fetchFake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith(`${COMMONS_API}?`)).toBe(true);
    const params = searchCall(url).searchParams;
    expect(params.get('origin')).toBe('*');
    expect(params.get('generator')).toBe('search');
    expect(params.get('gsrsearch')).toContain('Galicia');
    expect(params.get('gsrsearch')).toContain('filetype:bitmap|drawing');
    expect(params.get('gsrnamespace')).toBe('6');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init.headers).has('cookie')).toBe(false);
    expect(new Headers(init.headers).has('referer')).toBe(false);
    expect(dom.calls).toStrictEqual([]);
  });

  it('returns closed errors for no results, rate limit and network failure, and fetches nothing for an empty query', async () => {
    const emptyFetch = vi.fn(async () => json(searchPayload({})));
    const emptyClient = createCommonsFlags({ fetch: emptyFetch as unknown as typeof fetch });
    expect(await emptyClient.search('   ')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-empty' }] });
    expect(emptyFetch).not.toHaveBeenCalled();
    expect(await emptyClient.search('nothing')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-empty' }] });

    const limited = createCommonsFlags({ fetch: (async () => json({}, 429)) as unknown as typeof fetch });
    expect(await limited.search('Galicia')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-rate-limited' }] });

    const broken = createCommonsFlags({ fetch: (async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch });
    expect(await broken.search('Galicia')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-no-response' }] });

    const badJson = createCommonsFlags({ fetch: (async () => new Response('{bad', { status: 200 })) as unknown as typeof fetch });
    expect(await badJson.search('Galicia')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
  });

  it('a new search cancels the previous one, and cancel aborts the pending request', async () => {
    let call = 0;
    let firstSignal: AbortSignal | undefined;
    const fetchFake = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      call++;
      if (call === 1) {
        firstSignal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }
      return Promise.resolve(json(searchPayload({ '1': { index: 1, title: 'File:Flag of A.svg', imageinfo: [{ url: 'https://upload.wikimedia.org/a.svg', sha1: SVG_SHA1 }] } })));
    });
    const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
    const first = client.search('first');
    const second = client.search('second');
    expect(await first).toStrictEqual({ ok: false, cancelled: true });
    expect(firstSignal?.aborted).toBe(true);
    expect((await second).ok).toBe(true);

    let pendingSignal: AbortSignal | undefined;
    const pendingFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      pendingSignal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    });
    const cancellable = createCommonsFlags({ fetch: pendingFetch as unknown as typeof fetch });
    const pending = cancellable.search('Galicia');
    cancellable.cancel();
    expect(await pending).toStrictEqual({ ok: false, cancelled: true });
    expect(pendingSignal?.aborted).toBe(true);
  });

  it('keeps thumbnails from a recorded real search reply and reports its busy error as commons-no-response', async () => {
    const real = createCommonsFlags({ fetch: (async () => json(fixture('commons-search-asturias.json'))) as unknown as typeof fetch });
    const outcome = await real.search('Asturias');
    if (!outcome.ok || 'cancelled' in outcome) throw new Error(JSON.stringify(outcome));
    expect(outcome.value).toHaveLength(3);
    for (const item of outcome.value) expect(item.thumbUrl?.startsWith('https://thumb.wikimedia.org/')).toBe(true);

    const busy = createCommonsFlags({ fetch: (async () => json(fixture('commons-search-busy.json'))) as unknown as typeof fetch });
    expect(await busy.search('Asturias')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-no-response' }] });
  });

  it('times out a request with commons-no-response', async () => {
    let signal: AbortSignal | undefined;
    const slowFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    });
    const client = createCommonsFlags({ fetch: slowFetch as unknown as typeof fetch, timeoutMs: 20 });
    expect(await client.search('Galicia')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-no-response' }] });
    expect(signal?.aborted).toBe(true);
  });
});

describe('spec 052 Commons browser choose: licence, download, SHA-1 and provenance', () => {
  it('checks metadata through continuations, downloads the original, verifies SHA-1, rasterises and validates provenance', async () => {
    const metadata = pagePayload();
    const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith(COMMONS_API)) {
        expect(init?.credentials).toBe('omit');
        expect(init?.referrerPolicy).toBe('no-referrer');
        const params = new URL(url).searchParams;
        expect(params.get('titles')).toBe('File:Flag of Galicia.svg');
        expect(params.get('origin')).toBe('*');
        expect(params.get('prop')).toBe('info|imageinfo|categories|templates');
        expect(params.get('cllimit')).toBe('max');
        expect(params.get('tllimit')).toBe('max');
        expect(params.get('tlnamespace')).toBe('0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15');
        return json(metadata);
      }
      expect(url).toBe('https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag_of_Galicia.svg');
      expect(init?.credentials).toBe('omit');
      expect(init?.referrerPolicy).toBe('no-referrer');
      return new Response(SVG, { status: 200 });
    });
    const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
    const outcome = await client.choose(searchItem());
    if (!outcome.ok) throw new Error(JSON.stringify(outcome));
    if ('cancelled' in outcome) throw new Error('cancelled');
    const resolved: CommonsResolvedFlag = outcome.value;
    expect(resolved.title).toBe('File:Flag of Galicia.svg');
    expect(resolved.name).toBe('Flag of Galicia');
    expect(resolved.cell.bytes).toHaveLength(10_752);
    expect(resolved.cell.sha256).toBe(sha256(resolved.cell.bytes));
    expect(resolved.sourceSha1).toBe(SVG_SHA1);
    expect(resolved.licence).toBe('PD');
    expect(resolved.author).toBe('Ana & Luis');
    expect(resolved.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    expect(resolved.provenance).toMatchObject({ origin: 'wikimedia-commons', licence: 'PD', sourceSha1: SVG_SHA1, author: 'Ana & Luis' });
    expect(checkFlagProvenanceFields(resolved.provenance, resolved.cell.sha256)).toBe(true);
    expect(fetchFake).toHaveBeenCalledTimes(2);
    expect(dom.calls).toContain('img');
    expect(dom.calls).toContain('canvas');
  }, 30_000);

  it('follows category and template continuations until the reply is whole', async () => {
    const first = {
      continue: { clcontinue: 'abc', continue: 'categories' },
      query: {
        pages: [
          {
            title: 'File:Flag of Galicia.svg',
            ns: 6,
            imageinfo: [{ sha1: SVG_SHA1, extmetadata: { LicenseShortName: { value: 'Public domain' }, Artist: { value: 'Ana' } } }],
            categories: [{ title: 'Category:Flags' }],
            templates: [],
          },
        ],
      },
    };
    const second = {
      batchcomplete: true,
      query: {
        pages: [
          {
            title: 'File:Flag of Galicia.svg',
            ns: 6,
            categories: [{ title: 'Category:Other' }],
            templates: [{ title: 'Template:PD-old' }],
          },
        ],
      },
    };
    let metadataCalls = 0;
    const fetchFake = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith(COMMONS_API)) {
        metadataCalls++;
        if (metadataCalls === 1) return json(first);
        expect(new URL(String(input)).searchParams.get('clcontinue')).toBe('abc');
        return json(second);
      }
      return new Response(SVG, { status: 200 });
    });
    const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
    const outcome = await client.choose(searchItem());
    if (!outcome.ok || 'cancelled' in outcome) throw new Error(JSON.stringify(outcome));
    expect(metadataCalls).toBe(2);
    expect(outcome.value.licence).toBe('PD');
  });

  it('refuses a dual PD-old + CC BY-SA page, a CC BY page and an incomplete page without downloading the file', async () => {
    const pages: (() => Promise<Response>)[] = [
      async () => json(pagePayload({ templates: [{ title: 'Template:PD-old' }, { title: 'Template:CC-BY-SA-4.0' }] })),
      async () =>
        json(
          pagePayload({
            imageinfo: [
              {
                sha1: SVG_SHA1,
                extmetadata: { LicenseShortName: { value: 'CC BY 4.0' }, Artist: { value: 'Ana' } },
              },
            ],
          }),
        ),
      // A partial answer: the same continuation repeated and never completed.
      async () => json(pagePayload({}, { clcontinue: 'a', continue: 'categories' })),
    ];
    for (const metadata of pages) {
      const fetchFake = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith(COMMONS_API)) return metadata();
        throw new Error('upload must not be fetched for an unusable page');
      });
      const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
      const outcome = await client.choose(searchItem());
      expect(outcome).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
      expect(fetchFake.mock.calls.some(([input]) => String(input).includes('upload.wikimedia.org'))).toBe(false);
    }
  });

  it('refuses a different SHA-1 between the API metadata and the downloaded bytes', async () => {
    let downloads = 0;
    const wrongSha = 'f'.repeat(40);
    const fetchFake = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith(COMMONS_API)) {
        return json(
          pagePayload({
            imageinfo: [
              {
                sha1: wrongSha,
                extmetadata: { LicenseShortName: { value: 'Public domain' }, Artist: { value: 'Ana' } },
              },
            ],
          }),
        );
      }
      downloads++;
      return new Response(SVG, { status: 200 });
    });
    const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
    const outcome = await client.choose(searchItem({ sha1: wrongSha }));
    expect(outcome).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    expect(downloads).toBe(1);
  });

  it('refuses a download over 2 MiB before and during reading and refuses another domain or a redirect', async () => {
    const fetchFor = (upload: () => Promise<Response>, itemOver: Partial<CommonsSearchItem> = {}) =>
      vi.fn(async (input: RequestInfo | URL) => (String(input).startsWith(COMMONS_API) ? json(pagePayload()) : upload()));
    const tooLargeLength = createCommonsFlags({
      fetch: fetchFor(async () => new Response(SVG, { status: 200, headers: { 'content-length': String(2_097_153) } })) as unknown as typeof fetch,
    });
    expect(await tooLargeLength.choose(searchItem())).toStrictEqual({ ok: false, errors: [{ kind: 'commons-too-large' }] });

    const chunk = new Uint8Array(1_100_000).fill(1);
    const tooLargeStream = createCommonsFlags({
      fetch: fetchFor(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(chunk);
                controller.enqueue(chunk);
                controller.close();
              },
            }),
            { status: 200 },
          ),
      ) as unknown as typeof fetch,
    });
    expect(await tooLargeStream.choose(searchItem())).toStrictEqual({ ok: false, errors: [{ kind: 'commons-too-large' }] });

    const badDomainFetch = vi.fn(async () => json(pagePayload()));
    const badDomain = createCommonsFlags({ fetch: badDomainFetch as unknown as typeof fetch });
    expect(await badDomain.choose(searchItem({ url: 'https://evil.example/flag.svg' }))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
    expect(badDomainFetch).not.toHaveBeenCalled();

    const redirect = createCommonsFlags({
      fetch: fetchFor(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/flag.svg' } })) as unknown as typeof fetch,
    });
    expect(await redirect.choose(searchItem())).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
  });

  it('cancels a choose while its metadata request is pending', async () => {
    let signal: AbortSignal | undefined;
    const fetchFake = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    });
    const client = createCommonsFlags({ fetch: fetchFake as unknown as typeof fetch });
    const pending = client.choose(searchItem());
    client.cancel();
    expect(await pending).toStrictEqual({ ok: false, cancelled: true });
    expect(signal?.aborted).toBe(true);
  });
});
