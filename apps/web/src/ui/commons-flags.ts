// Spec 052 FR-979, FR-980, NFR-280: the browser's Wikimedia Commons client. It can ask only commons.wikimedia.org (search
// and file metadata) and upload.wikimedia.org (the chosen original), only when the user searches or picks a file, with
// no cookies and no referrer, 5 s per request, cancellable. A new search cancels the previous one.
import type { FlagLicence } from '@mbrg/shared';
import {
  commonsContinuationOf,
  commonsProvenanceFor,
  commonsSourceUrl,
  interpretCommonsFile,
  parseCommonsSearch,
  type CommonsError,
  type CommonsFileInfo,
  type CommonsOutcome,
  type CommonsSearchItem,
} from '../core/commons-search';
import type { FlagProvenanceFields } from '../core/flag-provenance-fields';
import { FLAG_SOURCE_MAX_BYTES, rasteriseFlagSource, type FlagCell } from './flag-source';
import { sha1Hex } from './web-crypto';

export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
export const COMMONS_API_HOST = 'commons.wikimedia.org';
export const COMMONS_UPLOAD_HOST = 'upload.wikimedia.org';
export const COMMONS_TIMEOUT_MS = 5_000;
export const COMMONS_MAX_JSON_BYTES = 1_048_576;
const COMMONS_MAX_STEPS = 50;

export interface CommonsResolvedFlag {
  readonly title: string;
  readonly name: string;
  readonly cell: FlagCell;
  readonly provenance: FlagProvenanceFields;
  readonly sourceUrl: string;
  readonly sourceSha1: string;
  readonly licence: FlagLicence;
  readonly author?: string;
}

export interface CommonsFlagsOptions {
  /** Platform fetch, or a test fake. Not called until `search` or `choose` runs. */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface CommonsFlags {
  search(query: string): Promise<CommonsOutcome<readonly CommonsSearchItem[]>>;
  choose(item: CommonsSearchItem): Promise<CommonsOutcome<CommonsResolvedFlag>>;
  cancel(): void;
}

interface RequestFailure {
  readonly ok: false;
  readonly cancelled?: true;
  readonly error?: CommonsError;
}

type RequestResult<T> = { readonly ok: true; readonly value: T } | RequestFailure;

const failure = (kind: CommonsError['kind']): RequestFailure => ({ ok: false, error: { kind } });

function outcomeOf<T>(failed: RequestFailure): CommonsOutcome<T> {
  if (failed.cancelled === true) return { ok: false, cancelled: true };
  return { ok: false, errors: [failed.error ?? { kind: 'commons-no-response' }] };
}

function isAllowedUrl(url: string, host: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === host && parsed.port === '' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

type BoundedBytes = { readonly ok: true; readonly value: Uint8Array } | { readonly ok: false; readonly error: CommonsError };

async function readBytesBounded(response: Response, maxBytes: number, signal: AbortSignal): Promise<BoundedBytes> {
  if (response.body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > maxBytes ? { ok: false, error: { kind: 'commons-too-large' } } : { ok: true, value: bytes };
  }
  const reader = response.body.getReader();
  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  if (signal.aborted) throw new Error('aborted');
  signal.addEventListener('abort', onAbort, { once: true });
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('aborted');
      if (done) break;
      const part = value as Uint8Array;
      total += part.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, error: { kind: 'commons-too-large' } };
      }
      parts.push(part);
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return { ok: true, value: out };
}

export function createCommonsFlags(options: CommonsFlagsOptions = {}): CommonsFlags {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? COMMONS_TIMEOUT_MS;
  let nextId = 0;
  let active: { readonly id: number; readonly controller: AbortController } | undefined;

  const begin = (): { readonly id: number; readonly signal: AbortSignal } => {
    active?.controller.abort();
    const id = ++nextId;
    const controller = new AbortController();
    active = { id, controller };
    return { id, signal: controller.signal };
  };
  const finish = (id: number): void => {
    if (active?.id === id) active = undefined;
  };

  async function requestBytes(url: string, host: string, operation: AbortSignal, maxBytes: number): Promise<RequestResult<Uint8Array>> {
    if (!isAllowedUrl(url, host)) return failure('commons-unusable');
    if (operation.aborted) return { ok: false, cancelled: true };
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    operation.addEventListener('abort', onAbort, { once: true });
    const timeout = AbortSignal.timeout(timeoutMs);
    const onTimeout = (): void => controller.abort();
    timeout.addEventListener('abort', onTimeout, { once: true });
    try {
      const response = await doFetch(url, {
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (operation.aborted) return { ok: false, cancelled: true };
      if (timeout.aborted) return failure('commons-no-response');
      if (response.type === 'opaqueredirect' || response.status === 0) return failure('commons-unusable');
      if (response.status === 429) return failure('commons-rate-limited');
      if (response.status >= 300 && response.status < 400) return failure('commons-unusable');
      if (!response.ok) return failure('commons-no-response');
      if (response.redirected === true) return failure('commons-unusable');
      if (response.url !== '' && !isAllowedUrl(response.url, host)) return failure('commons-unusable');
      const length = response.headers?.get('content-length');
      if (length !== null && length !== undefined && length !== '') {
        const size = Number(length);
        if (Number.isFinite(size) && size > maxBytes) {
          if (response.body !== null) void response.body.cancel().catch(() => undefined);
          return failure('commons-too-large');
        }
      }
      const bytes = await readBytesBounded(response, maxBytes, controller.signal);
      if (!bytes.ok) {
        if (operation.aborted) return { ok: false, cancelled: true };
        return { ok: false, error: bytes.error };
      }
      if (operation.aborted) return { ok: false, cancelled: true };
      return { ok: true, value: bytes.value };
    } catch {
      if (operation.aborted) return { ok: false, cancelled: true };
      return failure('commons-no-response');
    } finally {
      operation.removeEventListener('abort', onAbort);
      timeout.removeEventListener('abort', onTimeout);
    }
  }

  async function requestJson(url: string, host: string, operation: AbortSignal): Promise<RequestResult<unknown>> {
    const raw = await requestBytes(url, host, operation, COMMONS_MAX_JSON_BYTES);
    if (!raw.ok) return raw;
    try {
      return { ok: true, value: JSON.parse(new TextDecoder().decode(raw.value)) as unknown };
    } catch {
      return failure('commons-unusable');
    }
  }

  async function fetchFileInfo(title: string, operation: AbortSignal): Promise<RequestResult<CommonsFileInfo>> {
    const base: Record<string, string> = {
      action: 'query',
      format: 'json',
      formatversion: '2',
      origin: '*',
      prop: 'info|imageinfo|categories|templates',
      iiprop: 'sha1|extmetadata',
      iiextmetadatafilter: 'LicenseShortName|Artist',
      cllimit: 'max',
      tllimit: 'max',
      tlnamespace: '0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15',
      titles: title,
    };
    const payloads: unknown[] = [];
    let next: Record<string, string> = {};
    const seen = new Set<string>();
    for (let step = 0; step < COMMONS_MAX_STEPS; step++) {
      const params: Record<string, string> = { ...base, ...next };
      const raw = await requestJson(`${COMMONS_API}?${new URLSearchParams(params).toString()}`, COMMONS_API_HOST, operation);
      if (!raw.ok) return raw;
      payloads.push(raw.value);
      const continuation = commonsContinuationOf(raw.value);
      if (!continuation.ok) return { ok: false, error: continuation.errors[0] ?? { kind: 'commons-unusable' } };
      if (continuation.value === null) {
        const info = interpretCommonsFile(title, payloads);
        if (!info.ok) return { ok: false, error: info.errors[0] ?? { kind: 'commons-unusable' } };
        return { ok: true, value: info.value };
      }
      const key = JSON.stringify(continuation.value);
      if (seen.has(key)) return failure('commons-unusable');
      seen.add(key);
      next = continuation.value;
    }
    return failure('commons-unusable');
  }

  return {
    async search(query) {
      const op = begin();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (text === '') return { ok: false, errors: [{ kind: 'commons-empty' }] };
        const params = new URLSearchParams({
          action: 'query',
          generator: 'search',
          gsrsearch: `flag ${text} filetype:bitmap|drawing`,
          gsrnamespace: '6',
          gsrlimit: '24',
          prop: 'imageinfo',
          iiprop: 'url|sha1|size|extmetadata',
          iiurlwidth: '120',
          iiextmetadatafilter: 'LicenseShortName|Artist',
          format: 'json',
          origin: '*',
        });
        const raw = await requestJson(`${COMMONS_API}?${params.toString()}`, COMMONS_API_HOST, op.signal);
        if (!raw.ok) return outcomeOf(raw);
        return parseCommonsSearch(raw.value);
      } finally {
        finish(op.id);
      }
    },

    async choose(item) {
      const op = begin();
      try {
        if (
          typeof item?.title !== 'string' ||
          typeof item?.url !== 'string' ||
          typeof item?.sha1 !== 'string' ||
          commonsSourceUrl(item.title) === undefined ||
          !/^[0-9a-f]{40}$/i.test(item.sha1) ||
          !isAllowedUrl(item.url, COMMONS_UPLOAD_HOST)
        ) {
          return { ok: false, errors: [{ kind: 'commons-unusable' }] };
        }
        const info = await fetchFileInfo(item.title, op.signal);
        if (!info.ok) return outcomeOf(info);
        if (info.value.sha1 !== item.sha1.toLowerCase()) return { ok: false, errors: [{ kind: 'commons-unusable' }] };
        const download = await requestBytes(item.url, COMMONS_UPLOAD_HOST, op.signal, FLAG_SOURCE_MAX_BYTES);
        if (!download.ok) return outcomeOf(download);
        if (download.value.length > FLAG_SOURCE_MAX_BYTES) return { ok: false, errors: [{ kind: 'commons-too-large' }] };
        let calculated: string;
        try {
          calculated = await sha1Hex(download.value);
        } catch {
          return { ok: false, errors: [{ kind: 'commons-unusable' }] };
        }
        if (calculated !== info.value.sha1) return { ok: false, errors: [{ kind: 'commons-unusable' }] };
        const raster = await rasteriseFlagSource(download.value);
        if (!raster.ok) {
          const first = raster.errors[0];
          return { ok: false, errors: [{ kind: first?.kind === 'flag-too-large' ? 'commons-too-large' : 'commons-unusable' }] };
        }
        if (raster.value.sourceSha1 !== info.value.sha1) return { ok: false, errors: [{ kind: 'commons-unusable' }] };
        const author = info.value.author ?? (typeof item.author === 'string' && item.author.trim() !== '' ? item.author.trim().slice(0, 200) : undefined);
        const provenance = commonsProvenanceFor({ ...info.value, ...(author === undefined ? {} : { author }) }, raster.value.cell.sha256);
        if (!provenance.ok) return provenance;
        const fields = provenance.value;
        return {
          ok: true,
          value: {
            title: info.value.title,
            name: item.name,
            cell: raster.value.cell,
            provenance: fields,
            sourceUrl: fields.sourceUrl as string,
            sourceSha1: info.value.sha1,
            licence: info.value.licence,
            ...(fields.author === undefined ? {} : { author: fields.author }),
          },
        };
      } finally {
        finish(op.id);
      }
    },

    cancel() {
      active?.controller.abort();
      active = undefined;
    },
  };
}
