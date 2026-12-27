import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readOwnMap } from '@mbrg/protocol';
import type { OwnMap } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { createCommonsClient, createCommonsVerifier } from '../src/service/commons';
import type { CommonsVerifier } from '../src/service/commons';
import { sha256Bytes } from '../src/service/ids';
import { validatePackage } from '../src/service/package-validation';
import type { ValidationLimits } from '../src/service/package-validation';
import { createPackageValidator } from '../src/service/package-validator';
import { ANA, BEN, browser, signInAs } from './helpers/account-flow';
import { fakeClock } from './helpers/fake-clock';
import { fakeCommons, jsonResponse, pageReply } from './helpers/fake-commons';
import type { FakeCommons } from './helpers/fake-commons';
import { CC0_URL, ORIGINAL_SHA1, atlasOf, catalogueCell, cellOf, commonsFlag, externalFlag, flaggedPackage, ownFlag, regionalCatalogueCell, rgbaPng } from './helpers/flagged-kit';
import type { FlaggedPackage } from './helpers/flagged-kit';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { createOwned, get, post, privateHarness, removeVolumes, signed } from './helpers/private-server-kit';
import { closeAllServers, errorBody } from './helpers/server-harness';
import type { ServerHarness } from './helpers/server-harness';
import { bytesOf, frameOf, gridPackage } from './helpers/user-map-kit';

// Spec 052 T4.4 (FR-964, FR-977, FR-982, FR-984): flagged packages. The child checks the atlas, the cells and the manifest; the
// server confirms Commons flags before anything is stored or counted; the atlas is read by match link only. Fake Commons.

const dirs: string[] = [];
afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const LIMITS: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
const TITLE = 'File:Flag of X.svg';
const PRIVATE = 'private, no-store';
const verdictOf = async (frame: Uint8Array): Promise<unknown> => {
  const verdict = await validatePackage(frame, LIMITS);
  return verdict.ok ? 'ok' : verdict.items;
};

/** Splices a file of a name the encoder refuses into a frame: what a hand-made client can send. */
function renamed(frame: Uint8Array, from: string, to: string): Uint8Array {
  const headerLength = new DataView(frame.buffer, frame.byteOffset).getUint32(8, false);
  const header = new TextDecoder().decode(frame.subarray(12, 12 + headerLength)).replace(from, to);
  const out = new Uint8Array(12 + header.length + frame.length - 12 - headerLength);
  out.set(frame.subarray(0, 8));
  new DataView(out.buffer).setUint32(8, header.length, false);
  out.set(bytesOf(header), 12);
  out.set(frame.subarray(12 + headerLength), 12 + header.length);
  return out;
}

describe('spec 052 T4.4 the checks of the child on a flagged package', () => {
  it('FR-964 FR-982 a good one gives the atlas to store, the manifest and the Commons files to confirm', async () => {
    const flags = [commonsFlag(10), externalFlag(20), ownFlag(30), { cell: await catalogueCell('afg'), entry: { origin: 'catalogue', licence: 'PD' } }];
    const pkg = flaggedPackage(flags, { columns: 3 });
    const verdict = await validatePackage(pkg.frame(), LIMITS);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(Object.keys(verdict.files).sort()).toStrictEqual(['flags.png', 'ids.png', 'map.json', 'presentation.json']);
    expect(Buffer.from(verdict.files['flags.png']!).equals(Buffer.from(pkg.atlas))).toBe(true);
    expect(verdict.flags!.sha256).toBe(pkg.sha256);
    expect(verdict.flags!.commons).toStrictEqual([{ slot: 0, title: TITLE, sha1: ORIGINAL_SHA1 }]);
    expect(JSON.parse(verdict.flags!.provenanceJson).flags.map((f: { origin: string }) => f.origin)).toStrictEqual(['wikimedia-commons', 'external-url', 'own-work', 'catalogue']);
  });

  it('FR-964 flags.webp and SVG are refused by kind, in the descriptor, in the frame and in the bytes', async () => {
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { descriptor: { file: 'flags.webp' } }).frame())).toStrictEqual(['unsupported-file']);
    expect(await verdictOf(renamed(flaggedPackage([ownFlag(1)]).frame(), '"flags.png"', '"flags.webp"'))).toStrictEqual(['unsupported-file']);
    expect(await verdictOf(renamed(flaggedPackage([ownFlag(1)]).frame(), '"flags.png"', '"flags.svg"'))).toStrictEqual(['unsupported-file']);
    const svg = bytesOf('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="42"/>');
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { atlas: svg }).frame())).toStrictEqual(['atlas-bad-type']);
  });

  it('FR-964 an atlas of the wrong size, cell size, digest or kind of PNG is refused', async () => {
    const good = atlasOf([cellOf(1)], 1);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { atlas: atlasOf([cellOf(1), cellOf(2)], 2) }).frame())).toStrictEqual(['atlas-bad-dimensions']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { descriptor: { width: 32 } }).frame())).toStrictEqual(['invalid-flags']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { descriptor: { count: 0 } }).frame())).toStrictEqual(['invalid-flags']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { atlas: good, digestOf: bytesOf('other') }).frame())).toStrictEqual(['atlas-digest-mismatch']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { atlas: good.slice(0, 40) }).frame())).toStrictEqual(['atlas-invalid-png']);
  });

  it('FR-982 a cell that is not the declared one, or a painted cell past the count, is refused', async () => {
    const wrong = ownFlag(1, { cellSha256: sha256Bytes(cellOf(2)) });
    expect(await verdictOf(flaggedPackage([wrong]).frame())).toStrictEqual(['provenance-cell-mismatch', 'flag-0-cell']);
    const rgba = new Uint8Array(128 * 42 * 4);
    for (let y = 0; y < 42; y++) rgba.set(cellOf(1).subarray(y * 256, (y + 1) * 256), y * 128 * 4);
    rgba[64 * 4] = 7; // one byte in the second, unused cell
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { columns: 2, atlas: rgbaPng(128, 42, rgba) }).frame())).toStrictEqual(['atlas-unused-cell']);
  });

  it('FR-980 D6 CC BY and an unknown licence are refused and the items say which', async () => {
    const pkg = flaggedPackage([externalFlag(1, { licence: 'CC-BY-4.0' }), externalFlag(2, { licence: 'MIT' })]);
    expect(await verdictOf(pkg.frame())).toStrictEqual(['forbidden-flag-licence', 'flag-0-cc-by', 'flag-1-mit']);
    const unclaimed = flaggedPackage([{ cell: cellOf(9), entry: { origin: 'catalogue', licence: 'PD' } }]);
    expect(await verdictOf(unclaimed.frame())).toStrictEqual(['unknown-catalogue-flag', 'flag-0-catalogue']);
  });

  it('T4.9 a regional catalogue CC BY-SA cell passes with author, canonical licence deed and Commons source, and fails without them', async () => {
    const cell = await regionalCatalogueCell('esp-albacete');
    const entry = {
      origin: 'catalogue',
      licence: 'CC-BY-SA-4.0',
      licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Bandera_provincia_Albacete.svg',
      author: 'HansenBCN',
    };
    expect(await verdictOf(flaggedPackage([{ cell, entry }]).frame())).toBe('ok');
    expect(await verdictOf(flaggedPackage([{ cell, entry: { ...entry, author: undefined } }]).frame())).toStrictEqual(['invalid-provenance', 'flag-0-provenance']);
    expect(await verdictOf(flaggedPackage([{ cell, entry: { ...entry, licenceUrl: 'https://creativecommons.org/licenses/by/4.0/' } }]).frame())).toStrictEqual([
      'invalid-provenance',
      'flag-0-provenance',
    ]);
    // The same licence declared for a non-catalogue origin is still forbidden in 052 uploads.
    expect(await verdictOf(flaggedPackage([externalFlag(1, { licence: 'CC-BY-SA-4.0' })]).frame())).toStrictEqual(['forbidden-flag-licence', 'flag-0-cc-by-sa']);
  });

  it('FR-982 the atlas, the manifest and the descriptor come together or not at all', async () => {
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { omitAtlas: true }).frame())).toStrictEqual(['missing-file']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { manifest: null }).frame())).toStrictEqual(['invalid-provenance']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { manifest: bytesOf('{') }).frame())).toStrictEqual(['invalid-provenance']);
    expect(await verdictOf(flaggedPackage([ownFlag(1)], { manifest: bytesOf(`{"pad":"${'x'.repeat(1_100_000)}"}`) }).frame())).toStrictEqual(['invalid-provenance']);
    const plain = gridPackage({ cols: 2, rows: 2, cell: 4 });
    for (const name of ['flags.png', 'provenance.json']) expect(await verdictOf(frameOf(plain, 'M', [{ name, bytes: bytesOf('x') }])), name).toStrictEqual(['unknown-file']);
  });

  it('FR-984 FR-983 a flagless package gives the same verdict shape and the very bytes sent', async () => {
    const plain = gridPackage({ cols: 3, rows: 2, cell: 4 });
    const verdict = await validatePackage(frameOf(plain), LIMITS);
    if (!verdict.ok) throw new Error('refused');
    expect(Object.keys(verdict)).toStrictEqual(['ok', 'name', 'digest', 'territories', 'factions', 'files']);
    expect(Object.keys(verdict.files)).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
  });

  it('FR-964 the real child, with an empty environment, checks a flagged package and writes the atlas', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-flagged-'));
    dirs.push(dir);
    const pkg = flaggedPackage([commonsFlag(5)]);
    writeFileSync(join(dir, 'upload.bin'), pkg.frame());
    const validator = createPackageValidator({ heapMb: 384, timeoutMs: 30_000, queue: 1 });
    try {
      const outcome = await validator.validate({ staged: join(dir, 'upload.bin'), outDir: join(dir, 'out'), limits: LIMITS });
      expect(outcome).toMatchObject({ ok: true, flags: { sha256: pkg.sha256, commons: [{ slot: 0, title: TITLE, sha1: ORIGINAL_SHA1 }] } });
      expect(readdirSync(join(dir, 'out')).sort()).toStrictEqual(['flags.png', 'ids.png', 'map.json', 'presentation.json']);
    } finally {
      await validator.close();
    }
  }, 60_000);
});

interface Rig {
  readonly h: ServerHarness;
  readonly commons: FakeCommons;
  readonly ana: string;
  readonly ben: string;
  readonly folder: (mapId: string, versionId: string) => string;
}

/** The whole server with private maps, matches on them, and a fake Commons that knows one file. */
async function rig(withCommons = true): Promise<Rig> {
  const commons = fakeCommons();
  commons.files.set(TITLE, { sha1: ORIGINAL_SHA1, licence: 'Public domain' });
  const verifier: CommonsVerifier | undefined = withCommons ? createCommonsVerifier({ client: createCommonsClient({ fetch: commons.fetch }), clock: fakeClock(1_000_000) }) : undefined;
  const { h, volume, discord } = await privateHarness({}, true, undefined, undefined, verifier);
  const ana = await signInAs(h, discord, ANA);
  const ben = await signInAs(h, discord, BEN);
  // The bound versions read the folders the upload service writes.
  return { h, commons, ana, ben, folder: (mapId, versionId) => volume.versionDir(mapId, versionId) };
}

const upload = (r: Rig, pkg: Uint8Array, mapId?: string, session = r.ana): Promise<ClientReply> =>
  request(r.h.port, { method: 'POST', path: mapId === undefined ? '/account/maps' : `/account/maps/${mapId}/versions`, headers: { 'content-type': 'application/octet-stream', ...browser(session) }, body: Buffer.from(pkg) });
const mapOf = (reply: ClientReply): OwnMap => {
  expect(reply.status, reply.text).toBe(201);
  const read = readOwnMap(reply.json());
  if (!read.ok) throw new Error('not an own map');
  return read.value;
};
const invalid = (...items: string[]): unknown => ({ kind: 'invalid-package', items });
const unconfirmed = invalid('unverified-flag-licence', 'flag-0-unverified');
const stored = (r: Rig, mapId: string) => r.h.base.store.mapVersions(mapId);
const nothingStored = (r: Rig): void => {
  expect(r.h.base.store.userMapsOf(ANA.id)).toStrictEqual([]);
  expect(r.h.base.store.uploadsSince(ANA.id, 0)).toBe(0);
  expect(readdirSync(join(r.folder('u-aaaaaaaaaaaaaaaaaaaaaaaaaa', 'v-aaaaaaaaaaaaaaaaaaaaaaaaaa'), '..', '..'))).toStrictEqual([]);
};
/** Waits until the server has asked Commons `calls` times (the test's own timeout is the only limit: a cold start is slow). */
const asked = async (r: Rig, calls: number): Promise<void> => {
  while (r.commons.calls.length < calls) await new Promise((resolve) => setImmediate(resolve));
  expect(r.commons.calls).toHaveLength(calls);
};
const hold = (r: Rig): (() => void) => {
  let release!: () => void;
  r.commons.gate = new Promise<void>((resolve) => (release = resolve));
  return () => {
    r.commons.gate = undefined;
    release();
  };
};

describe('spec 052 T4.4 uploading a flagged map', () => {
  it('FR-982 confirmed by Commons it is stored with its atlas digest and manifest, and counted once', async () => {
    const r = await rig();
    const pkg = flaggedPackage([commonsFlag(10), externalFlag(20)]);
    const map = mapOf(await upload(r, pkg.frame()));
    expect(map.flags).toBe(true);
    expect(r.commons.calls.map((c) => c.url.searchParams.get('titles'))).toStrictEqual([TITLE]);
    const [version] = stored(r, map.id);
    expect(version!.flagsSha256).toBe(pkg.sha256);
    expect(JSON.parse(version!.provenanceJson!).atlasSha256).toBe(pkg.sha256);
    expect(version!.digest).toBe(map.digest);
    expect(readFileSync(join(r.h.volume!.versionDir(map.id, version!.id), 'flags.png')).equals(Buffer.from(pkg.atlas))).toBe(true);
    expect(r.h.base.store.uploadsSince(ANA.id, 0)).toBe(1);
  });

  const silent: [string, (c: FakeCommons) => void][] = [
    // What the platform rejects with when the limit passes; the limit itself is tested in commons.test.ts, with no wait here.
    ['does not answer in time', (c) => (c.answer = async () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError')))],
    ['answers an error', (c) => (c.answer = async () => jsonResponse({}, 503))],
    ['answers half a body', (c) => (c.answer = async () => jsonResponse('{"batchcomplete":tr'))],
    ['answers part of the lists', (c) => (c.answer = async () => jsonResponse(pageReply(TITLE, { sha1: ORIGINAL_SHA1, licence: 'CC0' }, { continue: { tlcontinue: 'x' } })))],
    ['redirects', (c) => (c.answer = async () => new Response(null, { status: 301, headers: { location: 'https://evil.example/' } }))],
    ['does not know the file', (c) => c.files.clear()],
    ['holds another original', (c) => c.files.set(TITLE, { sha1: 'f'.repeat(40), licence: 'Public domain' })],
  ];
  it.each(silent)('FR-982 when Commons %s the upload is refused, nothing is stored and no quota is used', async (_name, set) => {
    const r = await rig();
    set(r.commons);
    const reply = await upload(r, flaggedPackage([commonsFlag(10)]).frame());
    expect([reply.status, reply.json()]).toStrictEqual([422, unconfirmed]);
    nothingStored(r);
    // The slot is free again: the same account uploads at once.
    mapOf(await upload(r, frameOf(gridPackage({ cols: 2, rows: 2, cell: 4 }))));
  });

  it('FR-982 a server without the Commons check confirms nothing', async () => {
    const r = await rig(false);
    const reply = await upload(r, flaggedPackage([commonsFlag(10)]).frame());
    expect([reply.status, reply.json()]).toStrictEqual([422, unconfirmed]);
    nothingStored(r);
  });

  it('FR-933 the PD-old + CC BY-SA file is refused and named', async () => {
    const r = await rig();
    r.commons.files.set(TITLE, { sha1: ORIGINAL_SHA1, licence: 'Public domain', templates: ['Template:PD-old', 'Template:Cc-by-sa-4.0'] });
    const reply = await upload(r, flaggedPackage([commonsFlag(10)]).frame());
    expect([reply.status, reply.json()]).toStrictEqual([422, invalid('forbidden-flag-licence', 'flag-0-cc-by-sa')]);
    nothingStored(r);
  });
});

describe('spec 052 T4.4 the service closing while Commons is asked', () => {
  it.each([
    ['confirms', undefined],
    ['does not answer', async () => jsonResponse({}, 503)],
  ] as const)('FR-982 Commons %s: the reply is unavailable, not a refused package, and nothing is stored', async (_how, answer) => {
    const r = await rig();
    r.commons.answer = answer;
    const release = hold(r);
    const pending = upload(r, flaggedPackage([commonsFlag(10)]).frame());
    await asked(r, 1);
    r.h.userMaps!.close();
    release();
    const reply = await pending;
    expect([reply.status, reply.text]).toStrictEqual([503, errorBody('unavailable')]);
    nothingStored(r);
  });
});

describe('spec 052 T4.4 the same rule on every way to the data', () => {
  const forbidden = () => flaggedPackage([externalFlag(1, { licence: 'CC BY 4.0' })]);
  const refusal = invalid('forbidden-flag-licence', 'flag-0-cc-by');

  it('FR-980 create, re-import and re-import while a match runs (pending) refuse the same flags and change nothing', async () => {
    const r = await rig();
    const created = await upload(r, forbidden().frame());
    expect([created.status, created.json()]).toStrictEqual([422, refusal]);
    const map = mapOf(await upload(r, flaggedPackage([ownFlag(1)]).frame()));
    const edited = await upload(r, forbidden().frame(), map.id);
    expect([edited.status, edited.json()]).toStrictEqual([422, refusal]);
    await createOwned(r.h, r.ana, 'r-1', map.id);
    const pending = await upload(r, forbidden().frame(), map.id);
    expect([pending.status, pending.json()]).toStrictEqual([422, refusal]);
    const row = r.h.base.store.userMap(map.id)!;
    expect([stored(r, map.id).length, row.pendingVersion]).toStrictEqual([1, null]);
    expect(r.h.base.store.uploadsSince(ANA.id, 0)).toBe(1);
  });

  it('FR-973 a pending edit is confirmed when it is uploaded; the running match keeps its own atlas', async () => {
    const r = await rig();
    const first = flaggedPackage([ownFlag(1)]);
    const map = mapOf(await upload(r, first.frame()));
    const match = await createOwned(r.h, r.ana, 'r-1', map.id);
    r.commons.answer = async () => jsonResponse({}, 503);
    expect((await upload(r, flaggedPackage([commonsFlag(2)]).frame(), map.id)).status).toBe(422);
    r.commons.answer = undefined;
    const second = flaggedPackage([commonsFlag(2)]);
    const edited = mapOf(await upload(r, second.frame(), map.id));
    expect(edited.pending).toStrictEqual({ version: 2, runningMatches: 1 });
    const served = await get(r.h, `/matches/${match.matchId}/map/flags.png`);
    expect(served.bytes.equals(Buffer.from(first.atlas))).toBe(true);
  });
});

describe('spec 052 T4.4 two things at once', () => {
  it('FR-965 a second upload of the account while the first is at Commons is upload-in-progress', async () => {
    const r = await rig();
    const release = hold(r);
    const first = upload(r, flaggedPackage([commonsFlag(10)]).frame());
    await asked(r, 1);
    const second = await upload(r, flaggedPackage([ownFlag(1)]).frame());
    expect([second.status, second.text]).toStrictEqual([409, errorBody('upload-in-progress')]);
    release();
    mapOf(await first);
  });

  it('FR-971 the map deleted while Commons is asked: unknown-map, no version and no file left, no quota', async () => {
    const r = await rig();
    const map = mapOf(await upload(r, flaggedPackage([ownFlag(1)]).frame()));
    const release = hold(r);
    const edit = upload(r, flaggedPackage([commonsFlag(10)]).frame(), map.id);
    await asked(r, 1);
    expect((await post(r.h, `/account/maps/${map.id}/delete`, {}, signed(r.ana))).status).toBe(200);
    release();
    const reply = await edit;
    expect([reply.status, reply.text]).toStrictEqual([404, errorBody('unknown-map')]);
    expect(stored(r, map.id)).toStrictEqual([]);
    // The empty folder of the map is left for the sweep, as for any commit that loses its map.
    const mapDir = join(r.folder(map.id, 'v-aaaaaaaaaaaaaaaaaaaaaaaaaa'), '..');
    expect(existsSync(mapDir) ? readdirSync(mapDir) : []).toStrictEqual([]);
    expect(r.h.base.store.uploadsSince(ANA.id, 0)).toBe(1);
  });

  it('FR-973 a match created while Commons is asked makes the edit pending', async () => {
    const r = await rig();
    const map = mapOf(await upload(r, flaggedPackage([ownFlag(1)]).frame()));
    const release = hold(r);
    const edit = upload(r, flaggedPackage([commonsFlag(10)]).frame(), map.id);
    await asked(r, 1);
    await createOwned(r.h, r.ana, 'r-1', map.id);
    release();
    expect(mapOf(await edit).pending).toStrictEqual({ version: 2, runningMatches: 1 });
  });
});

describe('spec 052 T4.4 who reads the atlas of a private map', () => {
  it('FR-977 only the holder of a match link, never cached; no other path, session or name reaches it', async () => {
    const r = await rig();
    const pkg = flaggedPackage([ownFlag(1), externalFlag(2)]);
    const map = mapOf(await upload(r, pkg.frame()));
    const match = await createOwned(r.h, r.ana, 'r-1', map.id);
    const base = `/matches/${match.matchId}/map`;
    for (const query of ['', `?v=${pkg.sha256}`]) {
      const reply = await get(r.h, `${base}/flags.png${query}`);
      expect([reply.status, reply.headers['content-type'], reply.headers['cache-control']]).toStrictEqual([200, 'image/png', PRIVATE]);
      expect(reply.bytes.equals(Buffer.from(pkg.atlas))).toBe(true);
    }
    const unknownMap = errorBody('unknown-map');
    for (const [path, headers] of [
      [`/maps/${map.id}/flags.png`, {}],
      [`/maps/${map.id}/flags.png?v=${pkg.sha256}`, browser(r.ben)],
      [`/maps/${map.id}/flags.png`, browser(r.ana)],
      [`/account/maps/${map.id}/files/flags.png`, browser(r.ana)],
      [`/account/maps/${map.id}/files/flags.png`, browser(r.ben)],
    ] as const) {
      const reply = await get(r.h, path, headers);
      expect([reply.status, reply.text], path).toStrictEqual([404, unknownMap]);
    }
    expect((await get(r.h, '/matches/NOSUCHMATCH00000/map/flags.png')).text).toBe(errorBody('unknown-match'));
    const other = await get(r.h, `${base}/flags.webp`);
    expect([other.status, other.text, other.headers['cache-control']]).toStrictEqual([404, errorBody('unknown-path'), PRIVATE]);
    // The manifest is private server data: no route serves it.
    expect((await get(r.h, `${base}/provenance.json`)).status).toBe(404);
    // The link holder keeps reading it after the owner deletes the map.
    expect((await post(r.h, `/account/maps/${map.id}/delete`, {}, signed(r.ana))).status).toBe(200);
    expect((await get(r.h, `${base}/flags.png`)).status).toBe(200);
  });

  it('FR-984 a flagless map is stored and served as before: the three bytes, no atlas, no new member', async () => {
    const r = await rig();
    const plain = gridPackage({ cols: 3, rows: 2, cell: 4 });
    const map = mapOf(await upload(r, frameOf(plain)));
    const [version] = stored(r, map.id);
    expect([map.flags, version!.flagsSha256, version!.provenanceJson]).toStrictEqual([false, null, null]);
    const folder = r.folder(map.id, version!.id);
    expect(readdirSync(folder).sort()).toStrictEqual(['ids.png', 'map.json', 'presentation.json']);
    expect(readFileSync(join(folder, 'presentation.json')).equals(Buffer.from(plain.presentation))).toBe(true);
    const match = await createOwned(r.h, r.ana, 'r-1', map.id);
    const reply = await get(r.h, `/matches/${match.matchId}/map/flags.png`);
    expect([reply.status, reply.text]).toStrictEqual([404, errorBody('unknown-path')]);
    expect(r.commons.calls).toHaveLength(0);
  });
});
