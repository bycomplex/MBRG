// The pure auth core (spec 048 plan "Files": FR-817, FR-819, FR-820, FR-823, FR-824). Token texts from given bytes, the PKCE
// S256 challenge, the authorisation address, return-to validation, cookie header text, session expiry arithmetic, the admin
// check and the display-name cleanup. Nothing here reads a clock, a random source or the environment: instants, bytes and the
// hash function are parameters (the shell draws the bytes through `secret.ts` and passes `sha256` from `node:crypto`).

import { NAME_MAX, readName } from '@mbrg/protocol';

export const SESSION_COOKIE = 'mbrg_session';
export const PENDING_COOKIE = 'mbrg_pending';
/** How long a pending sign-in (its state, verifier and browser cookie) lasts (FR-819). */
export const PENDING_SECONDS = 600;
export const PENDING_MS = PENDING_SECONDS * 1000;
export const DAY_MS = 86_400_000;
/** The bytes of a state, a PKCE verifier, a browser binding and a session token: 256 bits each (FR-819, the Session definition). */
export const TOKEN_BYTES = 32;
/** The name a player gets when neither the display name nor the username leaves a usable one. */
export const FALLBACK_NAME = 'Jugador';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Base64url (RFC 4648 section 5) without padding. */
export function base64url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += ALPHABET[c & 63];
  }
  return out;
}

const TOKEN_TEXT = /^[A-Za-z0-9_-]{43}$/;

/** Whether a value is a token text: exactly 43 base64url characters (the form of 32 bytes). */
export const isTokenText = (value: unknown): value is string => typeof value === 'string' && TOKEN_TEXT.test(value);

/** The text of 32 given bytes: 43 base64url characters. A state, a verifier, a binding and a session token are all this form. */
export function tokenText(bytes: Uint8Array): string {
  if (bytes.length !== TOKEN_BYTES) throw new RangeError(`a token is ${TOKEN_BYTES} bytes`);
  return base64url(bytes);
}

/** The PKCE S256 challenge of a verifier (RFC 7636 section 4.2): base64url of the SHA-256 of its ASCII text. */
export const pkceChallenge = (verifier: string, sha256: (ascii: string) => Uint8Array): string => base64url(sha256(verifier));

const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';

export interface AuthorizeRequest {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly challenge: string;
}

/** The address of Discord's authorisation page: the `identify` scope only, the state and the S256 challenge (FR-819). */
export function authorizeUrl(request: AuthorizeRequest): string {
  const pairs: [string, string][] = [
    ['response_type', 'code'],
    ['client_id', request.clientId],
    ['scope', 'identify'],
    ['state', request.state],
    ['redirect_uri', request.redirectUri],
    ['code_challenge', request.challenge],
    ['code_challenge_method', 'S256'],
  ];
  return `${AUTHORIZE_URL}?${pairs.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`;
}

/** At most this many characters (a header value, and a bound on what is stored). */
const RETURN_MAX = 512;
/** A path of the viewer: `/`, then printable ASCII only (no space, no control character, no backslash), and not `//` first. */
const RETURN_PATH = /^\/(?![/\\])[\x21-\x5b\x5d-\x7e]*$/;

/**
 * The page a sign-in returns to (FR-820): the text when it is a path of the viewer's own origin, otherwise `/`. A path cannot
 * name another host (`//host`, a backslash, a scheme), carry a control character (no header injection) or be long.
 */
export function returnPath(raw: string | undefined): string {
  if (raw === undefined || raw.length > RETURN_MAX) return '/';
  return RETURN_PATH.test(raw) ? raw : '/';
}

/** The address the browser is sent back to: the viewer origin and the path, with `signin=<code>` before any fragment (FR-821). */
export function viewerTarget(viewerOrigin: string, path: string, failure?: string): string {
  if (failure === undefined) return `${viewerOrigin}${path}`;
  const hash = path.indexOf('#');
  const before = hash < 0 ? path : path.slice(0, hash);
  const after = hash < 0 ? '' : path.slice(hash);
  return `${viewerOrigin}${before}${before.includes('?') ? '&' : '?'}signin=${failure}${after}`;
}

export interface CookieScope {
  /** The path the cookie is scoped to (the server's path, FR-823). */
  readonly path: string;
  readonly secure: boolean;
}

const COOKIE_PATH = /^\/[A-Za-z0-9/_~.-]*$/;

/** Secure unless the viewer is served over plain HTTP (local development). */
export const cookieSecure = (viewerOrigin: string): boolean => viewerOrigin.startsWith('https://');

const cookieText = (name: string, value: string, scope: CookieScope, maxAge: number): string => {
  if (!COOKIE_PATH.test(scope.path)) throw new RangeError('a cookie path is a plain path');
  return `${name}=${value}; Path=${scope.path}; Max-Age=${maxAge}; HttpOnly;${scope.secure ? ' Secure;' : ''} SameSite=Lax`;
};

/** A `Set-Cookie` value (FR-823): HttpOnly, SameSite=Lax, Secure when asked, scoped to the path, expiring after `maxAgeSeconds`. */
export function setCookie(name: string, value: string, scope: CookieScope, maxAgeSeconds: number): string {
  if (!isTokenText(value)) throw new RangeError('a cookie value is a token text');
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 0) throw new RangeError('Max-Age is a whole number of seconds');
  return cookieText(name, value, scope, maxAgeSeconds);
}

/** A `Set-Cookie` value that clears the cookie of the same name and path. */
export const clearCookie = (name: string, scope: CookieScope): string => cookieText(name, '', scope, 0);

/**
 * The value of one cookie of a `Cookie` header, or undefined when the name is absent, repeated (which one a browser meant is
 * unknown: cookies of two paths can both be sent) or its value is not a token text.
 */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  if (header === undefined || header.length === 0) return undefined;
  let found: string | undefined;
  let count = 0;
  for (const part of header.split(';')) {
    const pair = part.trim();
    const equals = pair.indexOf('=');
    if (equals < 0 || pair.slice(0, equals) !== name) continue;
    count += 1;
    found = pair.slice(equals + 1);
  }
  return count === 1 && isTokenText(found) ? found : undefined;
}

const checkInstant = (value: number): void => {
  if (!Number.isFinite(value)) throw new RangeError('the instant is a finite number of milliseconds');
};

/** The instant a session issued at `nowMs` expires (FR-824): `days` (1 to 90) later; never extended by use. */
export function sessionExpiry(nowMs: number, days: number): number {
  checkInstant(nowMs);
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new RangeError('days is a whole number from 1 to 90');
  return nowMs + days * DAY_MS;
}

/** Whether a session (or pending sign-in) with this expiry is live at `nowMs`: strictly before the expiry instant. */
export function isLive(expiresMs: number, nowMs: number): boolean {
  checkInstant(expiresMs);
  checkInstant(nowMs);
  return nowMs < expiresMs;
}

/** The whole seconds left until the expiry, rounded up, never negative: the `Max-Age` of the cookie. */
export function maxAgeSeconds(expiresMs: number, nowMs: number): number {
  checkInstant(expiresMs);
  checkInstant(nowMs);
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

/** Whether a Discord user id is in the operator's admin list (FR-817). */
/**
 * The body of a join as the join reader should see it: a signed-in caller may leave the name out, and then the account's
 * display name is the name (spec 048 FR-829). A body that already has a `name` member, is not a plain object, or comes from a
 * signed-out caller is returned as it is, so every other refusal stays what it was.
 */
export function joinBodyOf(body: unknown, accountName: string | undefined): unknown {
  if (accountName === undefined || typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  if (Object.prototype.hasOwnProperty.call(body, 'name')) return body;
  return { ...body, name: accountName };
}

export const isAdmin = (adminIds: readonly string[], discordId: string): boolean => adminIds.includes(discordId);

const NOT_NAME = /[^\p{L}\p{N} _.-]/gu;

/** One name cleaned like a join name (spec 011 FR-384): NFC, anything outside letters, digits, space, `_`, `-`, `.` becomes a space, spaces collapse, 24 code points at most. */
function cleaned(text: string | null | undefined): string | undefined {
  if (typeof text !== 'string') return undefined;
  const flat = text.slice(0, 512).normalize('NFC').replace(NOT_NAME, ' ').replace(/ {2,}/g, ' ').trim();
  const capped = [...flat].slice(0, NAME_MAX).join('').trim();
  const read = readName(capped);
  return read.ok ? read.name : undefined;
}

/** The name an account shows (Edge cases): the display name, else the username, each cleaned like a join name, else a fixed name. */
export const displayName = (name: string | null | undefined, username: string | null | undefined): string => cleaned(name) ?? cleaned(username) ?? FALLBACK_NAME;

const AVATAR = /^(?:a_)?[0-9a-f]{32}$/;

/** The avatar reference Discord gives (a hash, `a_` first when animated), or null when absent or not that form. */
export const avatarRef = (value: unknown): string | null => (typeof value === 'string' && AVATAR.test(value) ? value : null);
