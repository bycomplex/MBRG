// Spec 048 FR-835..FR-839 (web side): the pure account model: what the header shows, the avatar address, the sign-in link,
// the message of a failed sign-in and the address without its `signin` parameter.
import { describe, expect, it } from 'vitest';
import type { Me } from '@mbrg/protocol';
import { accountStateOf, avatarUrl, signInFailure, signInHref, withoutSignInParam } from '../src/core/account';
import { STRINGS } from '../src/core/strings';

const ID = '123456789012345678';
const ACCOUNT: Me = { signedIn: true, discordId: ID, name: 'Ana', avatar: 'ab'.repeat(16), admin: false };

describe('FR-835 what the header shows', () => {
  it('FR-818 sign-in off shows nothing, whatever /me said', () => {
    expect(accountStateOf(false, ACCOUNT)).toStrictEqual({ state: 'off' });
    expect(accountStateOf(false, undefined)).toStrictEqual({ state: 'off' });
  });

  it('FR-835 signed out, or an answer that never came, shows the sign-in control', () => {
    expect(accountStateOf(true, { signedIn: false })).toStrictEqual({ state: 'out' });
    expect(accountStateOf(true, undefined)).toStrictEqual({ state: 'out' });
  });

  it('FR-835 signed in shows the name and the avatar', () => {
    expect(accountStateOf(true, ACCOUNT)).toStrictEqual({ state: 'in', name: 'Ana', avatar: avatarUrl(ID, 'ab'.repeat(16)), initial: 'A' });
  });

  it('FR-835 an account without avatar shows the initial of its name', () => {
    expect(accountStateOf(true, { ...ACCOUNT, name: 'ébano', avatar: null })).toStrictEqual({ state: 'in', name: 'ébano', avatar: undefined, initial: 'É' });
  });
});

describe('FR-835 the avatar address', () => {
  it('FR-835 is the Discord CDN address of the user id and the hash', () => {
    expect(avatarUrl(ID, 'ab'.repeat(16))).toBe(`https://cdn.discordapp.com/avatars/${ID}/${'ab'.repeat(16)}.png?size=64`);
    expect(avatarUrl(ID, `a_${'cd'.repeat(16)}`)).toBe(`https://cdn.discordapp.com/avatars/${ID}/a_${'cd'.repeat(16)}.png?size=64`);
  });

  it('FR-835 no hash, or a hash or id that is not what the server stores, is no address', () => {
    expect(avatarUrl(ID, null)).toBeUndefined();
    expect(avatarUrl(ID, '../x')).toBeUndefined();
    expect(avatarUrl('12', 'ab'.repeat(16))).toBeUndefined();
  });
});

describe('FR-819 the sign-in link', () => {
  it('FR-819 is the start route with the page to come back to, as one encoded value', () => {
    expect(signInHref('https://mbrg.test/api', '/?match=AbCdEfGh01234567')).toBe('https://mbrg.test/api/auth/start?return=%2F%3Fmatch%3DAbCdEfGh01234567');
    expect(signInHref('https://mbrg.test/api/', '/')).toBe('https://mbrg.test/api/auth/start?return=%2F');
  });
});

describe('FR-838 a failed sign-in', () => {
  it('FR-838 each closed code is the same one Spanish message', () => {
    for (const code of ['state', 'denied', 'discord', 'unavailable']) expect(signInFailure(`?signin=${code}`)).toBe(STRINGS.accountSignInFailed);
    expect(STRINGS.accountSignInFailed).not.toBe('');
  });

  it('FR-838 no parameter, an unknown code or a repeated one is no failure', () => {
    expect(signInFailure('')).toBeUndefined();
    expect(signInFailure('?create=1')).toBeUndefined();
    expect(signInFailure('?signin=ok')).toBeUndefined();
    expect(signInFailure('?signin=state&signin=denied')).toBeUndefined();
    expect(signInFailure('?signin=')).toBeUndefined();
  });

  it('FR-838 the address loses the parameter and keeps the rest, in order', () => {
    expect(withoutSignInParam('?create=1&signin=denied')).toBe('?create=1');
    expect(withoutSignInParam('?signin=state&match=AbCdEfGh01234567')).toBe('?match=AbCdEfGh01234567');
    expect(withoutSignInParam('?signin=state')).toBe('');
    expect(withoutSignInParam('?create=1')).toBe('?create=1');
  });
});
