import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, DEFAULT_SESSION_DAYS, SETTING_VARIABLES, SIGN_IN_VARIABLES, readSettings } from '../src/service/settings';
import type { ServerSettings } from '../src/service/settings';

// Spec 048 M1 T1: the account settings. FR-816 and plan PD3 (all four OAuth variables present = sign-in on, all absent = off,
// a partial set stops the start naming the missing ones), FR-817 (admin ids), FR-824 (session days), FR-834 (rate limits).
// A problem names the variable, never its value: every value below is a planted marker that must not appear in a problem.

const OPERATOR = 'PLANTEDoperatorCred0000';
const base = { MBRG_OPERATOR_CREDENTIAL: OPERATOR, MBRG_MAPS: '{"dev":"maps/dev"}' };

const ID = '123456789012345678';
const SECRET = 'PLANTEDsecretValue0123456789abcdef';
const REDIRECT = 'https://factionfall.example.test/api/auth/callback';
const ORIGIN = 'https://factionfall.example.test';
const FULL = {
  MBRG_DISCORD_CLIENT_ID: ID,
  MBRG_DISCORD_CLIENT_SECRET: SECRET,
  MBRG_DISCORD_REDIRECT_URI: REDIRECT,
  MBRG_VIEWER_ORIGIN: ORIGIN,
};

const settingsOf = (patch: Record<string, string>): ServerSettings => {
  const read = readSettings({ ...base, ...patch });
  if (!read.ok) throw new Error(`refused: ${read.problems.join(', ')}`);
  return read.settings;
};

/** The problems of an environment that must be refused; none may echo a value of the patch. */
const problemsOf = (patch: Record<string, string>): readonly string[] => {
  const read = readSettings({ ...base, ...patch });
  expect(read.ok, JSON.stringify(Object.keys(patch))).toBe(false);
  if (read.ok) return [];
  const text = JSON.stringify(read.problems);
  for (const value of Object.values(patch)) if (value.length > 0) expect(text).not.toContain(value);
  expect(text).not.toMatch(/PLANTED|https?:\/\//);
  return read.problems;
};

const without = (name: string): Record<string, string> => Object.fromEntries(Object.entries(FULL).filter(([key]) => key !== name));

describe('FR-816 PD3 sign-in on and off', () => {
  it('all four absent: sign-in is off, with the default session days, no admin and the default limits', () => {
    const s = settingsOf({});
    expect(s.accounts).toStrictEqual({ signIn: undefined, sessionDays: 30, adminIds: [] });
    expect(DEFAULT_SESSION_DAYS).toBe(30);
    expect(s.limits.signIn).toBe(DEFAULT_LIMITS.signIn);
    expect(s.limits.account).toBe(DEFAULT_LIMITS.account);
  });

  it('empty values count as absent (a blank variable of a deployment panel is not a setting)', () => {
    const empty = Object.fromEntries(Object.keys(FULL).map((name) => [name, '']));
    expect(settingsOf(empty).accounts.signIn).toBeUndefined();
  });

  it('all four valid: sign-in is on and keeps the four values, the cookie path comes from the redirect address', () => {
    const s = settingsOf(FULL);
    expect(s.accounts.signIn).toStrictEqual({ clientId: ID, clientSecret: SECRET, redirectUri: REDIRECT, viewerOrigin: ORIGIN, cookiePath: '/api' });
  });

  it('a redirect address without a path prefix scopes the cookie to /', () => {
    const s = settingsOf({ ...FULL, MBRG_DISCORD_REDIRECT_URI: 'https://factionfall.example.test/auth/callback' });
    expect(s.accounts.signIn?.cookiePath).toBe('/');
  });

  it('a deeper prefix is the cookie path as written', () => {
    const s = settingsOf({ ...FULL, MBRG_DISCORD_REDIRECT_URI: 'https://factionfall.example.test/a/b/auth/callback' });
    expect(s.accounts.signIn?.cookiePath).toBe('/a/b');
  });

  it('plain HTTP is accepted on localhost, 127.0.0.1 and [::1], with a port (local development)', () => {
    for (const host of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787', 'localhost']) {
      const s = settingsOf({ ...FULL, MBRG_DISCORD_REDIRECT_URI: `http://${host}/auth/callback`, MBRG_VIEWER_ORIGIN: 'http://localhost:5173' });
      expect(s.accounts.signIn?.redirectUri, host).toBe(`http://${host}/auth/callback`);
    }
  });

  it('PD3 a partial set stops the start and names exactly the missing variables, in variable order', () => {
    const names = [...SIGN_IN_VARIABLES];
    expect(names).toStrictEqual(['MBRG_DISCORD_CLIENT_ID', 'MBRG_DISCORD_CLIENT_SECRET', 'MBRG_DISCORD_REDIRECT_URI', 'MBRG_VIEWER_ORIGIN']);
    for (let mask = 1; mask < 15; mask += 1) {
      const given = names.filter((_, i) => (mask & (1 << i)) !== 0);
      const patch = Object.fromEntries(given.map((name) => [name, FULL[name as keyof typeof FULL]]));
      expect(problemsOf(patch), given.join()).toStrictEqual(names.filter((name) => !given.includes(name)));
    }
  });

  it('a variable set to empty counts as missing when the others are set', () => {
    expect(problemsOf({ ...FULL, MBRG_VIEWER_ORIGIN: '' })).toStrictEqual(['MBRG_VIEWER_ORIGIN']);
  });

  it('an invalid value names its variable only', () => {
    const bad: Record<string, string[]> = {
      MBRG_DISCORD_CLIENT_ID: ['1234', '1234567890123456', '123456789012345678901', 'abc456789012345678', ' 123456789012345678', '123456789012345678\n'],
      MBRG_DISCORD_CLIENT_SECRET: ['short', `${SECRET} with space`, `${SECRET}\n`, 'x'.repeat(257), `${SECRET}é`],
      MBRG_DISCORD_REDIRECT_URI: [
        '/api/auth/callback', // relative
        'http://factionfall.example.test/api/auth/callback', // plain HTTP outside localhost
        'ftp://factionfall.example.test/auth/callback',
        'https://factionfall.example.test/api/auth/callback?x=1', // query
        'https://factionfall.example.test/api/auth/callback#x', // fragment
        'https://user:pw@factionfall.example.test/auth/callback', // user info
        'https://factionfall.example.test/api/auth/callback/', // trailing slash
        'https://factionfall.example.test/api/other', // not the callback route
        'https://factionfall.example.test/', // no route
        'https://factionfall.example.test/api//auth/callback', // empty segment
        'https://FactionFall.example.test/auth/callback', // upper-case host
        'https://factionfall.example.test/%61pi/auth/callback', // percent-encoding
        'https://factionfall.example.test/api/../auth/callback', // dot segment
        'https://factionfall.example.test:0/auth/callback',
        'https://factionfall.example.test:65536/auth/callback',
      ],
      MBRG_VIEWER_ORIGIN: [
        'factionfall.example.test',
        'https://factionfall.example.test/',
        'https://factionfall.example.test/path',
        'https://FactionFall.example.test',
        'ftp://factionfall.example.test',
        'https://factionfall.example.test,https://other.example.test',
        'https://factionfall.example.test:99999',
        'http://factionfall.example.test', // plain HTTP outside localhost
      ],
    };
    for (const [name, values] of Object.entries(bad)) {
      for (const value of values) expect(problemsOf({ ...FULL, [name]: value }), `${name}=${value}`).toStrictEqual([name]);
    }
  });

  it('the same checks apply when the other variables are set to valid values and the invalid one is the only one given', () => {
    // A lone invalid value is both invalid and "partial": the missing variables are named too, in variable order.
    expect(problemsOf({ MBRG_DISCORD_CLIENT_ID: '12' })).toStrictEqual(['MBRG_DISCORD_CLIENT_ID', 'MBRG_DISCORD_CLIENT_SECRET', 'MBRG_DISCORD_REDIRECT_URI', 'MBRG_VIEWER_ORIGIN']);
  });

  it('a variable that is not set while another is does not make the missing ones look valid (each is named once)', () => {
    const problems = problemsOf(without('MBRG_DISCORD_CLIENT_SECRET'));
    expect(problems).toStrictEqual(['MBRG_DISCORD_CLIENT_SECRET']);
  });
});

describe('FR-817 the admin list', () => {
  it('absent or empty: no admin', () => {
    expect(settingsOf({}).accounts.adminIds).toStrictEqual([]);
    expect(settingsOf({ MBRG_ADMIN_IDS: '' }).accounts.adminIds).toStrictEqual([]);
  });

  it('comma-separated Discord ids of 17 to 20 digits, kept in order, a repeat kept once', () => {
    const list = ['12345678901234567', '123456789012345678', '12345678901234567890'];
    expect(settingsOf({ MBRG_ADMIN_IDS: list.join(',') }).accounts.adminIds).toStrictEqual(list);
    expect(settingsOf({ MBRG_ADMIN_IDS: `${list[0]},${list[0]}` }).accounts.adminIds).toStrictEqual([list[0]]);
  });

  it('an invalid entry stops the start naming the variable (even while sign-in is off)', () => {
    for (const value of ['abc', '1234', '123456789012345678,', ',123456789012345678', '123456789012345678, 123456789012345679', '123456789012345678,x', '123456789012345678901', '+123456789012345678']) {
      expect(problemsOf({ MBRG_ADMIN_IDS: value }), value).toStrictEqual(['MBRG_ADMIN_IDS']);
    }
  });
});

describe('FR-824 the session length', () => {
  it('1 to 90 days, default 30', () => {
    expect(settingsOf({ MBRG_SESSION_DAYS: '1' }).accounts.sessionDays).toBe(1);
    expect(settingsOf({ MBRG_SESSION_DAYS: '90' }).accounts.sessionDays).toBe(90);
    expect(settingsOf({ MBRG_SESSION_DAYS: '45' }).accounts.sessionDays).toBe(45);
    expect(settingsOf({}).accounts.sessionDays).toBe(30);
  });

  it('anything else stops the start naming the variable', () => {
    for (const value of ['0', '91', '-1', '30.5', 'abc', '030', '', ' 30', '1e1']) {
      if (value === '') {
        expect(settingsOf({ MBRG_SESSION_DAYS: value }).accounts.sessionDays, 'empty = default').toBe(30);
        continue;
      }
      expect(problemsOf({ MBRG_SESSION_DAYS: value }), value).toStrictEqual(['MBRG_SESSION_DAYS']);
    }
  });
});

describe('FR-834 the account rate limits', () => {
  it('defaults: 20 sign-in starts or returns and 5 deletions per source per minute', () => {
    expect(DEFAULT_LIMITS.signIn).toBe(20);
    expect(DEFAULT_LIMITS.account).toBe(5);
    expect(settingsOf({}).limits).toMatchObject({ signIn: 20, account: 5 });
  });

  it('operator values, whole numbers from 1', () => {
    const s = settingsOf({ MBRG_LIMIT_SIGNIN: '3', MBRG_LIMIT_ACCOUNT: '2' });
    expect(s.limits).toMatchObject({ signIn: 3, account: 2 });
  });

  it('a value that is not a whole number from 1 to 1,000,000 stops the start naming the variable', () => {
    for (const name of ['MBRG_LIMIT_SIGNIN', 'MBRG_LIMIT_ACCOUNT']) {
      for (const value of ['0', '-1', '1.5', 'x', '1000001', '01']) expect(problemsOf({ [name]: value }), `${name}=${value}`).toStrictEqual([name]);
    }
  });
});

describe('the variable list', () => {
  it('names the eight new variables after the older ones, in this order', () => {
    expect(SETTING_VARIABLES.slice(30, 38)).toStrictEqual([
      'MBRG_DISCORD_CLIENT_ID', 'MBRG_DISCORD_CLIENT_SECRET', 'MBRG_DISCORD_REDIRECT_URI', 'MBRG_VIEWER_ORIGIN',
      'MBRG_SESSION_DAYS', 'MBRG_ADMIN_IDS', 'MBRG_LIMIT_SIGNIN', 'MBRG_LIMIT_ACCOUNT',
    ]);
    // Spec 052 appended fourteen more after these eight (server-settings-user-maps.test.ts pins them).
    expect(SETTING_VARIABLES).toHaveLength(52);
  });

  it('NFR-231 the secret is a setting of its own and nothing but the environment can give it', () => {
    expect(SETTING_VARIABLES).toContain('MBRG_DISCORD_CLIENT_SECRET');
    expect(readSettings({ ...base }).ok).toBe(true);
  });
});
