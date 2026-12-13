import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readName } from '@mbrg/protocol';
import {
  DAY_MS,
  PENDING_COOKIE,
  PENDING_SECONDS,
  SESSION_COOKIE,
  authorizeUrl,
  avatarRef,
  base64url,
  clearCookie,
  cookieSecure,
  cookieValue,
  displayName,
  isAdmin,
  isLive,
  isTokenText,
  maxAgeSeconds,
  pkceChallenge,
  returnPath,
  sessionExpiry,
  setCookie,
  tokenText,
  viewerTarget,
} from '../src/core/auth';

// Spec 048 M1 T2: the pure auth core. FR-819 (state and PKCE), FR-820 (return-to), FR-823 (cookie), FR-824 (expiry), FR-817
// (admin) and the display-name cleanup of the Edge cases. Nothing here reads a clock or a random source: they are parameters.

const sha256 = (text: string): Uint8Array => new Uint8Array(createHash('sha256').update(text, 'ascii').digest());

describe('PKCE (RFC 7636 appendix B) and token texts', () => {
  const OCTETS = [116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121];

  it('FR-819 the RFC 7636 appendix B verifier is the base64url of its 32 octets and gives the published S256 challenge', () => {
    const verifier = tokenText(new Uint8Array(OCTETS));
    expect(verifier).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
    expect(pkceChallenge(verifier, sha256)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('base64url has no padding and only the URL-safe alphabet, for every length of bytes', () => {
    expect(base64url(new Uint8Array([]))).toBe('');
    expect(base64url(new Uint8Array([0xfb]))).toBe('-w');
    expect(base64url(new Uint8Array([0xff, 0xfe]))).toBe('__4');
    expect(base64url(new Uint8Array([0, 1, 2]))).toBe('AAEC');
    for (let n = 0; n < 40; n += 1) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 37 + n * 11) & 0xff);
      expect(base64url(bytes), String(n)).toBe(Buffer.from(bytes).toString('base64url'));
    }
  });

  it('a token text is exactly 32 bytes (256 bits), 43 characters; other lengths are a programming error', () => {
    const text = tokenText(new Uint8Array(32).fill(7));
    expect(text).toHaveLength(43);
    expect(isTokenText(text)).toBe(true);
    for (const n of [0, 31, 33, 64]) expect(() => tokenText(new Uint8Array(n)), String(n)).toThrow(RangeError);
  });

  it('isTokenText accepts only 43 base64url characters', () => {
    expect(isTokenText('a'.repeat(43))).toBe(true);
    for (const bad of ['', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}+`, `${'a'.repeat(42)} `, `${'a'.repeat(42)}\n`, undefined, 5, null]) {
      expect(isTokenText(bad), String(bad)).toBe(false);
    }
  });

  it('the authorisation address asks for the identify scope only, with the state and the S256 challenge, every value encoded', () => {
    const url = authorizeUrl({ clientId: '123456789012345678', redirectUri: 'https://x.test/api/auth/callback', state: 'S'.repeat(43), challenge: 'C'.repeat(43) });
    expect(url).toBe(
      `https://discord.com/oauth2/authorize?response_type=code&client_id=123456789012345678&scope=identify&state=${'S'.repeat(43)}` +
        `&redirect_uri=https%3A%2F%2Fx.test%2Fapi%2Fauth%2Fcallback&code_challenge=${'C'.repeat(43)}&code_challenge_method=S256`,
    );
    expect(new URL(url).searchParams.get('scope')).toBe('identify');
  });
});

describe('FR-820 return-to: a path of the viewer, nothing else', () => {
  it('accepts a path with query and fragment', () => {
    for (const ok of ['/', '/crear', '/partida/abc', '/p?x=1&y=2', '/p?x=1#h', '/a%2Fb', '/a/b/c.html', '/%2f%2fevil.com']) expect(returnPath(ok), ok).toBe(ok);
  });

  it('every other text falls back to /', () => {
    const bad: (string | undefined)[] = [
      undefined,
      '',
      'crear',
      'https://evil.example/',
      'http://evil.example',
      '//evil.example',
      '//evil.example/x',
      '/\\evil.example',
      '\\\\evil.example',
      '\\/evil.example',
      '/a\\b',
      'javascript:alert(1)',
      ' /x',
      '/x y',
      '/x\ty',
      '/x\ny',
      '/x\r\nSet-Cookie: a=b',
      '/x\u0000y',
      '/x\u007fy',
      '/ñ',
      '/ ',
      `/${'a'.repeat(512)}`,
    ];
    for (const raw of bad) expect(returnPath(raw), JSON.stringify(raw)).toBe('/');
  });

  it('a path of exactly 512 characters is accepted, one more is not', () => {
    const edge = `/${'a'.repeat(511)}`;
    expect(returnPath(edge)).toBe(edge);
    expect(returnPath(`${edge}a`)).toBe('/');
  });

  it('the address back to the viewer is its origin plus the path, with the failure code before any fragment', () => {
    const origin = 'https://viewer.test';
    expect(viewerTarget(origin, '/crear')).toBe('https://viewer.test/crear');
    expect(viewerTarget(origin, '/crear', 'state')).toBe('https://viewer.test/crear?signin=state');
    expect(viewerTarget(origin, '/x?a=1', 'denied')).toBe('https://viewer.test/x?a=1&signin=denied');
    expect(viewerTarget(origin, '/x?a=1#h', 'denied')).toBe('https://viewer.test/x?a=1&signin=denied#h');
    expect(viewerTarget(origin, '/x#h', 'denied')).toBe('https://viewer.test/x?signin=denied#h');
    expect(new URL(viewerTarget(origin, '/', 'state')).origin).toBe(origin);
  });
});

describe('FR-823 cookies', () => {
  const attrs = { path: '/api', secure: true };

  it('a session cookie is HttpOnly, Secure, SameSite=Lax, scoped to the server path and expires with its session', () => {
    expect(setCookie(SESSION_COOKIE, 'T'.repeat(43), attrs, 2_592_000)).toBe(`mbrg_session=${'T'.repeat(43)}; Path=/api; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
  });

  it('Secure is left out only for a plain-HTTP origin of local development', () => {
    expect(setCookie(SESSION_COOKIE, 'T'.repeat(43), { path: '/', secure: false }, 60)).toBe(`mbrg_session=${'T'.repeat(43)}; Path=/; Max-Age=60; HttpOnly; SameSite=Lax`);
    expect(cookieSecure('https://viewer.test')).toBe(true);
    expect(cookieSecure('http://localhost:5173')).toBe(false);
    expect(cookieSecure('http://127.0.0.1:5173')).toBe(false);
  });

  it('the pending sign-in cookie lasts the 10 minutes of the state', () => {
    expect(PENDING_SECONDS).toBe(600);
    expect(PENDING_COOKIE).toBe('mbrg_pending');
    expect(setCookie(PENDING_COOKIE, 'P'.repeat(43), attrs, PENDING_SECONDS)).toContain('Max-Age=600');
  });

  it('clearing a cookie writes the same name and path with an empty value and Max-Age=0', () => {
    expect(clearCookie(SESSION_COOKIE, attrs)).toBe('mbrg_session=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
  });

  it('a cookie is written only with a token text value and a whole, non-negative Max-Age', () => {
    expect(() => setCookie(SESSION_COOKIE, 'a;b', attrs, 10)).toThrow(RangeError);
    expect(() => setCookie(SESSION_COOKIE, 'a'.repeat(43), attrs, -1)).toThrow(RangeError);
    expect(() => setCookie(SESSION_COOKIE, 'a'.repeat(43), attrs, 1.5)).toThrow(RangeError);
    expect(() => setCookie(SESSION_COOKIE, 'a'.repeat(43), { path: '/a;b', secure: true }, 1)).toThrow(RangeError);
  });

  it('reads one cookie by name from the Cookie header', () => {
    const t = 'k'.repeat(43);
    expect(cookieValue(`mbrg_session=${t}`, SESSION_COOKIE)).toBe(t);
    expect(cookieValue(`a=1; mbrg_session=${t}; b=2`, SESSION_COOKIE)).toBe(t);
    expect(cookieValue(`a=1;mbrg_session=${t}`, SESSION_COOKIE)).toBe(t);
    expect(cookieValue(`mbrg_pending=${'p'.repeat(43)}; mbrg_session=${t}`, PENDING_COOKIE)).toBe('p'.repeat(43));
  });

  it('an absent header or name, a malformed value or a repeated name reads as no cookie', () => {
    const t = 'k'.repeat(43);
    expect(cookieValue(undefined, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue('', SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`other=${t}`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`xmbrg_session=${t}`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`mbrg_session=${t}x`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`mbrg_session=${t.slice(1)}`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`mbrg_session="${t}"`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`mbrg_session=${t}; mbrg_session=${'z'.repeat(43)}`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(`mbrg_session=${t}; mbrg_session=${t}`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue('mbrg_session', SESSION_COOKIE)).toBeUndefined();
  });
});

describe('FR-824 session expiry', () => {
  const NOW = 1_700_000_000_000;

  it('a session expires the given days after its issue', () => {
    expect(DAY_MS).toBe(86_400_000);
    expect(sessionExpiry(NOW, 30)).toBe(NOW + 30 * 86_400_000);
    expect(sessionExpiry(NOW, 1)).toBe(NOW + 86_400_000);
    expect(sessionExpiry(NOW, 90)).toBe(NOW + 90 * 86_400_000);
  });

  it('a session is live strictly before its expiry instant, and not from that instant on', () => {
    const expires = sessionExpiry(NOW, 30);
    expect(isLive(expires, expires - 1)).toBe(true);
    expect(isLive(expires, expires)).toBe(false);
    expect(isLive(expires, expires + 1)).toBe(false);
    expect(isLive(expires, NOW)).toBe(true);
  });

  it('Max-Age is the whole seconds left, rounded up, never negative', () => {
    expect(maxAgeSeconds(NOW + 30 * 86_400_000, NOW)).toBe(2_592_000);
    expect(maxAgeSeconds(NOW + 1, NOW)).toBe(1);
    expect(maxAgeSeconds(NOW + 1_000, NOW)).toBe(1);
    expect(maxAgeSeconds(NOW + 1_001, NOW)).toBe(2);
    expect(maxAgeSeconds(NOW, NOW)).toBe(0);
    expect(maxAgeSeconds(NOW - 5, NOW)).toBe(0);
  });

  it('a clock or a length that is not a finite number, or days outside 1 to 90, is a programming error', () => {
    expect(() => sessionExpiry(Number.NaN, 30)).toThrow(RangeError);
    expect(() => sessionExpiry(NOW, 0)).toThrow(RangeError);
    expect(() => sessionExpiry(NOW, 91)).toThrow(RangeError);
    expect(() => sessionExpiry(NOW, 1.5)).toThrow(RangeError);
    expect(() => isLive(Number.NaN, NOW)).toThrow(RangeError);
  });
});

describe('FR-817 admins', () => {
  it('an account is an admin when its Discord id is in the list', () => {
    expect(isAdmin(['111111111111111111', '222222222222222222'], '222222222222222222')).toBe(true);
    expect(isAdmin(['111111111111111111'], '222222222222222222')).toBe(false);
    expect(isAdmin([], '222222222222222222')).toBe(false);
    expect(isAdmin(['111111111111111111'], '11111111111111111')).toBe(false);
  });
});

describe('the display name and the avatar reference', () => {
  it('a plain name is kept', () => {
    expect(displayName('Ana García', 'ana')).toBe('Ana García');
  });

  it('is cleaned like a join name: symbols out, spaces collapsed, at most 24 code points', () => {
    expect(displayName('Ana 🔥 García', 'ana')).toBe('Ana García');
    expect(displayName('  Ana   García  ', 'ana')).toBe('Ana García');
    expect(displayName('Ana🔥', 'ana')).toBe('Ana');
    expect(displayName('a'.repeat(40), 'ana')).toBe('a'.repeat(24));
    expect(displayName(`${'a'.repeat(23)}  b`, 'ana')).toBe('a'.repeat(23));
    expect(displayName('José', 'jose')).toBe('José');
    expect(displayName('José', 'jose')).toBe('José');
    expect(displayName('<b>Ana</b>', 'ana')).toBe('b Ana b');
    expect(displayName('Ana\nGarcía', 'ana')).toBe('Ana García');
  });

  it('a missing or empty name falls back to the username, then to a fixed name', () => {
    expect(displayName(null, 'ana_99')).toBe('ana_99');
    expect(displayName('🔥🔥', 'ana_99')).toBe('ana_99');
    expect(displayName('', 'ana_99')).toBe('ana_99');
    expect(displayName(null, '🔥')).toBe('Jugador');
    expect(displayName(null, '')).toBe('Jugador');
  });

  it('whatever comes out is a valid join name', () => {
    for (const raw of ['Ana 🔥', '𝕬𝖓𝖆', 'x'.repeat(300), '\u0000', 'a​b', '  ', 'Ünï cödé', 'ｆｕｌｌ ｗｉｄｔｈ']) {
      expect(readName(displayName(raw, 'fallback')).ok, JSON.stringify(raw)).toBe(true);
    }
  });

  it('an avatar reference is the Discord hash (32 hex digits, `a_` first when animated), else none', () => {
    const hash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    expect(avatarRef(hash)).toBe(hash);
    expect(avatarRef(`a_${hash}`)).toBe(`a_${hash}`);
    for (const bad of [null, undefined, '', 'x', hash.toUpperCase(), `${hash}0`, hash.slice(1), `../${hash}`, `${hash}.png`, 5]) expect(avatarRef(bad), String(bad)).toBeNull();
  });
});
