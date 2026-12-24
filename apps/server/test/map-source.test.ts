import { mapDigestBytes } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256Bytes } from '../src/service/ids';
import { VALIDATION_ITEMS, validatePackage } from '../src/service/package-validation';
import type { ValidationLimits } from '../src/service/package-validation';
import { ANA, browser, signInAs } from './helpers/account-flow';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { MAP_ID, rowPackage, seedVersion } from './helpers/private-match-kit';
import { createOwned, finish, get, post, privateHarness, removeVolumes, signed, start } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import { bytesOf, frameOf, gridPackage } from './helpers/user-map-kit';
import type { GridPackage } from './helpers/user-map-kit';

// Spec 052 FR-987: the optional `source` code of the presentation data on the server: what an upload may say, and that no edit
// path invents one or drops it without a reason.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const LIMITS: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
const presentationOf = (pkg: GridPackage): Record<string, unknown> => JSON.parse(new TextDecoder().decode(pkg.presentation)) as Record<string, unknown>;
const sourced = (pkg: GridPackage, source: unknown): GridPackage => ({ ...pkg, presentation: bytesOf(JSON.stringify({ ...presentationOf(pkg), source })) });
const digestOf = (pkg: GridPackage): string => sha256Bytes(mapDigestBytes({ 'map.json': pkg.map, 'ids.png': pkg.ids, 'presentation.json': pkg.presentation }));

describe('spec 052 FR-987 what an upload may say about its data', () => {
  const pkg = gridPackage({ cols: 3, rows: 2, cell: 4 });

  it('FR-987 a package without the field is as before: accepted, its files and its digest untouched', async () => {
    const verdict = await validatePackage(frameOf(pkg), LIMITS);
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.digest).toBe(digestOf(pkg));
    expect(Buffer.from(verdict.files['presentation.json']).equals(Buffer.from(pkg.presentation))).toBe(true);
  });

  it('FR-987 each code of the closed list is accepted and stored as sent', async () => {
    for (const source of ['natural-earth', 'cliopatria']) {
      const named = sourced(pkg, source);
      const verdict = await validatePackage(frameOf(named), LIMITS);
      expect(verdict.ok, source).toBe(true);
      if (verdict.ok) expect(Buffer.from(verdict.files['presentation.json']).equals(Buffer.from(named.presentation))).toBe(true);
    }
  });

  it('FR-987 anything else is refused: a text of the user\'s own, another type, an empty value', async () => {
    expect(VALIDATION_ITEMS).toContain('invalid-source');
    for (const source of ['mi-fuente', 'Natural Earth', '', 'toString', 5, true, null, ['natural-earth'], { name: 'natural-earth' }]) {
      expect(await validatePackage(frameOf(sourced(pkg, source)), LIMITS), JSON.stringify(source)).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['invalid-source'] });
    }
  });
});

describe('spec 052 FR-987 edits of a map that names its source', () => {
  const named = sourced(rowPackage(4), 'natural-earth');

  async function rig() {
    const { h, volume, discord } = await privateHarness({}, true);
    const owner = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: named });
    const reimport = (pkg: GridPackage): Promise<ClientReply> =>
      request(h.port, { method: 'POST', path: `/account/maps/${MAP_ID}/versions`, headers: { 'content-type': 'application/octet-stream', ...browser(owner) }, body: Buffer.from(frameOf(pkg)) });
    const read = async (path: string): Promise<unknown> => {
      const reply = await get(h, path, browser(owner));
      expect(reply.status, reply.text).toBe(200);
      return (reply.json() as { source?: unknown }).source;
    };
    return { h, owner, reimport, active: () => read(`/account/maps/${MAP_ID}/files/presentation.json`), played: (matchId: string) => read(`/matches/${matchId}/map/presentation.json`) };
  }

  it('FR-987 a re-import from the user\'s own file names none; the match already running keeps the one it started with', async () => {
    const r = await rig();
    const m = await createOwned(r.h, r.owner, 'r-1');
    await start(r.h, m);
    expect((await r.reimport(rowPackage(6))).status).toBe(201);
    // Waiting: the map is still the named one, for the list and for the match.
    expect(await r.active()).toBe('natural-earth');
    expect(await r.played(m.matchId)).toBe('natural-earth');
    finish(r.h, m.matchId);
    expect(await r.active()).toBeUndefined();
    expect(await r.played(m.matchId)).toBe('natural-earth');
  });

  it('FR-987 a discarded edit leaves the source as it was', async () => {
    const r = await rig();
    await createOwned(r.h, r.owner, 'r-1');
    expect((await r.reimport(rowPackage(6))).status).toBe(201);
    expect((await post(r.h, `/account/maps/${MAP_ID}/discard`, {}, signed(r.owner))).status).toBe(200);
    expect(await r.active()).toBe('natural-earth');
  });

  it('FR-987 a re-import that names a source keeps it, and an invented one is refused without touching the map', async () => {
    const r = await rig();
    const refused = await r.reimport(sourced(rowPackage(6), 'mi-fuente'));
    expect(refused.status).toBe(422);
    expect(refused.text).toContain('invalid-source');
    expect(await r.active()).toBe('natural-earth');
    expect((await r.reimport(sourced(rowPackage(6), 'cliopatria'))).status).toBe(201);
    expect(await r.active()).toBe('cliopatria');
  });
});
