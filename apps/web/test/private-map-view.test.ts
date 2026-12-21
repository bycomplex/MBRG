// Spec 052 FR-977, NFR-289: the viewer reads a private match's map by the match link and never shows the id of the map; a predefined map
// is asked for exactly as before.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProfileReply, PublicMatch } from '@mbrg/protocol';
import { mapCatalogCard, mapDisplayName } from '../src/core/map-catalog';
import { mapSourceOf, type MapSource } from '../src/core/map-source';
import { profileViewOf } from '../src/core/profile-view';
import { STRINGS } from '../src/core/strings';
import { createLiveNet, createPlayNet, type DigestApi, type FetchLike, type LiveNet, type PlayNet } from '../src/ui/live-net';
import { showLobby } from '../src/ui/play-lobby';
import { openProfileModal } from '../src/ui/profile-modal';
import { FakeDocument, asDocument, asElement } from './helpers/fake-dom';
import { MATCH_ID } from './helpers/scripted-match';

afterEach(() => vi.unstubAllGlobals());

const BASE = 'https://mbrg.test';
const MAP_ID = `u-${'a'.repeat(26)}`;
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const DIGEST: DigestApi = { available: () => true, sha256Hex: async () => 'd' };

function recorder(reply: (url: string) => Response = () => new Response('{}')): { fetch: FetchLike; asked: string[]; credentials: unknown[] } {
  const asked: string[] = [];
  const credentials: unknown[] = [];
  return {
    asked,
    credentials,
    fetch: async (url, init) => {
      asked.push(url.slice(BASE.length));
      credentials.push(init?.credentials);
      return reply(url);
    },
  };
}

describe('FR-977 where the files of a map are read from', () => {
  it('FR-977 a private map goes by the match link and every other map by its own address', () => {
    expect(mapSourceOf({ matchId: MATCH_ID, mapId: MAP_ID })).toStrictEqual({ matchId: MATCH_ID });
    expect(mapSourceOf({ matchId: MATCH_ID, mapId: 'world-countries' })).toStrictEqual({ mapId: 'world-countries' });
  });

  const cases: readonly [string, MapSource, string][] = [
    ['NFR-289 predefined', { mapId: 'dev' }, '/maps/dev'],
    ['FR-977 private', { matchId: MATCH_ID }, `/matches/${MATCH_ID}/map`],
  ];
  for (const [name, source, path] of cases) {
    it(`${name}: map files, flag atlas and preview, in the same order and without credentials`, async () => {
      const seen = recorder(() => new Response('{}'));
      const live = createLiveNet({ base: BASE, fetch: seen.fetch, digest: DIGEST });
      await live.readMapFiles(source, 'd');
      await live.readFlagAtlas(source, { file: 'flags.png', width: 64, height: 42, columns: 4, count: 6, sha256: 'd' });
      const play = createPlayNet({ base: BASE, fetch: seen.fetch });
      await play.mapPreviewData!(source);
      await play.mapCounts!(source);
      expect(seen.asked).toStrictEqual([
        `${path}/map.json`,
        `${path}/ids.png`,
        `${path}/presentation.json`,
        `${path}/flags.png?v=d`,
        `${path}/map.json`,
        `${path}/ids.png`,
        `${path}/map.json`,
      ]);
      expect(new Set(seen.credentials)).toStrictEqual(new Set(['omit']));
    });
  }

  it('FR-977 the name of a private map is read by the match link, and a refusal or another body gives none', async () => {
    const seen = recorder(() => new Response(JSON.stringify({ name: 'Mi mapa' })));
    expect(await createPlayNet({ base: BASE, fetch: seen.fetch }).matchMap!(MATCH_ID)).toBe('Mi mapa');
    expect(seen.asked).toStrictEqual([`/matches/${MATCH_ID}/map`]);
    expect(seen.credentials).toStrictEqual(['omit']);
    const gone = recorder(() => new Response('{"error":"unknown-map"}', { status: 404 }));
    expect(await createPlayNet({ base: BASE, fetch: gone.fetch }).matchMap!(MATCH_ID)).toBeUndefined();
    expect(await createPlayNet({ base: BASE, fetch: gone.fetch }).matchMap!('../me')).toBeUndefined();
    expect(gone.asked).toHaveLength(1);
  });
});

const profile: ProfileReply = {
  discordId: '123456789012345678',
  name: 'Elena',
  createdAt: 0,
  stats: { matchesPlayed: 2, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 },
  recentMatches: [
    { matchId: 'match00000000001', mapId: MAP_ID, mapName: 'Mi mapa', finishedAt: 0, playerCount: 2, rank: 1, points: 0, correct: 0, scored: 0 },
    { matchId: 'match00000000002', mapId: MAP_ID, finishedAt: 0, playerCount: 2, rank: 1, points: 0, correct: 0, scored: 0 },
  ],
};

describe('FR-977 no private map id is ever shown', () => {
  it('FR-977 catalog names fall back to a generic label', () => {
    expect(mapDisplayName(MAP_ID)).toBe(STRINGS.mapPrivate);
    expect(mapCatalogCard(MAP_ID).name).toBe(STRINGS.mapPrivate);
    expect(mapDisplayName('retired-map')).toBe('retired-map');
  });

  it('FR-976 profile rows show the name the server sends, and their previews are read by each match link', async () => {
    expect(profileViewOf(profile).recent.map((row) => row.mapName)).toStrictEqual(['Mi mapa', STRINGS.mapPrivate]);
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    const sources: MapSource[] = [];
    const net = { profile: async () => ({ ok: true, value: profile }) } as unknown as PlayNet;
    openProfileModal({
      net,
      host: asElement(host),
      doc: asDocument(doc),
      loadPreview: async (source) => {
        sources.push(source);
        return { url: undefined, counts: undefined };
      },
    });
    await tick();
    await tick();
    expect(sources).toStrictEqual([{ matchId: 'match00000000001' }, { matchId: 'match00000000002' }]);
    expect(host.all().map((e) => e.textContent).join(' ')).not.toContain('u-aaa');
  });

  const lobbyOf = async (mapId: string, matchMap: (matchId: string) => Promise<string | undefined>) => {
    const doc = new FakeDocument();
    const panel = doc.createElement('div');
    panel.id = 'panel';
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720, addEventListener: () => undefined });
    const match = { matchId: MATCH_ID, mapId, playerCount: 1, timing: 'manual', stage: 'lobby', state: 'lobby' } as unknown as PublicMatch;
    const net = { players: async () => ({ ok: true, value: [] }), me: async () => ({ ok: false, outcome: 'network' }), matchMap } as unknown as PlayNet;
    const live = { readPublic: async () => ({ ok: true, value: match }), openStream: () => new Promise(() => {}) } as unknown as LiveNet;
    showLobby({
      matchId: MATCH_ID,
      net,
      live,
      after: () => () => undefined,
      player: { playerId: 'player:Ab3_x-9.Qz1k', token: 'T0kenT0kenT0kenT0kenT0kenT0ken_-' },
      hostToken: undefined,
      pageUrl: 'https://mbrg.test/',
      makeId: () => 'req-lobby',
      onStarted: () => undefined,
      onExpired: () => undefined,
    });
    await tick();
    await tick();
    return panel.all().map((e) => e.textContent).join('\n');
  };

  it('FR-977 the lobby of a private match shows the name of its map, or the generic label, never the id', async () => {
    const asked: string[] = [];
    const named = await lobbyOf(MAP_ID, async (id) => {
      asked.push(id);
      return 'Mi mapa';
    });
    expect(asked).toStrictEqual([MATCH_ID]);
    expect(named).toContain('Mi mapa');
    expect(named).not.toContain('u-aaa');
    const unnamed = await lobbyOf(MAP_ID, async () => undefined);
    expect(unnamed).toContain(STRINGS.mapPrivate);
    expect(unnamed).not.toContain('u-aaa');
  });

  it('NFR-289 the lobby of a predefined match asks for no map name', async () => {
    let asked = 0;
    const text = await lobbyOf('world-countries', async () => {
      asked += 1;
      return undefined;
    });
    expect(asked).toBe(0);
    expect(text).toContain(STRINGS.createMapWorldCountries);
  });
});
