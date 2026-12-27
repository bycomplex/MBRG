// Spec 052 FR-979, FR-980: provenance of a flag file uploaded by the user. "I made it" is own-work CC0 with the account
// as author; "from a website" is external-url PD with an https link and the free-use declaration. Wikimedia and
// Wikipedia links are a closed case routed to the Commons search (the browser never fetches arbitrary websites).
import { commonsFileTitle } from '@mbrg/shared';
import { checkFlagProvenanceFields, type FlagProvenanceFields } from './flag-provenance-fields';

export type OwnFileFlagSource =
  | { readonly kind: 'own-work'; readonly author: string }
  | { readonly kind: 'web'; readonly url: string; readonly freeUse: boolean };

export type OwnFileFlagErrorKind = 'own-flag-invalid-author' | 'own-flag-invalid-url' | 'own-flag-not-free' | 'own-flag-commons-link';

export interface OwnFileFlagError {
  readonly kind: OwnFileFlagErrorKind;
  readonly url?: string;
  readonly title?: string;
}

export type OwnFileFlagResult =
  | { readonly ok: true; readonly value: FlagProvenanceFields }
  | { readonly ok: false; readonly errors: readonly OwnFileFlagError[] };

const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const CONTROL = /[\p{Cc}\p{Cs}]/u;
const WIKIMEDIA_HOST = /(?:^|\.)(?:wikimedia|wikipedia)\.org$/;
const fail = (error: OwnFileFlagError): OwnFileFlagResult => ({ ok: false, errors: [error] });
const DUMMY_CELL = '0'.repeat(64);

/** "I made it": own-work, CC0, author = account. */
export function ownWorkFlagProvenance(author: string): OwnFileFlagResult {
  if (typeof author !== 'string') return fail({ kind: 'own-flag-invalid-author' });
  const name = author.trim();
  if (name.length < 1 || name.length > 200 || CONTROL.test(name)) return fail({ kind: 'own-flag-invalid-author' });
  const fields: FlagProvenanceFields = { origin: 'own-work', licence: 'CC0', licenceUrl: CC0_URL, author: name };
  if (!checkFlagProvenanceFields(fields, DUMMY_CELL)) return fail({ kind: 'own-flag-invalid-author' });
  return { ok: true, value: fields };
}

/**
 * "From a website": an https link and the free-use declaration give external-url PD. Wikimedia or Wikipedia links are
 * the closed `own-flag-commons-link` case so the screen can open the Commons search instead.
 */
export function webFlagProvenance(url: string, freeUse: boolean): OwnFileFlagResult {
  if (typeof url !== 'string') return fail({ kind: 'own-flag-invalid-url' });
  const candidate = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return fail({ kind: 'own-flag-invalid-url' });
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '' || !/^https:\/\/[^/]/i.test(candidate)) {
    return fail({ kind: 'own-flag-invalid-url' });
  }
  const host = parsed.hostname.toLowerCase();
  if (WIKIMEDIA_HOST.test(host)) {
    const title = commonsFileTitle(candidate);
    return fail({ kind: 'own-flag-commons-link', url: candidate, ...(title === undefined ? {} : { title }) });
  }
  if (freeUse !== true) return fail({ kind: 'own-flag-not-free' });
  const fields: FlagProvenanceFields = { origin: 'external-url', licence: 'PD', sourceUrl: candidate };
  if (!checkFlagProvenanceFields(fields, DUMMY_CELL)) return fail({ kind: 'own-flag-invalid-url' });
  return { ok: true, value: fields };
}

export function ownFileFlagProvenance(source: OwnFileFlagSource): OwnFileFlagResult {
  return source.kind === 'own-work' ? ownWorkFlagProvenance(source.author) : webFlagProvenance(source.url, source.freeUse);
}
