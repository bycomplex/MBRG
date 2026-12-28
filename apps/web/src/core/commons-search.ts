// Spec 052 FR-979, FR-980, NFR-280: pure interpretation of Wikimedia Commons search and file-page replies, plus the
// provenance fields of a chosen Commons flag. Network calls live in `ui/commons-flags.ts`; licence rules stay in
// `@mbrg/shared` (`checkCommonsLicence`, `checkFlagProvenance`).
import { checkCommonsLicence, commonsFileTitle, type FlagLicence } from '@mbrg/shared';
import { checkFlagProvenanceFields, type FlagProvenanceFields } from './flag-provenance-fields';

export type CommonsErrorKind =
  | 'commons-no-response'
  | 'commons-rate-limited'
  | 'commons-empty'
  | 'commons-too-large'
  | 'commons-unusable';

export interface CommonsError {
  readonly kind: CommonsErrorKind;
}

export type CommonsResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly CommonsError[] };

export type CommonsOutcome<T> = CommonsResult<T> | { readonly ok: false; readonly cancelled: true };

export interface CommonsSearchItem {
  readonly title: string;
  readonly name: string;
  readonly url: string;
  readonly thumbUrl?: string;
  readonly sha1: string;
  readonly index?: number;
  readonly licenceSummary?: string;
  readonly author?: string;
}

export interface CommonsFileInfo {
  readonly title: string;
  readonly sha1: string;
  readonly licence: FlagLicence;
  readonly licenceSummary: string;
  readonly author?: string;
}

const fail = <T>(kind: CommonsErrorKind): CommonsResult<T> => ({ ok: false, errors: [{ kind }] });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SHA1_HEX = /^[0-9a-f]{40}$/;
const SUPPORTED_TITLE = /\.(?:svg|png|webp)$/i;

function decodeCommonsEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity: string) => {
    const name = entity.toLowerCase();
    if (name === 'amp') return '&';
    if (name === 'lt') return '<';
    if (name === 'gt') return '>';
    if (name === 'quot') return '"';
    if (name === 'apos') return "'";
    if (name === 'nbsp') return ' ';
    const code = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Wikimedia metadata can carry HTML: return plain text only (never HTML). */
export function commonsPlainText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let text = value;
  for (;;) {
    // Decoding entities can expose tags (`&lt;img ...&gt;`) and nested entities, so repeat until nothing changes.
    const next = decodeCommonsEntities(text.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' '));
    if (next === text) break;
    text = next;
  }
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizedTitleForRank(title: string): string {
  return title
    .replace(/^File:/i, '')
    .replace(/\.(?:svg|png|webp)$/i, '')
    .replace(/[_-]+/g, ' ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Search order: titles that look like a flag first (0), other files next (1), and coats of arms, seals, logos and maps
 * last (2).
 */
export function commonsTitleRank(title: string): number {
  const text = normalizedTitleForRank(title);
  if (/\b(?:flags?|banderas?)\b/.test(text)) return 0;
  if (/\b(?:coats? of arms|coat|arms|heraldic|heraldry|seals?|emblems?|logos?|logotypes?|wordmarks?|maps?|location|locator|blank|outline|escudos?|mapas?)\b/.test(text)) return 2;
  return 1;
}

const ORIGINAL_HOSTS = ['upload.wikimedia.org'];
const THUMB_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org'];

function isAllowedHttps(url: string, hosts: readonly string[]): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && hosts.includes(parsed.hostname) && parsed.port === '' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

function isUploadHttps(url: string): boolean {
  return isAllowedHttps(url, ORIGINAL_HOSTS);
}

function isThumbHttps(url: string): boolean {
  return isAllowedHttps(url, THUMB_HOSTS);
}

interface ParsedPage {
  readonly title: string;
  readonly record: Record<string, unknown>;
}

function pagesOfQuery(payload: unknown): ParsedPage[] | undefined {
  if (!isRecord(payload)) return undefined;
  const query = payload.query;
  if (!isRecord(query)) return undefined;
  const raw = query.pages;
  const values = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : undefined;
  if (values === undefined) return undefined;
  const pages: ParsedPage[] = [];
  for (const value of values) {
    if (!isRecord(value) || typeof value.title !== 'string') return undefined;
    pages.push({ title: value.title, record: value });
  }
  return pages;
}

function errorKindOf(payload: unknown): CommonsErrorKind | undefined {
  if (!isRecord(payload)) return undefined;
  const error = payload.error;
  if (!isRecord(error)) return undefined;
  const code = typeof error.code === 'string' ? error.code.toLowerCase() : '';
  if (code === 'cirrussearch-too-busy-error' || code === 'maxlag' || code === 'readonly' || code.startsWith('internal_api_error_')) {
    return 'commons-no-response';
  }
  return code.includes('rate') ? 'commons-rate-limited' : 'commons-unusable';
}

function extMetadataRaw(info: Record<string, unknown>, key: string): string | undefined {
  const meta = info.extmetadata;
  if (!isRecord(meta)) return undefined;
  const entry = meta[key];
  if (!isRecord(entry) || typeof entry.value !== 'string') return undefined;
  return entry.value;
}

function extMetadataText(info: Record<string, unknown>, key: string): string | undefined {
  const raw = extMetadataRaw(info, key);
  if (raw === undefined) return undefined;
  const text = commonsPlainText(raw);
  return text === '' ? undefined : text;
}

/**
 * Parses one Commons search reply (`generator=search`, `prop=imageinfo`) into sorted items. Only SVG, PNG and WebP
 * files are kept, text metadata is plain text, and titles that look like flags come first.
 */
export function parseCommonsSearch(payload: unknown): CommonsResult<readonly CommonsSearchItem[]> {
  const errorKind = errorKindOf(payload);
  if (errorKind !== undefined) return fail(errorKind);
  if (!isRecord(payload)) return fail('commons-unusable');
  const query = payload.query;
  if (!isRecord(query)) return fail('commons-empty');
  const raw = query.pages;
  const values = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : undefined;
  if (values === undefined || values.length === 0) return fail('commons-empty');
  const items: { readonly item: CommonsSearchItem; readonly order: number }[] = [];
  for (let i = 0; i < values.length; i++) {
    const page = values[i];
    if (!isRecord(page) || typeof page.title !== 'string' || !page.title.startsWith('File:')) continue;
    const title = page.title;
    if (!SUPPORTED_TITLE.test(title)) continue;
    const infos = page.imageinfo;
    if (!Array.isArray(infos) || !isRecord(infos[0])) continue;
    const info = infos[0];
    const url = info.url;
    const rawSha1 = info.sha1;
    if (typeof url !== 'string' || !isUploadHttps(url) || typeof rawSha1 !== 'string') continue;
    const sha1 = rawSha1.toLowerCase();
    if (!SHA1_HEX.test(sha1)) continue;
    const plainName = commonsPlainText(title.slice(5).replace(/_/g, ' ').replace(SUPPORTED_TITLE, '').trim());
    if (plainName === '') continue;
    const thumbUrl = typeof info.thumburl === 'string' && isThumbHttps(info.thumburl) ? info.thumburl : undefined;
    const licenceSummary = extMetadataText(info, 'LicenseShortName');
    const author = extMetadataText(info, 'Artist');
    const order = typeof page.index === 'number' && Number.isFinite(page.index) ? page.index : i;
    const item: CommonsSearchItem = {
      title,
      name: plainName,
      url,
      ...(thumbUrl === undefined ? {} : { thumbUrl }),
      sha1,
      ...(typeof page.index === 'number' ? { index: page.index } : {}),
      ...(licenceSummary === undefined ? {} : { licenceSummary }),
      ...(author === undefined ? {} : { author }),
    };
    items.push({ item, order });
  }
  if (items.length === 0) return fail('commons-empty');
  items.sort((a, b) => commonsTitleRank(a.item.title) - commonsTitleRank(b.item.title) || a.order - b.order);
  return { ok: true, value: items.map((entry) => entry.item) };
}

/**
 * The continuation parameters of one Commons reply, or null when the reply is whole. Anything malformed or partial is
 * refused, never treated as complete.
 */
export function commonsContinuationOf(payload: unknown): CommonsResult<Record<string, string> | null> {
  const errorKind = errorKindOf(payload);
  if (errorKind !== undefined) return fail(errorKind);
  if (!isRecord(payload)) return fail('commons-unusable');
  const next = payload.continue;
  if (next === undefined) return payload.batchcomplete === true ? { ok: true, value: null } : fail('commons-unusable');
  if (!isRecord(next)) return fail('commons-unusable');
  const allowed = ['continue', 'clcontinue', 'tlcontinue', 'iistart'];
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(next)) {
    if (!allowed.includes(key) || typeof value !== 'string') return fail('commons-unusable');
    params[key] = value;
  }
  if (params.clcontinue !== undefined || params.tlcontinue !== undefined) return { ok: true, value: params };
  if (params.iistart !== undefined) {
    const whole = (params.continue ?? '').split('|');
    if (whole.includes('categories') && whole.includes('templates')) return { ok: true, value: null };
  }
  return fail('commons-unusable');
}

function titleKey(title: string): string {
  return title.replace(/_/g, ' ').trim();
}

function normalizedTarget(payload: unknown, title: string): string {
  if (!isRecord(payload) || !isRecord(payload.query)) return title;
  const normalized = payload.query.normalized;
  if (!Array.isArray(normalized)) return title;
  let current = title;
  for (const entry of normalized) {
    if (!isRecord(entry) || typeof entry.from !== 'string' || typeof entry.to !== 'string') continue;
    if (titleKey(entry.from) === titleKey(current)) {
      let from = entry.from;
      if (entry.fromencoded === true) {
        try {
          from = decodeURIComponent(from);
        } catch {
          return title;
        }
      }
      if (titleKey(from) === titleKey(current)) current = entry.to;
    }
  }
  return current;
}

function tagsOf(page: ParsedPage, key: 'categories' | 'templates'): string[] | undefined {
  const raw = page.record[key];
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.title !== 'string') return undefined;
    out.push(item.title);
  }
  return out;
}

/**
 * Reads the collected file-page replies of one `File:` title. Every continuation reply must be present and whole; the raw
 * licence summary, categories and templates are checked with `checkCommonsLicence` (as the server does); plain text is only
 * returned for display. Incomplete, redirected or forbidden replies are refused (`commons-unusable`), never accepted.
 */
export function interpretCommonsFile(title: string, payloads: readonly unknown[]): CommonsResult<CommonsFileInfo> {
  if (payloads.length === 0 || !title.startsWith('File:')) return fail('commons-unusable');
  let target = title;
  let sha1: string | undefined;
  let rawLicenceSummary: string | undefined;
  let displayLicenceSummary: string | undefined;
  let author: string | undefined;
  const tags: string[] = [];
  for (let index = 0; index < payloads.length; index++) {
    const payload = payloads[index];
    const errorKind = errorKindOf(payload);
    if (errorKind !== undefined) return fail(errorKind);
    if (index === 0) target = normalizedTarget(payload, title);
    const pages = pagesOfQuery(payload);
    if (pages === undefined) return fail('commons-unusable');
    const page = pages.find((entry) => titleKey(entry.title) === titleKey(target));
    if (page === undefined) return fail('commons-unusable');
    const continuation = commonsContinuationOf(payload);
    if (!continuation.ok) return fail('commons-unusable');
    const isLast = index === payloads.length - 1;
    if (isLast !== (continuation.value === null)) return fail('commons-unusable');
    const current = page.record;
    if (current.missing === true || current.invalid === true || current.redirect === true || current.ns !== 6) {
      return fail('commons-unusable');
    }
    if (index === 0) {
      const infos = current.imageinfo;
      if (!Array.isArray(infos) || !isRecord(infos[0])) return fail('commons-unusable');
      const info = infos[0];
      if (typeof info.sha1 !== 'string') return fail('commons-unusable');
      sha1 = info.sha1.toLowerCase();
      if (!SHA1_HEX.test(sha1)) return fail('commons-unusable');
      rawLicenceSummary = extMetadataRaw(info, 'LicenseShortName');
      if (rawLicenceSummary === undefined) return fail('commons-unusable');
      displayLicenceSummary = commonsPlainText(rawLicenceSummary);
      const artist = extMetadataText(info, 'Artist');
      author = artist === undefined ? undefined : artist.slice(0, 200).trim();
      if (author === '') author = undefined;
    }
    const categories = tagsOf(page, 'categories');
    const templates = tagsOf(page, 'templates');
    if (categories === undefined || templates === undefined) return fail('commons-unusable');
    tags.push(...categories, ...templates);
  }
  if (sha1 === undefined || rawLicenceSummary === undefined || displayLicenceSummary === undefined) return fail('commons-unusable');
  if (checkCommonsLicence(rawLicenceSummary, tags) !== undefined) return fail('commons-unusable');
  const licence: FlagLicence = /^cc0(?:\s|$)/i.test(rawLicenceSummary.trim()) ? 'CC0' : 'PD';
  return {
    ok: true,
    value: { title: target, sha1, licence, licenceSummary: displayLicenceSummary, ...(author === undefined ? {} : { author }) },
  };
}

/** `https://commons.wikimedia.org/wiki/File:...` for a file title, or undefined when the title is not usable. */
export function commonsSourceUrl(title: string): string | undefined {
  if (!/^File:[^|#<>[\]{}\\\p{Cc}]{1,250}$/u.test(title)) return undefined;
  const encoded = encodeURIComponent(title.slice(5).replace(/ /g, '_'));
  const url = `https://commons.wikimedia.org/wiki/File:${encoded}`;
  return commonsFileTitle(url) === undefined ? undefined : url;
}

/** Provenance fields of a chosen Commons flag, validated with the shared `checkFlagProvenance`. */
export function commonsProvenanceFor(info: CommonsFileInfo, cellSha256: string): CommonsResult<FlagProvenanceFields> {
  const sourceUrl = commonsSourceUrl(info.title);
  if (sourceUrl === undefined) return fail('commons-unusable');
  const fields: FlagProvenanceFields = {
    origin: 'wikimedia-commons',
    licence: info.licence,
    sourceUrl,
    sourceSha1: info.sha1,
    ...(info.author === undefined ? {} : { author: info.author }),
  };
  if (!checkFlagProvenanceFields(fields, cellSha256)) return fail('commons-unusable');
  return { ok: true, value: fields };
}
