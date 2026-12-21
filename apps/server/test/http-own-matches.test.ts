import { rmSync } from 'node:fs';
import { errorReply } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { ANA, BEN, browser, signInAs } from './helpers/account-flow';
import { bearerHeader, request } from './helpers/http-client';
import { MAP_ID, rowPackage, seedVersion, versionId } from './helpers/private-match-kit';
import { RULES, TIMING, create, createPath, errorOf, post, privateHarness, removeVolumes, signed } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import { OPERATOR, creationBody } from './helpers/service-harness';

// Spec 052 T2.2 (FR-952, FR-953, FR-976): the owner creates a match on an own map over the wire; it is bound to the active
// version in the same transaction, under the timing limits, caps and memo rules of a public creation.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

describe('a match on an own map (FR-952, FR-953, FR-976)', () => {
  it('creates a lobby bound to the active version, which starts and keeps that version after an edit', async () => {
    const { h, volume, discord } = await privateHarness();
    const token = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    const reply = await create(h, token, 'r-1');
    expect(reply.status).toBe(201);
    const made = reply.json() as { matchId: string; hostToken: string; match: Record<string, unknown> };
    expect(made.match).toMatchObject({ mapId: MAP_ID, stage: 'lobby', totalRounds: 3 });
    expect(h.base.store.matchVersion(made.matchId)!.id).toBe(versionId(1));
    expect(h.base.store.getMatch(made.matchId)!.match.mapDigest).toBe(h.base.store.mapVersion(versionId(1))!.digest);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(6), number: 2 });
    expect((await post(h, `/matches/${made.matchId}/start`, {}, bearerHeader(made.hostToken))).status).toBe(200);
    expect(h.base.store.getMatch(made.matchId)!.match.stage).toBe('phase-1');
    expect(h.base.service.advance({ credential: OPERATOR, matchId: made.matchId, body: { round: 1, step: 'phase-1-close' } }).ok).toBe(true);
  });

  it('replays the same request id and content, and refuses it for other content', async () => {
    const { h, volume, discord } = await privateHarness();
    const token = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    const first = await create(h, token, 'r-1');
    const again = await create(h, token, 'r-1');
    expect(again.text).toBe(first.text);
    expect(h.base.store.openLobbyCount()).toBe(1);
    expect(errorOf(await post(h, createPath(MAP_ID), { timing: { ...TIMING, i: 121 }, requestId: 'r-1' }, signed(token)))).toBe('request-id-reused');
  });

  it('refuses signed out, another account, a deleted, unknown or malformed map and a pending edit, storing nothing', async () => {
    const { h, volume, discord } = await privateHarness();
    const owner = await signInAs(h, discord, ANA);
    const other = await signInAs(h, discord, BEN);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    expect((await create(h, undefined, 'r-1')).status).toBe(401);
    const unknown = (await create(h, owner, 'r-2', `u-${'z'.repeat(26)}`)).text;
    expect(JSON.parse(unknown)).toStrictEqual({ kind: errorReply('unknown-map').kind });
    for (const [token, mapId] of [[other, MAP_ID], [owner, 'dev'], [owner, 'u-short']] as const) {
      expect((await create(h, token, 'r-3', mapId)).text).toBe(unknown);
    }
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(6), number: 2, pointer: 'pending' });
    expect(errorOf(await create(h, owner, 'r-4'))).toBe('map-edit-pending');
    h.base.store.transaction(() => h.base.store.markMapDeleted(MAP_ID, 1));
    expect((await create(h, owner, 'r-5')).text).toBe(unknown);
    expect(h.base.store.openLobbyCount()).toBe(0);
  });

  it('keeps the timing limits, the lobby cap, the body shape and the origin rule', async () => {
    const { h, volume, discord } = await privateHarness({}, true, { ...RULES, maxOpenLobbies: 2 });
    const token = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    expect((await post(h, createPath(MAP_ID), { timing: { i: 29, l1: 10, l2: 5 }, requestId: 'r-1' }, signed(token))).json()).toMatchObject({ kind: 'invalid-timing', items: ['e'] });
    expect((await post(h, createPath(MAP_ID), { timing: 'manual', requestId: 'r-1' }, signed(token))).json()).toMatchObject({ kind: 'invalid-timing' });
    for (const member of ['mapId', 'joinPolicy', 'community']) {
      expect((await create(h, token, 'r-1', MAP_ID, { [member]: 'x' })).json()).toMatchObject({ kind: 'invalid-request', items: [member] });
    }
    const noOrigin = await request(h.port, { method: 'POST', path: createPath(MAP_ID), headers: { 'content-type': 'application/json', ...browser(token, null) }, body: JSON.stringify({ timing: TIMING, requestId: 'r-1' }) });
    expect(errorOf(noOrigin)).toBe('forbidden-origin');
    expect((await create(h, token, 'r-1')).status).toBe(201);
    expect((await create(h, token, 'r-2')).status).toBe(201);
    expect(errorOf(await create(h, token, 'r-3'))).toBe('too-many-matches');
  });

  it('answers unavailable when the bound package cannot be read', async () => {
    const { h, volume, discord } = await privateHarness();
    const token = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: rowPackage(4) });
    rmSync(volume.versionDir(MAP_ID, versionId(1)), { recursive: true });
    expect(errorOf(await create(h, token, 'r-1'))).toBe('unavailable');
    expect(h.base.store.openLobbyCount()).toBe(0);
  });

  it('has no such route while the switch is off, and POST /matches does not know a u- id', async () => {
    const off = await privateHarness({}, false);
    const token = await signInAs(off.h, off.discord, ANA);
    seedVersion(off.h.base.store, off.volume, { owner: ANA.id, pkg: rowPackage(4) });
    expect(errorOf(await create(off.h, token, 'r-1'))).toBe('unknown-path');
    const on = await privateHarness();
    seedVersion(on.h.base.store, on.volume, { owner: ANA.id, pkg: rowPackage(4) });
    for (const headers of [{}, bearerHeader(OPERATOR)]) {
      expect(errorOf(await post(on.h, '/matches', creationBody('r-1', { mapId: MAP_ID }), headers))).toBe('unknown-map');
    }
  });
});
