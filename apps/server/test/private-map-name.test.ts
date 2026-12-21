// A map name typed decomposed (NFD, as macOS does) is stored and served composed (NFC): every reader of the name accepts only NFC.
import { UPLOAD_MAGIC, UPLOAD_PREFIX_LENGTH, readMatchMap, readOwnMap, readOwnMapList, readProfile } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { ANA, browser, signInAs } from './helpers/account-flow';
import { request } from './helpers/http-client';
import { rowPackage } from './helpers/private-match-kit';
import { createOwned, finish, get, post, privateHarness, removeVolumes, start } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';

afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

const NFC = 'Espa\u00f1a';
const NFD = 'Espan\u0303a';

/** An upload body whose header carries the name exactly as given, whatever the client encoder would do with it. */
function rawFrame(name: string): Uint8Array {
  const pkg = rowPackage(4);
  const files = [['map.json', pkg.map], ['ids.png', pkg.ids], ['presentation.json', pkg.presentation]] as const;
  const header = JSON.stringify({ name, files: files.map(([file, bytes]) => ({ name: file, size: bytes.length })) }).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const prefix = Buffer.alloc(UPLOAD_PREFIX_LENGTH);
  prefix.write(UPLOAD_MAGIC, 'ascii');
  prefix.writeUInt32BE(header.length, UPLOAD_MAGIC.length);
  return Buffer.concat([prefix, Buffer.from(header, 'ascii'), ...files.map(([, bytes]) => bytes)]);
}

describe('a decomposed map name (FR-963, FR-976, FR-977)', () => {
  it('is composed in the upload reply, the own map list, the match link and the profile of a player', async () => {
    const { h, discord } = await privateHarness();
    const owner = await signInAs(h, discord, ANA);
    expect(NFD).not.toBe(NFC);
    const sent = await request(h.port, { method: 'POST', path: '/account/maps', headers: { 'content-type': 'application/octet-stream', ...browser(owner) }, body: Buffer.from(rawFrame(NFD)) });
    expect(sent.status, sent.text).toBe(201);
    const uploaded = readOwnMap(sent.json());
    if (!uploaded.ok) throw new Error(sent.text);
    expect(uploaded.value.name).toBe(NFC);

    const list = await get(h, '/account/maps', browser(owner));
    expect(list.status, list.text).toBe(200);
    const read = readOwnMapList(list.json());
    expect(read.ok && read.value.items.map((m) => m.name)).toStrictEqual([NFC]);

    const match = await createOwned(h, owner, 'nfd-match', uploaded.value.id);
    const map = await get(h, `/matches/${match.matchId}/map`);
    expect(map.status, map.text).toBe(200);
    expect(readMatchMap(map.json())).toStrictEqual({ ok: true, value: { name: NFC } });

    const joined = await post(h, `/matches/${match.matchId}/players`, { requestId: 'owner-joins' }, browser(owner));
    expect(joined.status, joined.text).toBe(201);
    await start(h, match);
    const token = (joined.json() as { playerToken: string }).playerToken;
    const predicted = await post(h, `/matches/${match.matchId}/predictions`, { kind: 'winner', faction: 1, playerId: ANA.id }, { authorization: `Bearer ${token}` });
    expect(predicted.status, predicted.text).toBe(200);
    finish(h, match.matchId);
    const profile = await get(h, '/account/profile', browser(owner));
    expect(profile.status, profile.text).toBe(200);
    const shown = readProfile(profile.json());
    expect(shown.ok && shown.value.recentMatches.map((m) => m.mapName)).toStrictEqual([NFC]);
  });
});
