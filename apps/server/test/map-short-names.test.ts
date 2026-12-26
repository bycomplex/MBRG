import { afterEach, describe, expect, it } from 'vitest';
import { validatePackage } from '../src/service/package-validation';
import type { ValidationLimits } from '../src/service/package-validation';
import { ANA, browser, signInAs } from './helpers/account-flow';
import { request } from './helpers/http-client';
import type { ClientReply } from './helpers/http-client';
import { MAP_ID, digestOf, rowPackage, seedVersion } from './helpers/private-match-kit';
import { createOwned, finish, get, post, privateHarness, removeVolumes, signed, start } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import { bytesOf, frameOf } from './helpers/user-map-kit';
import type { GridPackage } from './helpers/user-map-kit';

// Spec 052 FR-989 on the server: which short names an upload may carry, and that no edit path leaves a stale one.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const LIMITS: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
type Factions = { id: number; name: string; shortName?: unknown }[];
const presentationOf = (pkg: GridPackage): { factions: Factions } => JSON.parse(new TextDecoder().decode(pkg.presentation)) as { factions: Factions };
/** The package with these short names on its first factions, in faction order. */
const shortened = (pkg: GridPackage, ...shorts: unknown[]): GridPackage => {
  const data = presentationOf(pkg);
  shorts.forEach((shortName, i) => {
    data.factions[i]!.shortName = shortName;
  });
  return { ...pkg, presentation: bytesOf(JSON.stringify(data)) };
};

describe('spec 052 FR-989 what an upload may say', () => {
  const pkg = rowPackage(3);

  it('FR-989 a package without the field is as before: same files, same digest', async () => {
    const verdict = await validatePackage(frameOf(pkg), LIMITS);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(verdict.digest).toBe(digestOf(pkg));
    expect(Buffer.from(verdict.files['presentation.json']).equals(Buffer.from(pkg.presentation))).toBe(true);
  });

  it('FR-989 short names that can be drawn are stored as sent', async () => {
    const named = shortened(pkg, 'Uno', 'Dos', 'Faction 3');
    const verdict = await validatePackage(frameOf(named), LIMITS);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(Buffer.from(verdict.files['presentation.json']).equals(Buffer.from(named.presentation))).toBe(true);
  });

  it('FR-989 a value that is no name is refused', async () => {
    for (const shortName of ['', ' Uno', 'x'.repeat(81), 5, null, ['Uno']]) {
      expect(await validatePackage(frameOf(shortened(pkg, shortName)), LIMITS), JSON.stringify(shortName)).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['invalid-short-name'] });
    }
  });

  it('FR-989 two factions never draw one label: a repeated short name, or the name of another faction', async () => {
    for (const shorts of [['Uno', 'Uno'], ['Faction 2'], ['Faction 3', 'Dos']]) {
      expect(await validatePackage(frameOf(shortened(pkg, ...shorts)), LIMITS), shorts.join()).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['duplicate-short-name'] });
    }
  });
});

describe('spec 052 FR-989 edits of a map with short names', () => {
  const named = shortened(rowPackage(4), 'Uno');

  async function rig() {
    const { h, volume, discord } = await privateHarness({}, true);
    const owner = await signInAs(h, discord, ANA);
    seedVersion(h.base.store, volume, { owner: ANA.id, pkg: named });
    const reimport = (pkg: GridPackage): Promise<ClientReply> =>
      request(h.port, { method: 'POST', path: `/account/maps/${MAP_ID}/versions`, headers: { 'content-type': 'application/octet-stream', ...browser(owner) }, body: Buffer.from(frameOf(pkg)) });
    const read = async (path: string): Promise<(unknown | undefined)[]> => {
      const reply = await get(h, path, browser(owner));
      expect(reply.status, reply.text).toBe(200);
      return (reply.json() as { factions: Factions }).factions.map((f) => f.shortName);
    };
    return { h, owner, reimport, active: () => read(`/account/maps/${MAP_ID}/files/presentation.json`), played: (matchId: string) => read(`/matches/${matchId}/map/presentation.json`) };
  }

  const none = [undefined, undefined, undefined, undefined];
  const first = ['Uno', undefined, undefined, undefined];

  it('FR-989 a re-import replaces the whole presentation: no short name stays behind, and a running match keeps its own', async () => {
    const r = await rig();
    const m = await createOwned(r.h, r.owner, 'r-1');
    await start(r.h, m);
    expect((await r.reimport(rowPackage(4))).status).toBe(201);
    // Pending while the match runs.
    expect(await r.active()).toStrictEqual(first);
    finish(r.h, m.matchId);
    expect(await r.active()).toStrictEqual(none);
    expect(await r.played(m.matchId)).toStrictEqual(first);
  });

  it('FR-989 a pending edit that renames keeps the match and, discarded, the map as they were', async () => {
    const r = await rig();
    const m = await createOwned(r.h, r.owner, 'r-1');
    expect((await r.reimport(shortened(rowPackage(4), undefined, 'Dos'))).status).toBe(201);
    expect(await r.played(m.matchId)).toStrictEqual(first);
    expect((await post(r.h, `/account/maps/${MAP_ID}/discard`, {}, signed(r.owner))).status).toBe(200);
    expect(await r.active()).toStrictEqual(first);
  });

  it('FR-989 a re-import with a repeated short name is refused without touching the map', async () => {
    const r = await rig();
    const refused = await r.reimport(shortened(rowPackage(4), 'Uno', 'Uno'));
    expect(refused.status).toBe(422);
    expect(refused.text).toContain('duplicate-short-name');
    expect(await r.active()).toStrictEqual(first);
  });
});
