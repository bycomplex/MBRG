// A stand-in of Wikimedia Commons for the tests: a `fetch` that answers the query of one or more file pages. No network is used.

export interface FakeFile {
  readonly sha1: string;
  readonly licence?: string;
  readonly categories?: readonly string[];
  readonly templates?: readonly string[];
}

export interface FakeCommons {
  readonly fetch: typeof fetch;
  /** Every request made, in order. */
  readonly calls: Array<{ readonly url: URL; readonly init: RequestInit }>;
  /** The pages that exist, by title. A test adds to it. */
  readonly files: Map<string, FakeFile>;
  /** When set, answers instead of the pages (consumed by every call). */
  answer: ((url: URL, init: RequestInit) => Promise<Response>) | undefined;
  /** When set, every call waits for it before it answers. */
  gate: Promise<void> | undefined;
}

/** One page of the API answer, in `formatversion=2`. */
export function pageOf(title: string, file: FakeFile | undefined): Record<string, unknown> {
  return file === undefined
    ? { ns: 6, title, missing: true }
    : {
        ns: 6,
        title,
        imageinfo: [{ sha1: file.sha1, ...(file.licence === undefined ? {} : { extmetadata: { LicenseShortName: { value: file.licence } } }) }],
        categories: (file.categories ?? ['Category:Flags']).map((t) => ({ ns: 14, title: t })),
        templates: (file.templates ?? ['Template:PD-old']).map((t) => ({ ns: 10, title: t })),
      };
}

/** A whole answer with these pages. */
export const reply = (pages: readonly unknown[], extra: Record<string, unknown> = {}): unknown => ({ batchcomplete: true, query: { pages }, ...extra });

/** The whole answer of one page. */
export const pageReply = (title: string, file: FakeFile | undefined, extra: Record<string, unknown> = {}): unknown => reply([pageOf(title, file)], extra);

/** The titles a request asks for. */
export const titlesAsked = (url: URL): string[] => (url.searchParams.get('titles') ?? '').split('|');

export const jsonResponse = (body: unknown, status = 200): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

export function fakeCommons(): FakeCommons {
  const self: FakeCommons = {
    calls: [],
    files: new Map(),
    answer: undefined,
    gate: undefined,
    fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      self.calls.push({ url, init });
      if (self.gate !== undefined) await self.gate;
      if (self.answer !== undefined) return self.answer(url, init);
      return jsonResponse(reply(titlesAsked(url).map((title) => pageOf(title, self.files.get(title)))));
    }) as typeof fetch,
  };
  return self;
}
