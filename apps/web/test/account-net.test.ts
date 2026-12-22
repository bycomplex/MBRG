// Spec 048 FR-825..FR-827, FR-837, FR-839 (web side): the account calls of the player interface. Only these calls and the signed-in
// join send credentials (`credentials: 'include'`); every other call of the interface stays credential-free.
import { describe, expect, it } from 'vitest';
import { encodeCreation, encodeError, encodeJoinReply, encodeMe, encodeOwnMap, encodeOwnMapList, encodeUpload, errorReply } from '@mbrg/protocol';
import type { Me, OwnMap, UploadFile } from '@mbrg/protocol';
import { createPlayNet } from '../src/ui/live-net';
import type { FetchLike, PlayNet } from '../src/ui/live-net';
import { MATCH_ID, publicAt, scripted } from './helpers/scripted-match';

const BASE = 'https://mbrg.test/api';
const REQUEST = '0123456789abcdef0123456789abcdef';
const ACCOUNT: Me = { signedIn: true, discordId: '123456789012345678', name: 'Ana', avatar: 'a'.repeat(32), admin: false };

interface Seen {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials | undefined;
  readonly body: string | undefined;
}
type Answer = Response | 'network';

function fake(answers: Answer[]): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: FetchLike = async (url, init) => {
    seen.push({ url, method: init?.method ?? 'GET', headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) }, credentials: init?.credentials, body: typeof init?.body === 'string' ? init.body : undefined });
    const next = answers.shift();
    if (next === undefined || next === 'network') throw new TypeError('network');
    return next;
  };
  return { fetch, seen };
}
const ok = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'application/json' } });
const refused = (kind: Parameters<typeof errorReply>[0], status: number): Response => new Response(encodeError(errorReply(kind)), { status, headers: { 'content-type': 'application/json' } });

describe('FR-825 who am I', () => {
  it('FR-825 a signed-out visitor is an answer: GET /me with credentials', async () => {
    const { fetch, seen } = fake([ok(encodeMe({ signedIn: false }))]);
    expect(await createPlayNet({ base: BASE, fetch }).me()).toStrictEqual({ ok: true, value: { signedIn: false } });
    expect(seen).toStrictEqual([{ url: `${BASE}/me`, method: 'GET', headers: {}, credentials: 'include', body: undefined }]);
  });

  it('FR-825 a signed-in visitor is the account the server answered', async () => {
    const { fetch } = fake([ok(encodeMe(ACCOUNT))]);
    expect(await createPlayNet({ base: BASE, fetch }).me()).toStrictEqual({ ok: true, value: ACCOUNT });
  });

  it('FR-818 sign-in off is the outcome sign-in-disabled, a failing store is unavailable, and nothing else leaks', async () => {
    const { fetch } = fake([refused('sign-in-disabled', 404), refused('unavailable', 503), ok('{"signedIn":"yes"}'), 'network']);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'sign-in-disabled', status: 404 });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'unavailable', status: 503 });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'unreadable' });
    expect(await net.me()).toMatchObject({ ok: false, outcome: 'network' });
  });
});

describe('FR-826 sign out and FR-827 delete', () => {
  it('FR-826 POST /auth/signout carries the credentials and has no Authorization header', async () => {
    const { fetch, seen } = fake([ok('{"signedIn":false}')]);
    expect(await createPlayNet({ base: BASE, fetch }).signOut()).toStrictEqual({ ok: true, value: undefined });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BASE}/auth/signout`, method: 'POST', credentials: 'include' });
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('authorization');
  });

  it('FR-826 a refused or failed sign-out is a failure with its outcome', async () => {
    const { fetch } = fake([refused('forbidden-origin', 403), 'network']);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.signOut()).toMatchObject({ ok: false, outcome: 'forbidden-origin', status: 403 });
    expect(await net.signOut()).toMatchObject({ ok: false, outcome: 'network' });
  });

  it('FR-827 POST /account/delete sends the confirmation and the credentials', async () => {
    const { fetch, seen } = fake([ok('{"deleted":true}')]);
    expect(await createPlayNet({ base: BASE, fetch }).deleteAccount()).toStrictEqual({ ok: true, value: undefined });
    expect(seen[0]).toMatchObject({ url: `${BASE}/account/delete`, method: 'POST', credentials: 'include', body: '{"confirm":true}' });
    expect(seen[0]!.headers['Content-Type']).toBe('application/json');
  });

  it('FR-827 a visitor who is no longer signed in, a limited source and an unreadable answer are failures', async () => {
    const { fetch } = fake([refused('forbidden', 403), refused('sign-in-disabled', 404), ok('{"deleted":false}')]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.deleteAccount()).toMatchObject({ ok: false, outcome: 'forbidden', status: 403 });
    expect(await net.deleteAccount()).toMatchObject({ ok: false, outcome: 'sign-in-disabled' });
    expect(await net.deleteAccount()).toMatchObject({ ok: false, outcome: 'unreadable' });
  });
});

describe('FR-837 the signed-in join', () => {
  const joined = async (): Promise<string> =>
    encodeJoinReply({ playerId: 'discord:123456789012345678', name: 'Ana', playerToken: 'T0kenT0kenT0kenT0kenT0kenT0ken_-', match: publicAt(await scripted(), 0, { stage: 'lobby', playerCount: 1 }) });

  it('FR-837 joins with the credentials, no name and no Authorization header', async () => {
    const { fetch, seen } = fake([ok(await joined(), 201)]);
    const read = await createPlayNet({ base: BASE, fetch }).joinAsAccount(MATCH_ID, REQUEST);
    expect(read.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BASE}/matches/${MATCH_ID}/players`, method: 'POST', credentials: 'include', body: JSON.stringify({ requestId: REQUEST }) });
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('authorization');
  });

  it('FR-837 a malformed match id is refused before any request, and the refusals keep their outcome', async () => {
    const { fetch, seen } = fake([refused('joins-closed', 403), refused('unavailable', 503)]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.joinAsAccount('nope', REQUEST)).toMatchObject({ ok: false, outcome: 'invalid-match' });
    expect(seen).toHaveLength(0);
    expect(await net.joinAsAccount(MATCH_ID, REQUEST)).toMatchObject({ ok: false, outcome: 'joins-closed', status: 403 });
    expect(await net.joinAsAccount(MATCH_ID, REQUEST)).toMatchObject({ ok: false, outcome: 'unavailable', status: 503 });
  });

  it('FR-831 the anonymous join stays credential-free', async () => {
    const { fetch, seen } = fake([ok(await joined(), 201)]);
    await createPlayNet({ base: BASE, fetch }).join(MATCH_ID, { name: 'Ana', requestId: REQUEST });
    expect(seen[0]!.credentials).toBe('omit');
  });
});

const USER_MAP_ID = `u-${'a'.repeat(26)}`;
const OWN_MAP: OwnMap = {
  id: USER_MAP_ID,
  name: 'Mapa de prueba',
  version: 1,
  digest: 'a'.repeat(64),
  territories: 4,
  factions: 3,
  bytes: 2048,
  flags: false,
  updatedAt: 1700000000000,
};
const UPLOAD_FILES: UploadFile[] = [
  { name: 'map.json', bytes: new TextEncoder().encode('{"territories":[]}') },
  { name: 'ids.png', bytes: new Uint8Array([1, 2, 3]) },
  { name: 'presentation.json', bytes: new TextEncoder().encode('{"factions":[]}') },
];

interface RawCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials | undefined;
  readonly body: RequestInit['body'];
}

function rawFake(answers: Answer[]): { fetch: FetchLike; seen: RawCall[] } {
  const seen: RawCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    seen.push({
      url,
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) },
      credentials: init?.credentials,
      body: init?.body,
    });
    const next = answers.shift();
    if (next === undefined || next === 'network') throw new TypeError('network');
    return next;
  };
  return { fetch, seen };
}
const creationReply = async (): Promise<string> => encodeCreation({ matchId: MATCH_ID, match: publicAt(await scripted(), 0, { stage: 'lobby', playerCount: 0 }), hostToken: 'H0stH0stH0stH0stH0stH0stH0st_-ab' });

describe('spec 052 FR-952 private maps of the account', () => {
  it('FR-975 lists the owner maps with credentials and no other credential', async () => {
    const { fetch, seen } = rawFake([ok(encodeOwnMapList({ items: [OWN_MAP] }))]);
    const read = await createPlayNet({ base: BASE, fetch }).ownMaps();
    expect(read).toStrictEqual({ ok: true, value: [OWN_MAP] });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${BASE}/account/maps`, method: 'GET', headers: {}, credentials: 'include' });
  });

  it('FR-975 reads the owner map preview files with credentials and refuses a malformed map id before any request', async () => {
    const { fetch, seen } = rawFake([ok('{"territories":[]}'), new Response(new Uint8Array([1, 2]))]);
    const net = createPlayNet({ base: BASE, fetch });
    const data = await net.ownMapPreviewData(USER_MAP_ID);
    expect(data?.mapJson).toStrictEqual({ territories: [] });
    expect(data?.idsBlob).toBeInstanceOf(Blob);
    expect(seen.map((c) => c.url)).toStrictEqual([`${BASE}/account/maps/${USER_MAP_ID}/files/map.json`, `${BASE}/account/maps/${USER_MAP_ID}/files/ids.png`]);
    expect(seen.map((c) => c.credentials)).toStrictEqual(['include', 'include']);
    const bad = rawFake([]);
    expect(await createPlayNet({ base: BASE, fetch: bad.fetch }).ownMapPreviewData('u-short')).toBeUndefined();
    expect(bad.seen).toStrictEqual([]);
    const unauthorized = rawFake([refused('unauthorized', 401), ok('{}')]);
    expect(await createPlayNet({ base: BASE, fetch: unauthorized.fetch }).ownMapPreviewData(USER_MAP_ID)).toBeUndefined();
  });

  it('FR-963 FR-972 uploads a new package and a new version as the binary frame with credentials', async () => {
    const frame = encodeUpload(OWN_MAP.name, UPLOAD_FILES);
    const { fetch, seen } = rawFake([ok(encodeOwnMap(OWN_MAP), 201), ok(encodeOwnMap({ ...OWN_MAP, version: 2 }), 201)]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.uploadOwnMap(OWN_MAP.name, UPLOAD_FILES)).toStrictEqual({ ok: true, value: OWN_MAP });
    expect(await net.uploadOwnMapVersion(USER_MAP_ID, OWN_MAP.name, UPLOAD_FILES)).toStrictEqual({ ok: true, value: { ...OWN_MAP, version: 2 } });
    expect(seen.map((c) => [c.url, c.method, c.credentials])).toStrictEqual([
      [`${BASE}/account/maps`, 'POST', 'include'],
      [`${BASE}/account/maps/${USER_MAP_ID}/versions`, 'POST', 'include'],
    ]);
    for (const call of seen) {
      expect(call.headers['Content-Type']).toBe('application/octet-stream');
      expect(new Uint8Array(call.body as Uint8Array)).toStrictEqual(frame);
    }
  });

  it('FR-963 refuses an invalid upload name, file set or map id before any request', async () => {
    const { fetch, seen } = rawFake([]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.uploadOwnMap(' bad', UPLOAD_FILES)).toStrictEqual({ ok: false, outcome: 'invalid-request', status: undefined });
    expect(await net.uploadOwnMap(OWN_MAP.name, UPLOAD_FILES.slice(0, 2))).toStrictEqual({ ok: false, outcome: 'invalid-request', status: undefined });
    expect(await net.uploadOwnMapVersion('bad', OWN_MAP.name, UPLOAD_FILES)).toStrictEqual({ ok: false, outcome: 'unknown-map', status: undefined });
    expect(seen).toStrictEqual([]);
  });

  it('FR-972 FR-973 discards a pending edit, deletes a map and creates a match on an own map, all with credentials', async () => {
    const pending: OwnMap = { ...OWN_MAP, pending: { version: 2, runningMatches: 1 } };
    const { fetch, seen } = rawFake([ok(encodeOwnMap(OWN_MAP)), ok('{"deleted":true}'), ok(await creationReply(), 201)]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.discardOwnMapEdit(USER_MAP_ID)).toStrictEqual({ ok: true, value: OWN_MAP });
    expect(pending.pending).toStrictEqual({ version: 2, runningMatches: 1 });
    expect(await net.deleteOwnMap(USER_MAP_ID)).toStrictEqual({ ok: true, value: undefined });
    const body = { timing: { i: 30, l1: 10, l2: 5 }, requestId: REQUEST };
    const made = await net.createOnOwnMap(USER_MAP_ID, body);
    expect(made.ok).toBe(true);
    expect(seen.map((c) => [c.url, c.method, c.credentials])).toStrictEqual([
      [`${BASE}/account/maps/${USER_MAP_ID}/discard`, 'POST', 'include'],
      [`${BASE}/account/maps/${USER_MAP_ID}/delete`, 'POST', 'include'],
      [`${BASE}/account/maps/${USER_MAP_ID}/matches`, 'POST', 'include'],
    ]);
    expect(seen[0]!.body).toBeUndefined();
    expect(seen[1]!.body).toBeUndefined();
    expect(JSON.parse(seen[2]!.body as string)).toStrictEqual(body);
    expect(seen[2]!.headers['Content-Type']).toBe('application/json');
  });

  it('FR-952 refuses malformed map ids before any request and keeps error items and codes', async () => {
    const { fetch, seen } = rawFake([]);
    const net = createPlayNet({ base: BASE, fetch });
    expect(await net.discardOwnMapEdit('dev')).toStrictEqual({ ok: false, outcome: 'unknown-map', status: undefined });
    expect(await net.deleteOwnMap('u-short')).toStrictEqual({ ok: false, outcome: 'unknown-map', status: undefined });
    expect(await net.createOnOwnMap('dev', { timing: { i: 30, l1: 10, l2: 5 }, requestId: REQUEST })).toStrictEqual({
      ok: false,
      outcome: 'unknown-map',
      status: undefined,
    });
    expect(seen).toStrictEqual([]);
    const items = rawFake([new Response(encodeError(errorReply('invalid-package', ['missing-file', 'bad-magic'])), { status: 400, headers: { 'content-type': 'application/json' } })]);
    expect(await createPlayNet({ base: BASE, fetch: items.fetch }).uploadOwnMap(OWN_MAP.name, UPLOAD_FILES)).toStrictEqual({
      ok: false,
      outcome: 'invalid-package',
      status: 400,
      items: ['missing-file', 'bad-magic'],
    });
    const deletedFalse = rawFake([ok('{"deleted":false}')]);
    expect(await createPlayNet({ base: BASE, fetch: deletedFalse.fetch }).deleteOwnMap(USER_MAP_ID)).toMatchObject({ ok: false, outcome: 'unreadable' });
    const pendingRefusal = rawFake([refused('map-edit-pending', 409)]);
    expect(await createPlayNet({ base: BASE, fetch: pendingRefusal.fetch }).createOnOwnMap(USER_MAP_ID, { timing: { i: 30, l1: 10, l2: 5 }, requestId: REQUEST })).toMatchObject({
      ok: false,
      outcome: 'map-edit-pending',
      status: 409,
    });
  });
});

describe('spec 052 FR-952 credentials go only on account calls, the signed-in join and own-map calls', () => {
  it('walks every PlayNet call and checks include versus omit', async () => {
    const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0ken_-';
    const LOCAL = 'Ab3_x-9.Qz1k';
    type Case = readonly [string, boolean, (net: PlayNet) => Promise<unknown>];
    const cases: readonly Case[] = [
      ['config', false, (net) => net.config()],
      ['create', false, (net) => net.create({ mapId: 'europe', timing: { i: 30, l1: 10, l2: 5 }, requestId: REQUEST })],
      ['join', false, (net) => net.join(MATCH_ID, { name: 'Ana', requestId: REQUEST })],
      ['start', false, (net) => net.start(MATCH_ID, TOKEN, REQUEST)],
      ['players', false, (net) => net.players(MATCH_ID)],
      ['submit', false, (net) => net.submit(MATCH_ID, TOKEN, { kind: 'victim', round: 1, faction: 2, playerId: LOCAL, requestId: REQUEST })],
      ['ownPredictions', false, (net) => net.ownPredictions(MATCH_ID, TOKEN, LOCAL)],
      ['playerResults', false, (net) => net.playerResults(MATCH_ID, `player:${LOCAL}`)],
      ['leaderboardPage', false, (net) => net.leaderboardPage(MATCH_ID, undefined)],
      ['playersPage', false, (net) => net.playersPage(MATCH_ID, undefined)],
      ['winners', false, (net) => net.winners(MATCH_ID, 1, 1)],
      ['mapCounts', false, (net) => net.mapCounts!({ mapId: 'dev' })],
      ['mapPreviewData', false, (net) => net.mapPreviewData!({ mapId: 'dev' })],
      ['matchMap', false, (net) => net.matchMap!(MATCH_ID)],
      ['me', true, (net) => net.me()],
      ['profile', true, (net) => net.profile()],
      ['signOut', true, (net) => net.signOut()],
      ['deleteAccount', true, (net) => net.deleteAccount()],
      ['joinAsAccount', true, (net) => net.joinAsAccount(MATCH_ID, REQUEST)],
      ['ownMaps', true, (net) => net.ownMaps()],
      ['ownMapPreviewData', true, (net) => net.ownMapPreviewData(USER_MAP_ID)],
      ['uploadOwnMap', true, (net) => net.uploadOwnMap(OWN_MAP.name, UPLOAD_FILES)],
      ['uploadOwnMapVersion', true, (net) => net.uploadOwnMapVersion(USER_MAP_ID, OWN_MAP.name, UPLOAD_FILES)],
      ['discardOwnMapEdit', true, (net) => net.discardOwnMapEdit(USER_MAP_ID)],
      ['deleteOwnMap', true, (net) => net.deleteOwnMap(USER_MAP_ID)],
      ['createOnOwnMap', true, (net) => net.createOnOwnMap(USER_MAP_ID, { timing: { i: 30, l1: 10, l2: 5 }, requestId: REQUEST })],
    ];
    const sentWithCredentials: string[] = [];
    const sentWithout: string[] = [];
    for (const [name, expected, run] of cases) {
      const credentials: (RequestCredentials | undefined)[] = [];
      const net = createPlayNet({
        base: BASE,
        fetch: async (_url, init) => {
          credentials.push(init?.credentials);
          return ok('{}');
        },
      });
      await run(net);
      expect(credentials.length, name).toBeGreaterThan(0);
      for (const value of credentials) expect(value, name).toBe(expected ? 'include' : 'omit');
      (expected ? sentWithCredentials : sentWithout).push(name);
    }
    expect(sentWithCredentials).toStrictEqual([
      'me',
      'profile',
      'signOut',
      'deleteAccount',
      'joinAsAccount',
      'ownMaps',
      'ownMapPreviewData',
      'uploadOwnMap',
      'uploadOwnMapVersion',
      'discardOwnMapEdit',
      'deleteOwnMap',
      'createOnOwnMap',
    ]);
    expect(sentWithout).toStrictEqual([
      'config',
      'create',
      'join',
      'start',
      'players',
      'submit',
      'ownPredictions',
      'playerResults',
      'leaderboardPage',
      'playersPage',
      'winners',
      'mapCounts',
      'mapPreviewData',
      'matchMap',
    ]);
  });
});
