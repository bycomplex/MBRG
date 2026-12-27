// The provenance rules of the flags of an uploaded map (spec 051 FR-928..FR-933, spec 052 FR-980, FR-982). Pure: the manifest, the
// atlas facts and the Commons metadata come in, closed errors come out. Direct uploads accept only public domain (`PD`), `CC0` and
// the author's own work dedicated to CC0; built-in catalogue entries may also carry plain CC BY or CC BY-SA, credited on the public
// credits page. What cannot be told apart is refused.
import type { FlagsDescriptor } from './package-types';
import type { Result } from './types';

/** The one cell size of an uploaded atlas (spec 050 format, spec 052 FR-978). */
export const FLAG_CELL = { width: 64, height: 42 } as const;

export const ATTRIBUTION_FLAG_LICENCES = [
  'CC-BY-1.0',
  'CC-BY-2.0',
  'CC-BY-2.5',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'CC-BY-SA-1.0',
  'CC-BY-SA-2.0',
  'CC-BY-SA-2.5',
  'CC-BY-SA-3.0',
  'CC-BY-SA-4.0',
] as const;
export type AttributionFlagLicence = (typeof ATTRIBUTION_FLAG_LICENCES)[number];
export type FlagLicence = 'PD' | 'CC0' | AttributionFlagLicence;
export const FLAG_LICENCES: readonly FlagLicence[] = ['PD', 'CC0', ...ATTRIBUTION_FLAG_LICENCES];
export const FLAG_LICENCE_URLS: Readonly<Record<AttributionFlagLicence, string>> = {
  'CC-BY-1.0': 'https://creativecommons.org/licenses/by/1.0/',
  'CC-BY-2.0': 'https://creativecommons.org/licenses/by/2.0/',
  'CC-BY-2.5': 'https://creativecommons.org/licenses/by/2.5/',
  'CC-BY-3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-SA-1.0': 'https://creativecommons.org/licenses/by-sa/1.0/',
  'CC-BY-SA-2.0': 'https://creativecommons.org/licenses/by-sa/2.0/',
  'CC-BY-SA-2.5': 'https://creativecommons.org/licenses/by-sa/2.5/',
  'CC-BY-SA-3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  'CC-BY-SA-4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
};
export const isFlagLicence = (value: unknown): value is FlagLicence =>
  typeof value === 'string' && (FLAG_LICENCES as readonly string[]).includes(value);
export const isAttributionFlagLicence = (licence: FlagLicence): licence is AttributionFlagLicence => licence.startsWith('CC-BY');
export const FLAG_ORIGINS = ['catalogue', 'wikimedia-commons', 'external-url', 'own-work'] as const;
export type FlagOrigin = (typeof FLAG_ORIGINS)[number];

export interface FlagProvenanceEntry {
  readonly slot: number;
  readonly origin: FlagOrigin;
  readonly licence: FlagLicence;
  readonly cellSha256: string;
  readonly licenceUrl?: string;
  readonly sourceUrl?: string;
  readonly author?: string;
  /** `wikimedia-commons` only (spec 052 FR-979): the SHA-1 of the original file the author picked. */
  readonly sourceSha1?: string;
}

/** The sibling file of an atlas (`provenance.json`): the atlas it describes and one entry per slot. */
export interface FlagProvenance {
  readonly atlasSha256: string;
  readonly flags: readonly FlagProvenanceEntry[];
}

export type FlagLicenceRefusal =
  | { kind: 'forbidden-flag-licence'; marker: string; licence: string }
  | { kind: 'unverified-flag-licence' };

export type FlagProvenanceError =
  | { kind: 'invalid-provenance'; slot?: number }
  | { kind: 'provenance-atlas-mismatch' }
  | { kind: 'provenance-cell-mismatch'; slot: number }
  | { kind: 'unknown-catalogue-flag'; slot: number }
  | (FlagLicenceRefusal & { slot: number });

export const FLAG_PROVENANCE_KINDS: readonly FlagProvenanceError['kind'][] = [
  'invalid-provenance',
  'provenance-atlas-mismatch',
  'provenance-cell-mismatch',
  'unknown-catalogue-flag',
  'forbidden-flag-licence',
  'unverified-flag-licence',
];

// The markers of a licence that is not PD or CC0, most specific first. They match a text whose `-` and `_` were turned into spaces.
const MARKERS: readonly (readonly [string, RegExp])[] = [
  ['cc-by-nc', /\bcc ?by(?: sa| nd)? ?nc|non ?commercial/],
  ['cc-by-nd', /\bcc ?by(?: nc)? ?nd|no ?deriv/],
  ['cc-by-sa', /\bcc ?by ?sa/],
  ['cc-sa', /\bcc ?sa/],
  ['cc-by', /\bcc ?by/],
  ['gfdl', /gfdl|gnu free doc/],
  ['gpl', /\b[al]?gpl(?: ?v?\d[\d.]*)?\b|general public licen/],
  ['ogl', /\bk?ogl(?: ?v?\d[\d.]*)?\b|open government licen/],
  ['free-art', /free art|\bfal\b/],
  ['share-alike', /share ?alike/],
  ['attribution', /attribution/],
  ['copyrighted', /copyrighted|all rights reserved/],
  ['fair-use', /fair use/],
  ['non-free', /non ?free/],
];

// Characters that show nothing (soft hyphen, zero width, joiners, direction marks, variation selectors).
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * The first forbidden-licence marker a licence name, category or template carries, or undefined. Read as it looks: compatibility
 * forms (full width letters and the like) are folded and invisible characters dropped first.
 */
export function forbiddenLicenceMarker(text: string): string | undefined {
  const plain = text.normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/[\s_\u2010-\u2015-]+/g, ' ');
  return MARKERS.find(([, pattern]) => pattern.test(plain))?.[0];
}

const MAX_URL = 2048;
const MAX_AUTHOR = 200;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SHA1_HEX = /^[0-9a-f]{40}$/;
const CONTROL = /[\p{Cc}\p{Cs}]/u;
// The hosts whose files only the Commons check may vouch for, with every subdomain.
const WIKIMEDIA_HOST = /(?:^|\.)(?:wikimedia|wikipedia)\.org$/;
// `https`, no user info, a public-looking host name (a dot and a letter top level: no IP address, no bare name).
const HTTPS_URL = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59}))(?::\d{1,5})?(?:[/?#][^\s\\<>"]*)?$/i;

/** The host of a well-formed public `https` URL (lower case), or undefined. */
function httpsHost(url: unknown): string | undefined {
  if (typeof url !== 'string' || url.length > MAX_URL || CONTROL.test(url)) return undefined;
  return HTTPS_URL.exec(url)?.[1]?.toLowerCase();
}

/**
 * The file title (`File:...`) of a Commons file page address, or undefined: only `https://commons.wikimedia.org/wiki/File:...`
 * with no query or fragment. The title is one title: nothing that could name a second one (`|`) or a section passes.
 */
export function commonsFileTitle(url: unknown): string | undefined {
  if (typeof url !== 'string' || url.length > MAX_URL) return undefined;
  const path = /^https:\/\/commons\.wikimedia\.org\/wiki\/([^?#]+)$/.exec(url)?.[1];
  if (path === undefined) return undefined;
  let title: string;
  try {
    title = decodeURIComponent(path).replace(/_/g, ' ');
  } catch {
    return undefined;
  }
  if (!title.startsWith('File:') || title.length > 255 || title !== title.trim() || title.length === 'File:'.length) return undefined;
  return /[|#<>[\]{}\\]/.test(title) || CONTROL.test(title) ? undefined : title;
}

/** The licences of the Commons summary field that are eligible, by their lower-case text. */
const COMMONS_ELIGIBLE: Readonly<Record<string, FlagLicence>> = { 'public domain': 'PD', cc0: 'CC0', 'cc0 1.0': 'CC0' };

/**
 * The hardened Commons check (spec 051 FR-933): every category and template of the file page first (a drawing under `CC BY-SA` can
 * carry a `PD-old` template for the historic design, and its summary then says public domain), then the summary licence.
 * A page with no category and no template was not read whole, so it is unverified.
 */
export function checkCommonsLicence(licence: string | undefined, tags: readonly string[]): FlagLicenceRefusal | undefined {
  for (const tag of tags) {
    const marker = forbiddenLicenceMarker(tag);
    if (marker !== undefined) return { kind: 'forbidden-flag-licence', marker, licence: tag.slice(0, 60) };
  }
  if (licence === undefined || licence.trim() === '' || tags.length === 0) return { kind: 'unverified-flag-licence' };
  const name = licence.trim().toLowerCase();
  if (Object.hasOwn(COMMONS_ELIGIBLE, name)) return undefined;
  return { kind: 'forbidden-flag-licence', marker: forbiddenLicenceMarker(licence) ?? 'unknown', licence: licence.slice(0, 60) };
}

/** The RGBA bytes of one slot of a decoded atlas (`atlasWidth` pixels wide), row by row: what `cellSha256` is taken over. */
export function flagCellBytes(rgba: Uint8Array, atlasWidth: number, descriptor: FlagsDescriptor, slot: number): Uint8Array {
  const { width, height, columns } = descriptor;
  const out = new Uint8Array(width * height * 4);
  const left = (slot % columns) * width;
  const top = Math.floor(slot / columns) * height;
  for (let y = 0; y < height; y++) {
    const from = ((top + y) * atlasWidth + left) * 4;
    out.set(rgba.subarray(from, from + width * 4), y * width * 4);
  }
  return out;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const onlyKeys = (o: object, allowed: readonly string[]): boolean => Object.keys(o).every((key) => allowed.includes(key));
const ENTRY_KEYS = ['slot', 'origin', 'licence', 'licenceUrl', 'sourceUrl', 'author', 'cellSha256', 'sourceSha1'];

/** What the manifest is checked against: the atlas the package declares, the digest of each of its slots, and the catalogue. */
export interface FlagAtlasFacts {
  readonly descriptor: FlagsDescriptor;
  /** `cellSha256[slot]`, for every slot `0 .. count - 1`. */
  readonly cellSha256: readonly string[];
  /** Whether the built-in catalogues hold a flag with these cell bytes under this licence. */
  readonly isCatalogueFlag: (cellSha256: string, licence: FlagLicence) => boolean;
}

/** The declared licence of an entry: a known `FlagLicence`, else why it is refused (absent is unverified, another is forbidden). */
function declaredLicence(value: unknown): { licence: FlagLicence } | { refusal: FlagLicenceRefusal } {
  if (isFlagLicence(value)) return { licence: value };
  if (typeof value !== 'string' || value.trim() === '') return { refusal: { kind: 'unverified-flag-licence' } };
  return { refusal: { kind: 'forbidden-flag-licence', marker: forbiddenLicenceMarker(value) ?? 'unknown', licence: value.slice(0, 60) } };
}

/** One entry whose slot is known. Errors name the slot. */
function checkEntry(raw: Record<string, unknown>, slot: number, atlas: FlagAtlasFacts): { entry: FlagProvenanceEntry } | { error: FlagProvenanceError } {
  const invalid = { error: { kind: 'invalid-provenance' as const, slot } };
  const own = (key: string): unknown => (Object.hasOwn(raw, key) ? raw[key] : undefined);
  if (!onlyKeys(raw, ENTRY_KEYS)) return invalid;
  const origin = FLAG_ORIGINS.find((o) => o === own('origin'));
  if (origin === undefined) return invalid;
  const declared = declaredLicence(own('licence'));
  if ('refusal' in declared) return { error: { ...declared.refusal, slot } };
  const { licence } = declared;
  const attribution = isAttributionFlagLicence(licence);
  // CC BY/BY-SA entries are accepted only from the built-in catalogue: direct uploads stay PD/CC0 (spec 051 FR-932, 052).
  if (attribution && origin !== 'catalogue') {
    const marker = forbiddenLicenceMarker(licence) ?? 'unknown';
    return { error: { kind: 'forbidden-flag-licence', slot, marker: marker.slice(0, 40), licence: licence.slice(0, 60) } };
  }

  const licenceUrl = own('licenceUrl');
  if (attribution) {
    if (licenceUrl !== FLAG_LICENCE_URLS[licence]) return invalid;
  } else if (licenceUrl !== undefined && !(licenceUrl === '' && licence === 'PD')) {
    if (httpsHost(licenceUrl) === undefined) return invalid;
    // A licence deed of another licence next to `PD` or `CC0`: the claim is ambiguous.
    if (/creativecommons\.org\/licenses\//i.test(licenceUrl as string)) {
      return { error: { kind: 'forbidden-flag-licence', slot, marker: 'cc-by', licence: (licenceUrl as string).slice(0, 60) } };
    }
  } else if (licence === 'CC0') return invalid;

  const author = own('author');
  if (author !== undefined && (typeof author !== 'string' || author.length < 1 || author.length > MAX_AUTHOR || CONTROL.test(author) || author.trim() === '')) return invalid;
  if (attribution && author === undefined) return invalid;

  const sourceUrl = own('sourceUrl');
  const sourceSha1 = own('sourceSha1');
  if ((origin === 'wikimedia-commons') !== (sourceSha1 !== undefined)) return invalid;
  switch (origin) {
    case 'catalogue':
      if (sourceUrl !== undefined && httpsHost(sourceUrl) === undefined) return invalid;
      if (attribution && commonsFileTitle(sourceUrl) === undefined) return invalid;
      break;
    case 'wikimedia-commons':
      if (commonsFileTitle(sourceUrl) === undefined || typeof sourceSha1 !== 'string' || !SHA1_HEX.test(sourceSha1)) return invalid;
      break;
    case 'external-url': {
      const host = httpsHost(sourceUrl);
      // A Wikimedia or Wikipedia address declared as an outside source would skip the Commons check: a Wikipedia page almost
      // always shows a Commons file.
      if (host === undefined || WIKIMEDIA_HOST.test(host)) return invalid;
      break;
    }
    case 'own-work':
      if ((sourceUrl !== undefined && sourceUrl !== 'own-work') || licence !== 'CC0' || author === undefined) return invalid;
      break;
  }

  const cellSha256 = own('cellSha256');
  if (typeof cellSha256 !== 'string' || !SHA256_HEX.test(cellSha256)) return invalid;
  if (cellSha256 !== atlas.cellSha256[slot]) return { error: { kind: 'provenance-cell-mismatch', slot } };
  if (origin === 'catalogue' && !atlas.isCatalogueFlag(cellSha256, licence)) return { error: { kind: 'unknown-catalogue-flag', slot } };
  return {
    entry: {
      slot,
      origin,
      licence,
      cellSha256,
      ...(typeof licenceUrl === 'string' && licenceUrl !== '' ? { licenceUrl } : {}),
      ...(typeof sourceUrl === 'string' && sourceUrl !== 'own-work' ? { sourceUrl } : {}),
      ...(typeof author === 'string' ? { author } : {}),
      ...(typeof sourceSha1 === 'string' ? { sourceSha1 } : {}),
    },
  };
}

/**
 * FR-928..FR-932: the manifest of an atlas. Exactly one entry per slot, bound to the atlas and cell digests. Every failing slot is
 * reported, in slot order. On success `value` holds the entries in slot order, with known fields only.
 */
export function checkFlagProvenance(manifest: unknown, atlas: FlagAtlasFacts): Result<FlagProvenance, FlagProvenanceError> {
  const fail = (errors: FlagProvenanceError[]): { ok: false; errors: FlagProvenanceError[] } => ({ ok: false, errors });
  if (!isObject(manifest) || !onlyKeys(manifest, ['atlasSha256', 'flags'])) return fail([{ kind: 'invalid-provenance' }]);
  const atlasSha256 = Object.hasOwn(manifest, 'atlasSha256') ? manifest.atlasSha256 : undefined;
  const list = Object.hasOwn(manifest, 'flags') ? manifest.flags : undefined;
  const { count } = atlas.descriptor;
  if (typeof atlasSha256 !== 'string' || !Array.isArray(list) || list.length > count) return fail([{ kind: 'invalid-provenance' }]);
  if (atlasSha256 !== atlas.descriptor.sha256) return fail([{ kind: 'provenance-atlas-mismatch' }]);

  const bySlot = new Map<number, Record<string, unknown>>();
  const errors: FlagProvenanceError[] = [];
  for (const raw of list as unknown[]) {
    const slot: unknown = isObject(raw) && Object.hasOwn(raw, 'slot') ? raw.slot : undefined;
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= count) errors.push({ kind: 'invalid-provenance' });
    else if (bySlot.has(slot)) errors.push({ kind: 'invalid-provenance', slot });
    else bySlot.set(slot, raw as Record<string, unknown>);
  }
  const entries: FlagProvenanceEntry[] = [];
  for (let slot = 0; slot < count; slot++) {
    const raw = bySlot.get(slot);
    if (raw === undefined) {
      errors.push({ kind: 'invalid-provenance', slot });
      continue;
    }
    const checked = checkEntry(raw, slot, atlas);
    if ('error' in checked) errors.push(checked.error);
    else entries.push(checked.entry);
  }
  return errors.length > 0 ? fail(errors) : { ok: true, value: { atlasSha256, flags: entries } };
}

/** The most items an error reply lists. */
const MAX_ITEMS = 64;

/** A name as part of an item: lower-case letters and digits joined by `-`, at most 30 characters. */
const slugOf = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-+|-+$/g, '') || 'unknown';

/**
 * The closed items of an `invalid-package` reply for these errors: each kind once, then one `flag-<slot>-<detail>` per failing slot.
 * The detail says which licence: the matched marker, or for one with none its name, reduced to `a-z 0-9 -`.
 */
export function flagErrorItems(errors: readonly FlagProvenanceError[]): string[] {
  const items: string[] = FLAG_PROVENANCE_KINDS.filter((kind) => errors.some((e) => e.kind === kind));
  for (const error of errors) {
    if (!('slot' in error) || error.slot === undefined) continue;
    const detail =
      error.kind === 'forbidden-flag-licence'
        ? error.marker === 'unknown'
          ? slugOf(error.licence)
          : error.marker
        : error.kind === 'unverified-flag-licence'
          ? 'unverified'
          : error.kind === 'provenance-cell-mismatch'
            ? 'cell'
            : error.kind === 'unknown-catalogue-flag'
              ? 'catalogue'
              : 'provenance';
    items.push(`flag-${error.slot}-${detail}`);
  }
  return items.slice(0, MAX_ITEMS);
}
