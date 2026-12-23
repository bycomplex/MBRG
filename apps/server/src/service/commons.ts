// The Wikimedia Commons port (spec 052 FR-982, NFR-280; spec 051 FR-933): the ONE outside address an upload makes the server read.
// One GET for up to fifty file pages over the platform's `fetch` (no dependency): each file's SHA-1, its summary licence, and every
// category and template. The API limits the categories and templates per request, not per file, so the request is continued until
// the lists are whole. Strict: `commons.wikimedia.org` only, no redirect, 5 s, 1 MiB a reply, and anything but a whole answer is no
// answer. Requests carry nothing about the operator, the project or the account. Tests inject a fake `fetch`; no network is used.
//
// The verifier answers for the flags of one upload: whatever cannot be confirmed is refused (`unverified-flag-licence`), and an
// account causes at most ten requests a minute, continuations included.

import { checkCommonsLicence, flagErrorItems } from '@mbrg/shared';
import type { FlagLicenceRefusal } from '@mbrg/shared';
import type { Clock } from '../clock';

export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
/** A descriptive agent with no contact data and no project name (Wikimedia refuses a bare one). */
export const COMMONS_USER_AGENT = 'flag-licence-check/1.0';
export const COMMONS_TIMEOUT_MS = 5_000;
export const COMMONS_MAX_REPLY_BYTES = 1_048_576;
/** Requests one account may cause in a minute, continuations included. */
export const COMMONS_PER_MINUTE = 10;
/**
 * The most different Commons files one map may name. A flag page has about 55 templates and 12 categories and a request gives 500
 * of each, so sixty files take seven or eight of the ten requests (measured: the 50 US state flags take six).
 */
export const COMMONS_MAX_FILES = 60;
/** The most titles one request names (the API's own limit for a client with no account), and their longest encoded length. */
export const COMMONS_BATCH = 50;
export const COMMONS_MAX_TITLES_LENGTH = 6_000;
/** The longest one upload spends asking, whatever the number of files (the whole upload has a minute, the proxy's too). */
export const COMMONS_BUDGET_MS = 20_000;

/** Why a file page gave no usable answer. */
export type CommonsFailure = 'missing' | 'unreachable' | 'rate-limited' | 'timeout' | 'malformed' | 'partial';

/** What Commons says of a file page. */
export interface CommonsFile {
  readonly sha1: string;
  /** The summary licence (`LicenseShortName`), or undefined when the page has none. */
  readonly licence: string | undefined;
  /** The titles of every category and template of the page. */
  readonly tags: readonly string[];
}

export type CommonsResult = { readonly ok: true; readonly value: CommonsFile } | { readonly ok: false; readonly kind: CommonsFailure };

/** What one upload may still spend. */
export interface CommonsBudget {
  /** The milliseconds left for all its requests. */
  left(): number;
  /** Takes one request of the allowance, just before it is sent; false when none is left. */
  take(): boolean;
}

export interface CommonsClient {
  /** One answer per title asked (each a `File:...` title). Without a budget, ten requests. */
  files(titles: readonly string[], budget?: CommonsBudget): Promise<ReadonlyMap<string, CommonsResult>>;
}

export interface CommonsClientOptions {
  /** The platform `fetch` (the default) or a stand-in of a test. */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const failure = (kind: CommonsFailure): CommonsResult => ({ ok: false, kind });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SHA1_HEX = /^[0-9a-f]{40}$/;
// One title: `|` would name a second one, and a control character could change the separator.
const TITLE = /^File:[^|\p{Cc}]{1,250}$/u;

/** The body as text; undefined when it is over the bound. Stops reading when `signal` fires. */
async function readBounded(response: Response, signal: AbortSignal): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  const stop = (): void => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', stop, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      total += value.length;
      if (total > COMMONS_MAX_REPLY_BYTES) {
        stop();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', stop);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The titles of a `categories` or `templates` list; undefined when it is not one. An absent list is empty. */
function titlesOf(list: unknown): string[] | undefined {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return undefined;
  const titles: string[] = [];
  for (const item of list as unknown[]) {
    if (!isObject(item) || typeof item.title !== 'string') return undefined;
    titles.push(item.title);
  }
  return titles;
}

/** The titles cut into what one request can carry. */
export function commonsBatches(titles: readonly string[]): string[][] {
  const batches: string[][] = [];
  let length = 0;
  for (const title of titles) {
    const size = encodeURIComponent(title).length + 3; // and its encoded `|`
    const last = batches[batches.length - 1];
    if (last === undefined || last.length === COMMONS_BATCH || length + size > COMMONS_MAX_TITLES_LENGTH) {
      batches.push([title]);
      length = size;
    } else {
      last.push(title);
      length += size;
    }
  }
  return batches;
}

/** What has been read of one page over the requests of a batch. */
interface Collected {
  /** A missing, invalid or redirect page: it is not the file page. */
  missing: boolean;
  sha1: string | undefined;
  licence: string | undefined;
  readonly categories: string[];
  readonly templates: string[];
}

interface Batch {
  /** The page title of each requested title the API renamed (`_`, first letter, Unicode form). */
  readonly renamed: Map<string, string>;
  readonly pages: Map<string, Collected>;
  /** Page titles that came twice or not at all in some reply: never trusted. */
  readonly broken: Set<string>;
}

/** The continuation keys the client follows. `iistart` walks the older versions of a file, which are not wanted. */
const CONTINUE_KEYS = ['continue', 'clcontinue', 'tlcontinue', 'iistart'];

/** The parameters of the next request, or null when every list is whole; a failure when that cannot be told. */
function continuation(body: Record<string, unknown>): Record<string, string> | null | CommonsFailure {
  const next = body.continue;
  if (next === undefined) return body.batchcomplete === true ? null : 'partial';
  if (!isObject(next) || Object.entries(next).some(([key, value]) => !CONTINUE_KEYS.includes(key) || typeof value !== 'string')) return 'partial';
  const params = next as Record<string, string>;
  if (params.clcontinue !== undefined || params.tlcontinue !== undefined) return params;
  // Only older file versions are left (a file uploaded more than once): `continue` names the parts already whole.
  const whole = (params.continue ?? '').split('|');
  return params.iistart !== undefined && whole.includes('categories') && whole.includes('templates') ? null : 'partial';
}

/** Adds one reply to the batch. `first` is the reply of the first request, the only one whose file facts are of the current version. */
function collect(batch: Batch, titles: readonly string[], body: Record<string, unknown>, first: boolean): CommonsFailure | undefined {
  const query = isObject(body.query) ? body.query : undefined;
  if (query === undefined || !Array.isArray(query.pages)) return 'malformed';
  const normalized = query.normalized ?? [];
  if (!Array.isArray(normalized)) return 'malformed';
  for (const item of normalized as unknown[]) {
    if (!isObject(item) || typeof item.from !== 'string' || typeof item.to !== 'string') return 'malformed';
    let from = item.from;
    if (item.fromencoded === true) {
      try {
        from = decodeURIComponent(from);
      } catch {
        return 'malformed';
      }
    }
    if (!titles.includes(from) || (batch.renamed.get(from) ?? item.to) !== item.to) return 'malformed';
    batch.renamed.set(from, item.to);
  }

  // Pages are matched by title, never by position: one that was not asked for spoils the whole answer.
  const wanted = new Set(titles.map((title) => batch.renamed.get(title) ?? title));
  const seen = new Set<string>();
  for (const page of query.pages as unknown[]) {
    if (!isObject(page) || typeof page.title !== 'string' || !wanted.has(page.title)) return 'malformed';
    if (seen.has(page.title)) batch.broken.add(page.title);
    seen.add(page.title);
    const read = batch.pages.get(page.title) ?? { missing: false, sha1: undefined, licence: undefined, categories: [], templates: [] };
    batch.pages.set(page.title, read);
    // A redirect page has the file of its target but its own categories and templates, so it is not the file page.
    if (page.missing === true || page.invalid === true || page.redirect === true || page.ns !== 6) read.missing = true;
    const info = first && Array.isArray(page.imageinfo) ? (page.imageinfo as unknown[])[0] : undefined;
    if (isObject(info) && typeof info.sha1 === 'string' && SHA1_HEX.test(info.sha1)) {
      const meta = isObject(info.extmetadata) ? info.extmetadata.LicenseShortName : undefined;
      read.sha1 = info.sha1;
      read.licence = isObject(meta) && typeof meta.value === 'string' ? meta.value : undefined;
    }
    const categories = titlesOf(page.categories);
    const templates = titlesOf(page.templates);
    if (categories === undefined || templates === undefined) return 'malformed';
    read.categories.push(...categories);
    read.templates.push(...templates);
  }
  for (const title of wanted) if (!seen.has(title)) batch.broken.add(title);
  return undefined;
}

/** The answer for one title of a batch whose lists are whole. */
function answerFor(batch: Batch, title: string): CommonsResult {
  const name = batch.renamed.get(title) ?? title;
  const page = batch.pages.get(name);
  if (page === undefined || batch.broken.has(name)) return failure('malformed');
  if (page.missing || page.sha1 === undefined) return failure('missing');
  return { ok: true, value: { sha1: page.sha1, licence: page.licence, tags: [...page.categories, ...page.templates] } };
}

export function createCommonsClient(options: CommonsClientOptions = {}): CommonsClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? COMMONS_TIMEOUT_MS;

  /** One request: the JSON object of the reply, or why there is none. */
  async function get(params: Record<string, string>, limitMs: number): Promise<Record<string, unknown> | CommonsFailure> {
    const signal = AbortSignal.timeout(Math.max(1, Math.floor(Math.min(timeoutMs, limitMs))));
    let text: string | undefined;
    try {
      const response = await doFetch(`${COMMONS_API}?${new URLSearchParams(params).toString()}`, {
        method: 'GET',
        headers: { accept: 'application/json', 'user-agent': COMMONS_USER_AGENT },
        redirect: 'error',
        signal,
      });
      if (response.status === 429) return 'rate-limited';
      if (response.status !== 200) return 'unreachable';
      text = await readBounded(response, signal);
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return signal.aborted || name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable';
    }
    if (text === undefined) return 'malformed';
    try {
      const body = JSON.parse(text) as unknown;
      return isObject(body) && body.error === undefined ? body : 'malformed';
    } catch {
      return 'malformed';
    }
  }

  /** Asks for one batch until its lists are whole; a failure means none of its titles was answered. */
  async function ask(titles: readonly string[], budget: CommonsBudget): Promise<Batch | CommonsFailure> {
    const batch: Batch = { renamed: new Map(), pages: new Map(), broken: new Set() };
    let next: Record<string, string> = {};
    for (let first = true; ; first = false) {
      if (budget.left() <= 0) return 'timeout';
      if (!budget.take()) return 'rate-limited';
      const body = await get(
        {
          action: 'query',
          format: 'json',
          formatversion: '2',
          prop: 'info|imageinfo|categories|templates',
          iiprop: 'sha1|extmetadata',
          iiextmetadatafilter: 'LicenseShortName',
          cllimit: 'max',
          tllimit: 'max',
          // Every namespace of templates but the Lua modules (828): they are code, not licences, and a fifth of the list.
          tlnamespace: '0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15',
          titles: titles.join('|'),
          ...next,
        },
        budget.left(),
      );
      if (typeof body === 'string') return body;
      const broken = collect(batch, titles, body, first);
      if (broken !== undefined) return broken;
      const more = continuation(body);
      if (more === null) return batch;
      // A continuation that does not move would never end.
      if (typeof more === 'string' || JSON.stringify(more) === JSON.stringify(next)) return 'partial';
      next = more;
    }
  }

  const ownBudget = (): CommonsBudget => {
    let left = COMMONS_PER_MINUTE;
    return { left: () => timeoutMs, take: () => left-- > 0 };
  };

  return {
    async files(titles, budget = ownBudget()) {
      const out = new Map<string, CommonsResult>();
      const askable: string[] = [];
      for (const title of new Set(titles)) {
        if (TITLE.test(title)) askable.push(title);
        else out.set(title, failure('missing'));
      }
      // Once a batch gets no answer, the rest is not asked.
      let silent: CommonsFailure | undefined;
      for (const part of commonsBatches(askable)) {
        const found = silent ?? (await ask(part, budget));
        if (typeof found === 'string') {
          silent = found;
          for (const title of part) out.set(title, failure(found));
        } else {
          for (const title of part) out.set(title, answerFor(found, title));
        }
      }
      return out;
    },
  };
}

/** One `wikimedia-commons` flag of an upload: its slot, its file title, and the SHA-1 the author's file had. */
export interface CommonsCheck {
  readonly slot: number;
  readonly title: string;
  readonly sha1: string;
}

export type CommonsVerdict = { readonly ok: true } | { readonly ok: false; readonly items: readonly string[] };

export interface CommonsVerifier {
  /** Whether every flag is confirmed by Commons now. `owner` is only the key of the rate limit. Never rejects. */
  verify(owner: string, checks: readonly CommonsCheck[]): Promise<CommonsVerdict>;
}

export interface CommonsVerifierOptions {
  readonly client: CommonsClient;
  readonly clock: Clock;
}

const MINUTE_MS = 60_000;
/** The extra items that say why nothing was asked. */
export const TOO_MANY_COMMONS_FLAGS = 'too-many-commons-flags';
export const COMMONS_RATE_LIMIT = 'commons-rate-limit';

export function createCommonsVerifier(options: CommonsVerifierOptions): CommonsVerifier {
  const { client, clock } = options;
  /** The instants of the requests of the last minute, by account. */
  const asked = new Map<string, number[]>();
  const recent = (owner: string, now: number): number[] => {
    for (const [other, times] of asked) {
      const kept = times.filter((t) => now - t < MINUTE_MS);
      if (kept.length === 0) asked.delete(other);
      else asked.set(other, kept);
    }
    return asked.get(owner) ?? [];
  };

  return {
    async verify(owner, checks) {
      const titles = [...new Set(checks.map((check) => check.title))];
      if (titles.length === 0) return { ok: true };
      if (titles.length > COMMONS_MAX_FILES) return { ok: false, items: ['unverified-flag-licence', TOO_MANY_COMMONS_FLAGS] };
      const start = clock.now();
      // Nothing is asked when not even the first request of every batch fits in this minute.
      if (recent(owner, start).length + commonsBatches(titles).length > COMMONS_PER_MINUTE) {
        return { ok: false, items: ['unverified-flag-licence', COMMONS_RATE_LIMIT] };
      }
      const found = await client.files(titles, {
        left: () => COMMONS_BUDGET_MS - (clock.now() - start),
        take: () => {
          const now = clock.now();
          const times = recent(owner, now);
          if (times.length >= COMMONS_PER_MINUTE) return false;
          asked.set(owner, [...times, now]);
          return true;
        },
      });

      const errors: Array<FlagLicenceRefusal & { slot: number }> = [];
      let limited = false;
      for (const flag of checks) {
        const file = found.get(flag.title) ?? failure('malformed');
        if (!file.ok && file.kind === 'rate-limited') limited = true;
        const refusal = file.ok ? checkCommonsLicence(file.value.licence, file.value.tags) : undefined;
        if (refusal !== undefined) errors.push({ ...refusal, slot: flag.slot });
        else if (!file.ok || file.value.sha1 !== flag.sha1) errors.push({ kind: 'unverified-flag-licence', slot: flag.slot });
      }
      if (errors.length === 0) return { ok: true };
      const items = flagErrorItems(errors.sort((a, b) => a.slot - b.slot));
      return { ok: false, items: limited ? [...items, COMMONS_RATE_LIMIT] : items };
    },
  };
}
