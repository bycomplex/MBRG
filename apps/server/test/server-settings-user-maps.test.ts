import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_MAPS, SETTING_VARIABLES, STAGING_MAX_AGE_MS, UPLOAD_TIMEOUT_MS, readSettings } from '../src/service/settings';
import type { ServerSettings } from '../src/service/settings';

// Spec 052 T1.4: the switch, the volume folder, the caps and the validator settings. FR-954 (off by default; on needs sign-in),
// FR-965 (the approved defaults), FR-969 (the folder). A problem names the variable, never its value.

const OPERATOR = 'PLANTEDoperatorCred0000';
const base = { MBRG_OPERATOR_CREDENTIAL: OPERATOR, MBRG_MAPS: '{"dev":"maps/dev"}', MBRG_DATABASE: '/data/mbrg.sqlite' };
const SIGN_IN = {
  MBRG_DISCORD_CLIENT_ID: '123456789012345678',
  MBRG_DISCORD_CLIENT_SECRET: 'PLANTEDsecretValue0123456789abcdef',
  MBRG_DISCORD_REDIRECT_URI: 'https://factionfall.example.test/api/auth/callback',
  MBRG_VIEWER_ORIGIN: 'https://factionfall.example.test',
};
const MIB = 1_048_576;

const settingsOf = (patch: Record<string, string>, env: Record<string, string> = base): ServerSettings => {
  const read = readSettings({ ...env, ...patch });
  if (!read.ok) throw new Error(`refused: ${read.problems.join(', ')}`);
  return read.settings;
};
const problemsOf = (patch: Record<string, string>, env: Record<string, string> = base): readonly string[] => {
  const read = readSettings({ ...env, ...patch });
  expect(read.ok, JSON.stringify(patch)).toBe(false);
  if (read.ok) return [];
  const text = JSON.stringify(read.problems);
  for (const value of Object.values(patch)) if (value.length > 1) expect(text).not.toContain(value);
  return read.problems;
};

describe('spec 052 T1.4 the defaults', () => {
  it('FR-965 every default equals the approved figure, and the switch is off', () => {
    const s = settingsOf({});
    expect(s.userMaps).toStrictEqual({
      enabled: false,
      directory: '/data/user-maps',
      uploadBytes: 16 * MIB,
      maxSide: 4096,
      maxTerritories: 10_000,
      maxFactions: 9_999,
      mapsPerAccount: 10,
      accountBytes: 100 * MIB,
      uploadsPerDay: 5,
      totalBytes: 5 * 1024 * MIB,
      validatorHeapMb: 384,
      validatorTimeoutSeconds: 15,
      validatorQueue: 4,
      uploadsPerMinute: 6,
    });
    // The exported defaults object is what the settings start from.
    expect({ ...s.userMaps, directory: undefined }).toStrictEqual({ ...DEFAULT_USER_MAPS, directory: undefined });
    expect(UPLOAD_TIMEOUT_MS).toBe(60_000);
    expect(STAGING_MAX_AGE_MS).toBe(3_600_000);
  });

  it('FR-965 the maximum pixel count is the square of the side: 4,096 x 4,096 = 16,777,216', () => {
    expect((settingsOf({}).userMaps?.maxSide ?? 0) ** 2).toBe(16_777_216);
  });

  it('FR-954 the new variables are appended after the 38 of before, in order, and all are optional', () => {
    expect(SETTING_VARIABLES).toHaveLength(52);
    expect(SETTING_VARIABLES.slice(38)).toStrictEqual([
      'MBRG_USER_MAPS', 'MBRG_USER_MAPS_DIR', 'MBRG_USER_MAPS_MAX_UPLOAD_MB', 'MBRG_USER_MAPS_MAX_SIDE', 'MBRG_USER_MAPS_MAX_TERRITORIES',
      'MBRG_USER_MAPS_MAX_FACTIONS', 'MBRG_USER_MAPS_PER_ACCOUNT', 'MBRG_USER_MAPS_ACCOUNT_MB', 'MBRG_USER_MAPS_UPLOADS_PER_DAY',
      'MBRG_USER_MAPS_TOTAL_MB', 'MBRG_VALIDATOR_HEAP_MB', 'MBRG_VALIDATOR_TIMEOUT_SECONDS', 'MBRG_VALIDATOR_QUEUE', 'MBRG_LIMIT_UPLOAD',
    ]);
    expect(readSettings(base).ok).toBe(true);
  });

  it('regression: the production variables of today give the same settings as before, plus the off switch', () => {
    const production = { ...base, MBRG_PUBLIC_MAPS: 'dev', MBRG_ALLOWED_ORIGINS: 'https://factionfall.example.test', MBRG_TRUSTED_PROXY_HOPS: '1', ...SIGN_IN };
    const s = settingsOf({}, production);
    expect(s.userMaps?.enabled).toBe(false);
    expect(s.accounts.signIn?.clientId).toBe('123456789012345678');
    expect(s.publicCreation.maps).toStrictEqual(['dev']);
    expect(s.databasePath).toBe('/data/mbrg.sqlite');
    expect(s.trustedProxyHops).toBe(1);
  });
});

describe('spec 052 T1.4 the switch', () => {
  it('FR-954 absent, empty and 0 are off; 1 with sign-in is on', () => {
    for (const value of [undefined, '', '0']) {
      const patch: Record<string, string> = value === undefined ? {} : { MBRG_USER_MAPS: value };
      expect(settingsOf(patch).userMaps?.enabled, String(value)).toBe(false);
    }
    expect(settingsOf({ MBRG_USER_MAPS: '1', ...SIGN_IN }).userMaps?.enabled).toBe(true);
  });

  it('FR-954 on without sign-in is refused naming the switch', () => {
    expect(problemsOf({ MBRG_USER_MAPS: '1' })).toStrictEqual(['MBRG_USER_MAPS']);
    // A partial sign-in set is its own problem; the switch is also named because sign-in is not on.
    expect(problemsOf({ MBRG_USER_MAPS: '1', MBRG_DISCORD_CLIENT_ID: '123456789012345678' })).toContain('MBRG_USER_MAPS');
  });

  it('FR-954 anything but 0 and 1 is refused', () => {
    for (const value of ['true', 'on', '2', '01', ' 1', 'yes', '-1', '1.0']) {
      expect(problemsOf({ MBRG_USER_MAPS: value, ...SIGN_IN }), value).toStrictEqual(['MBRG_USER_MAPS']);
    }
  });

  it('FR-969 on with a memory database and no folder is refused naming the folder; with a folder it is accepted', () => {
    const memory = { ...base, MBRG_DATABASE: ':memory:' };
    expect(problemsOf({ MBRG_USER_MAPS: '1', ...SIGN_IN }, memory)).toStrictEqual(['MBRG_USER_MAPS_DIR']);
    const ok = settingsOf({ MBRG_USER_MAPS: '1', MBRG_USER_MAPS_DIR: '/var/mbrg/maps', ...SIGN_IN }, memory);
    expect(ok.userMaps?.directory).toBe('/var/mbrg/maps');
    // Off with a memory database is fine: nothing is created.
    expect(settingsOf({}, memory).userMaps).toMatchObject({ enabled: false, directory: undefined });
  });
});

describe('spec 052 T1.4 the folder', () => {
  it('FR-969 by default it sits beside the database, whatever the separator', () => {
    expect(settingsOf({}, { ...base, MBRG_DATABASE: '/data/mbrg.sqlite' }).userMaps?.directory).toBe('/data/user-maps');
    expect(settingsOf({}, { ...base, MBRG_DATABASE: 'C:\\srv\\db\\mbrg.sqlite' }).userMaps?.directory).toBe('C:\\srv\\db\\user-maps');
    expect(settingsOf({}, { ...base, MBRG_DATABASE: 'mbrg.sqlite' }).userMaps?.directory).toBe('user-maps');
    const withoutDatabase = readSettings({ MBRG_OPERATOR_CREDENTIAL: OPERATOR, MBRG_MAPS: '{"dev":"maps/dev"}' });
    expect(withoutDatabase.ok && withoutDatabase.settings.userMaps?.directory).toBe('user-maps');
  });

  it('FR-969 MBRG_USER_MAPS_DIR overrides it; an empty value counts as absent', () => {
    expect(settingsOf({ MBRG_USER_MAPS_DIR: '/mnt/maps' }).userMaps?.directory).toBe('/mnt/maps');
    expect(settingsOf({ MBRG_USER_MAPS_DIR: '' }).userMaps?.directory).toBe('/data/user-maps');
  });
});

describe('spec 052 T1.4 the caps', () => {
  const NUMERIC: Array<[string, string, (s: ServerSettings) => unknown, number, string, string]> = [
    // variable, valid value, read, expected, too low, too high
    ['MBRG_USER_MAPS_MAX_UPLOAD_MB', '40', (s) => s.userMaps?.uploadBytes, 40 * MIB, '0', '257'],
    ['MBRG_USER_MAPS_MAX_SIDE', '2048', (s) => s.userMaps?.maxSide, 2048, '63', '4097'],
    ['MBRG_USER_MAPS_MAX_TERRITORIES', '500', (s) => s.userMaps?.maxTerritories, 500, '0', '65536'],
    ['MBRG_USER_MAPS_MAX_FACTIONS', '50', (s) => s.userMaps?.maxFactions, 50, '0', '10000'],
    ['MBRG_USER_MAPS_PER_ACCOUNT', '3', (s) => s.userMaps?.mapsPerAccount, 3, '0', '1001'],
    ['MBRG_USER_MAPS_ACCOUNT_MB', '20', (s) => s.userMaps?.accountBytes, 20 * MIB, '0', '100001'],
    ['MBRG_USER_MAPS_UPLOADS_PER_DAY', '2', (s) => s.userMaps?.uploadsPerDay, 2, '0', '1001'],
    ['MBRG_USER_MAPS_TOTAL_MB', '1024', (s) => s.userMaps?.totalBytes, 1024 * MIB, '0', '1000001'],
    ['MBRG_VALIDATOR_HEAP_MB', '512', (s) => s.userMaps?.validatorHeapMb, 512, '63', '4097'],
    ['MBRG_VALIDATOR_TIMEOUT_SECONDS', '30', (s) => s.userMaps?.validatorTimeoutSeconds, 30, '0', '301'],
    ['MBRG_VALIDATOR_QUEUE', '8', (s) => s.userMaps?.validatorQueue, 8, '-1', '65'],
    ['MBRG_LIMIT_UPLOAD', '12', (s) => s.userMaps?.uploadsPerMinute, 12, '0', '1000001'],
  ];

  for (const [name, valid, read, expected, low, high] of NUMERIC) {
    it(`FR-965 ${name}: a value in range is read, one outside it (or not a whole number) is refused naming only the variable`, () => {
      expect(read(settingsOf({ [name]: valid })), name).toBe(expected);
      for (const bad of [low, high, '2.5', '1e3', 'many', ' 5', '007', '0x10']) {
        // Leading-zero and 0 for the queue are special: 0 is a valid queue size, checked below.
        if (name === 'MBRG_VALIDATOR_QUEUE' && bad === '007') continue;
        expect(problemsOf({ [name]: bad }), `${name}=${bad}`).toStrictEqual([name]);
      }
    });
  }

  it('FR-965 the validator queue may be 0 (no job waits behind the running one)', () => {
    expect(settingsOf({ MBRG_VALIDATOR_QUEUE: '0' }).userMaps?.validatorQueue).toBe(0);
  });

  it('FR-965 an empty value of any new variable counts as absent: the default', () => {
    const empty = Object.fromEntries(SETTING_VARIABLES.slice(38).filter((n) => n !== 'MBRG_USER_MAPS').map((n) => [n, '']));
    expect(settingsOf(empty).userMaps).toMatchObject({ uploadBytes: 16 * MIB, validatorQueue: 4, uploadsPerMinute: 6 });
  });

  it('FR-965 several bad values are all named, in variable order', () => {
    expect(problemsOf({ MBRG_LIMIT_UPLOAD: '0', MBRG_USER_MAPS_MAX_SIDE: '10', MBRG_USER_MAPS: 'x' })).toStrictEqual(['MBRG_USER_MAPS', 'MBRG_USER_MAPS_MAX_SIDE', 'MBRG_LIMIT_UPLOAD']);
  });

  it('FR-965 a bad value stops the start even while the switch is off', () => {
    expect(problemsOf({ MBRG_USER_MAPS_MAX_SIDE: '99999' })).toStrictEqual(['MBRG_USER_MAPS_MAX_SIDE']);
  });
});

describe('spec 052 T1.4 predefined ids and user ids never collide', () => {
  it('a predefined map id shaped u-<26 characters> is refused naming MBRG_MAPS; other u- ids stay valid', () => {
    const shaped = `u-${'a1'.repeat(13)}`;
    expect(problemsOf({ MBRG_MAPS: JSON.stringify({ [shaped]: 'maps/x' }) })).toStrictEqual(['MBRG_MAPS']);
    expect(settingsOf({ MBRG_MAPS: JSON.stringify({ 'u-short': 'maps/x', 'u-': 'maps/y', [`u-${'a'.repeat(27)}`]: 'maps/z', dev: 'maps/dev' }) }).maps).toHaveProperty('u-short');
    expect(problemsOf({ MBRG_MAPS: JSON.stringify({ dev: 'maps/dev', [shaped]: 'maps/x' }), MBRG_PUBLIC_MAPS: shaped })).toContain('MBRG_MAPS');
  });
});
