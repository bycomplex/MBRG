// The Wikimedia Commons port (spec 052 FR-982, NFR-280; spec 051 FR-933): the ONE outside address an upload makes the server read.
// One GET per file page over the platform's `fetch` (no dependency): the file's SHA-1, its summary licence, and every category and
// template. Strict: `commons.wikimedia.org` only, no redirect, 5 s, 1 MiB, and anything but a whole answer is no answer. The
// request carries nothing about the operator, the project or the account. Tests inject a fake `fetch`; no network is used.
//
// The verifier answers for the flags of one upload: whatever cannot be confirmed is refused (`unverified-flag-licence`), and an
// account asks at most ten times a minute.

import { checkCommonsLicence, flagErrorItems } from '@mbrg/shared';
import type { FlagLicenceRefusal } from '@mbrg/shared';
import type { Clock } from '../clock';

export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
/** A descriptive agent with no contact data and no project name (Wikimedia refuses a bare one). */
export const COMMONS_USER_AGENT = 'flag-licence-check/1.0';
export const COMMONS_TIMEOUT_MS = 5_000;
export const COMMONS_MAX_REPLY_BYTES = 1_048_576;
/** Requests one account may cause in a minute; also the most Commons files one map may name. */
export const COMMONS_PER_MINUTE = 10;
/** The longest one upload spends asking, whatever the number of files (the whole upload has a minute, the proxy's too). */
export const COMMONS_BUDGET_MS = 20_000;

/** Why a file page gave no usable answer. */
export type CommonsFailure = 'missing' | 'unreachable' | 'timeout' | 'malformed' | 'partial';

/** What Commons says of a file page. */
export interface CommonsFile {
  readonly sha1: string;
  /** The summary licence (`LicenseShortName`), or undefined when the page has none. */
  readonly licence: string | undefined;
  /** The titles of every category and template of the page. */
  readonly tags: readonly string[];
}

export type CommonsResult = { readonly ok: true; readonly value: CommonsFile } | { readonly ok: false; readonly kind: CommonsFailure };

export interface CommonsClient {
  /** `title` is a `File:...` title; `timeoutMs` may only shorten the client's own limit. */
  file(title: string, timeoutMs?: number): Promise<CommonsResult>;
}

export interface CommonsClientOptions {
  /** The platform `fetch` (the default) or a stand-in of a test. */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const failure = (kind: CommonsFailure): CommonsResult => ({ ok: false, kind });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SHA1_HEX = /^[0-9a-f]{40}$/;
const TITLE = /^File:[^|]{1,250}$/;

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

/** Reads the API answer. A list cut short (`continue`) is partial: a licence could be in the part not sent. */
function readPage(body: unknown): CommonsResult {
  if (!isObject(body) || body.error !== undefined) return failure('malformed');
  if (body.continue !== undefined || body.batchcomplete !== true) return failure('partial');
  const pages = isObject(body.query) ? body.query.pages : undefined;
  if (!Array.isArray(pages) || pages.length !== 1 || !isObject(pages[0])) return failure('malformed');
  const page = pages[0];
  // A redirect page has the file of its target but its own categories and templates, so it is not the file page.
  if (page.missing === true || page.invalid === true || page.redirect === true || page.ns !== 6) return failure('missing');
  const info = Array.isArray(page.imageinfo) ? (page.imageinfo as unknown[])[0] : undefined;
  if (!isObject(info) || typeof info.sha1 !== 'string' || !SHA1_HEX.test(info.sha1)) return failure('missing');
  const categories = titlesOf(page.categories);
  const templates = titlesOf(page.templates);
  if (categories === undefined || templates === undefined) return failure('malformed');
  const meta = isObject(info.extmetadata) ? info.extmetadata.LicenseShortName : undefined;
  const licence = isObject(meta) && typeof meta.value === 'string' ? meta.value : undefined;
  return { ok: true, value: { sha1: info.sha1, licence, tags: [...categories, ...templates] } };
}

export function createCommonsClient(options: CommonsClientOptions = {}): CommonsClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? COMMONS_TIMEOUT_MS;
  return {
    async file(title, limitMs) {
      if (!TITLE.test(title)) return failure('missing');
      const query = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        prop: 'info|imageinfo|categories|templates',
        iiprop: 'sha1|extmetadata',
        iiextmetadatafilter: 'LicenseShortName',
        cllimit: 'max',
        tllimit: 'max',
        titles: title,
      });
      const signal = AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, limitMs ?? timeoutMs)));
      let text: string | undefined;
      try {
        const response = await doFetch(`${COMMONS_API}?${query.toString()}`, {
          method: 'GET',
          headers: { accept: 'application/json', 'user-agent': COMMONS_USER_AGENT },
          redirect: 'error',
          signal,
        });
        if (response.status !== 200) return failure('unreachable');
        text = await readBounded(response, signal);
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        return failure(signal.aborted || name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable');
      }
      if (text === undefined) return failure('malformed');
      try {
        return readPage(JSON.parse(text) as unknown);
      } catch {
        return failure('malformed');
      }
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
  const recent = (now: number): void => {
    for (const [owner, times] of asked) {
      const kept = times.filter((t) => now - t < MINUTE_MS);
      if (kept.length === 0) asked.delete(owner);
      else asked.set(owner, kept);
    }
  };

  return {
    async verify(owner, checks) {
      const files = new Map<string, CommonsCheck[]>();
      for (const check of checks) files.set(check.title, [...(files.get(check.title) ?? []), check]);
      if (files.size === 0) return { ok: true };
      if (files.size > COMMONS_PER_MINUTE) return { ok: false, items: ['unverified-flag-licence', TOO_MANY_COMMONS_FLAGS] };
      const start = clock.now();
      recent(start);
      const times = asked.get(owner) ?? [];
      // The places are taken before the first request: two uploads of one account cannot both fit in the same minute.
      if (times.length + files.size > COMMONS_PER_MINUTE) return { ok: false, items: ['unverified-flag-licence', COMMONS_RATE_LIMIT] };
      asked.set(owner, [...times, ...Array.from({ length: files.size }, () => start)]);

      const errors: Array<FlagLicenceRefusal & { slot: number }> = [];
      let silent = false;
      for (const [title, flags] of files) {
        const left = COMMONS_BUDGET_MS - (clock.now() - start);
        // Once Commons does not answer, the rest is not asked: every one of them is unconfirmed.
        const found: CommonsResult = silent || left <= 0 ? failure('unreachable') : await client.file(title, left);
        if (!found.ok && found.kind !== 'missing') silent = true;
        for (const flag of flags) {
          const refusal = found.ok ? checkCommonsLicence(found.value.licence, found.value.tags) : undefined;
          if (refusal !== undefined) errors.push({ ...refusal, slot: flag.slot });
          else if (!found.ok || found.value.sha1 !== flag.sha1) errors.push({ kind: 'unverified-flag-licence', slot: flag.slot });
        }
      }
      if (errors.length === 0) return { ok: true };
      return { ok: false, items: flagErrorItems(errors.sort((a, b) => a.slot - b.slot)) };
    },
  };
}
