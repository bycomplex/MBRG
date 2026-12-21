import { rmSync } from 'node:fs';
import { errorReply, readMatchMap } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { ANA, VIEWER, browser, signInAs } from './helpers/account-flow';
import { MAP_ID, rowPackage, seedVersion, versionId } from './helpers/private-match-kit';
import { createOwned, get, post, privateHarness, removeVolumes, signed } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import { creationBody } from './helpers/service-harness';

// Spec 052 T2.4 (FR-977, NFR-281): whoever holds the link of a private match reads the files and the name of the very version
// it is bound to; nothing else, and nothing of it is ever cached.

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const PKG = rowPackage(4);
const PRIVATE = 'private, no-store';

async function bound() {
  const { h, volume, discord } = await privateHarness();
  const owner = await signInAs(h, discord, ANA);
  seedVersion(h.base.store, volume, { owner: ANA.id, name: 'Secret Valley', pkg: PKG });
  const match = await createOwned(h, owner, 'r-1');
  return { h, volume, owner, match, base: `/matches/${match.matchId}/map` };
}

describe('the files of a private match by its link (FR-977)', () => {
  it('serves the bound bytes, signed out, after an edit and after the map is deleted', async () => {
    const { h, volume, owner, base } = await bound();
    seedVersion(h.base.store, volume, { owner: ANA.id, name: 'Edited', number: 2, pkg: rowPackage(6) });
    expect((await post(h, `/account/maps/${MAP_ID}/delete`, {}, signed(owner))).status).toBe(200);
    const name = await get(h, base);
    expect(readMatchMap(name.json())).toStrictEqual({ ok: true, value: { name: 'Secret Valley' } });
    expect(name.headers['cache-control']).toBe(PRIVATE);
    for (const [file, bytes, type] of [['map.json', PKG.map, 'application/json'], ['ids.png', PKG.ids, 'image/png'], ['presentation.json', PKG.presentation, 'application/json']] as const) {
      const reply = await get(h, `${base}/${file}`);
      expect([reply.status, reply.headers['content-type'], reply.headers['cache-control']]).toStrictEqual([200, type, PRIVATE]);
      expect(reply.bytes.equals(Buffer.from(bytes))).toBe(true);
    }
  });

  it('lets the viewer origin read it, with no credential allowed', async () => {
    const { h, base } = await bound();
    const reply = await get(h, `${base}/map.json`, { origin: VIEWER });
    expect(reply.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers unknown-map for a public match and for /maps of the private id, and unknown-match for no match', async () => {
    const { h, base } = await bound();
    const open = ((await post(h, '/matches', creationBody('p-1'))).json() as { matchId: string }).matchId;
    for (const path of [`/matches/${open}/map`, `/matches/${open}/map/map.json`, `/maps/${MAP_ID}/map.json`, `/maps/${MAP_ID}/flags.png`]) {
      const reply = await get(h, path);
      expect([reply.status, reply.json()], path).toStrictEqual([404, { kind: errorReply('unknown-map').kind }]);
    }
    for (const path of ['/matches/NOSUCHMATCH00000/map', '/matches/NOSUCHMATCH00000/map/ids.png']) {
      expect((await get(h, path)).json(), path).toStrictEqual({ kind: 'unknown-match' });
    }
    // No way to make anything with the link: the map stays its owner's.
    expect((await get(h, base)).status).toBe(200);
  });

  it('keeps the private cache header on every error, and never serves another name', async () => {
    const { h, volume, base, match } = await bound();
    const open = ((await post(h, '/matches', creationBody('p-1'))).json() as { matchId: string }).matchId;
    const cases: [string, Promise<{ status: number; headers: Record<string, unknown> }>][] = [
      ['another file', get(h, `${base}/provenance.json`)],
      ['a flag atlas', get(h, `${base}/flags.png`)],
      ['a path', get(h, `${base}/..%2Fmap.json`)],
      ['a query', get(h, `${base}/map.json?x=1`)],
      ['a public match', get(h, `/matches/${open}/map`)],
      ['no match', get(h, '/matches/NOSUCHMATCH00000/map/map.json')],
      ['a method', post(h, `${base}/map.json`, {})],
      ['a deeper path', get(h, `${base}/a/b`)],
    ];
    for (const [what, pending] of cases) {
      const reply = await pending;
      expect(reply.status, what).toBeGreaterThanOrEqual(400);
      expect(reply.headers['cache-control'], what).toBe(PRIVATE);
    }
    rmSync(volume.versionDir(MAP_ID, versionId(1)), { recursive: true });
    const gone = await get(h, `/matches/${match.matchId}/map/map.json`);
    expect([gone.status, gone.headers['cache-control']]).toStrictEqual([503, PRIVATE]);
    // Other paths keep their header.
    expect((await get(h, `/matches/${match.matchId}`)).headers['cache-control']).toBe('no-store');
    expect((await get(h, '/account/profile', browser(undefined))).headers['cache-control']).toBe('no-store');
  });
});
