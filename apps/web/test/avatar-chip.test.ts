import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeaderboardRow, Me, PhaseWinner, PlayerListItem, PlayerResult, SubmissionBody } from '@mbrg/protocol';
import { avatarUrl } from '../src/core/account';
import { boardAfterPage, boardBegin, boardRefresh, nextFetch } from '../src/core/board-model';
import type { LiveModel } from '../src/core/live-model';
import type { LivePanelView } from '../src/core/live-view';
import type { PlayerCredentials } from '../src/core/play-token';
import { initialPlayFor, playHud, withBoardState, withScores, type PlayHud, type PlayState } from '../src/core/play-view';
import type { PlayNet, PlayRead } from '../src/ui/live-net';
import { CHIP_AVATAR_PX, createLivePanel, type HudView } from '../src/ui/live-panel';
import { createPlaySession } from '../src/ui/play-session';
import { FakeDocument, FakeElement, asElement } from './helpers/fake-dom';
import { Driver, MATCH_ID, eventsOfRound, scripted } from './helpers/scripted-match';

// Spec 049 T7 (FR-847..FR-851): avatar in the in-match top bar player badge on desktop and mobile, with initial fallback.

afterEach(() => vi.unstubAllGlobals());

const DISCORD_ID = '123456789012345678';
const DISCORD_PLAYER = `discord:${DISCORD_ID}`;
const ANON_PLAYER = 'player:Ab3_x-9.Qz1k';
const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const HASH2 = 'a_00112233445566778899aabbccddeeff';
const URL1 = avatarUrl(DISCORD_ID, HASH) as string;
const URL2 = avatarUrl(DISCORD_ID, HASH2) as string;
const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0ken_-';
const factions = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `F${i + 1}` }));
const idle = { revealing: false, absorbing: false };
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function liveModel(): Promise<LiveModel> {
  const s = await scripted();
  const d = new Driver(s, MATCH_ID);
  await d.load(0);
  await d.events(eventsOfRound(s, 1).slice(0, 1));
  return d.model;
}

const withBoard = (state: PlayState, items: readonly LeaderboardRow[], next?: string): PlayState => {
  const started = boardRefresh(state.board);
  const read = nextFetch(started)!;
  return withBoardState(state, boardAfterPage(boardBegin(started), read, { items, ...(next === undefined ? {} : { next }) }));
};

const row = (rank: number, playerId: string, name: string, avatar?: string): LeaderboardRow => ({
  rank,
  playerId,
  total: 10,
  correctVictims: 1,
  correctAbsorbers: 0,
  correctWinner: 0,
  name,
  ...(avatar === undefined ? {} : { avatar }),
});

describe('FR-847 FR-851 playHud computes chipAvatar for the in-match top bar badge', () => {
  it('FR-847 uses the account avatar before the board loads and threads it to the pinned own row', async () => {
    const model = await liveModel();
    const state = withBoard(withScores(initialPlayFor(DISCORD_PLAYER), { total: 0, items: [], name: 'Elena' }), [row(1, ANON_PLAYER, 'Zoe')]);
    const out = playHud({ state, model, player: { playerId: DISCORD_PLAYER }, factions, revealing: false, at: 0, avatar: HASH });
    expect(out.chipAvatar).toStrictEqual({ url: URL1, initial: 'E' });
    expect(out.board?.mine?.row.avatar).toStrictEqual({ url: URL1, initial: 'E' });
  });

  it('FR-846 FR-847 prefers the live board row avatar once listed (reflects updates and immediate account deletion)', async () => {
    const model = await liveModel();
    const updated = withBoard(initialPlayFor(DISCORD_PLAYER), [row(1, DISCORD_PLAYER, 'Elena', HASH2)]);
    expect(playHud({ state: updated, model, player: { playerId: DISCORD_PLAYER }, factions, revealing: false, at: 0, avatar: HASH }).chipAvatar).toStrictEqual({
      url: URL2,
      initial: 'E',
    });
    const deleted = withBoard(initialPlayFor(DISCORD_PLAYER), [row(1, DISCORD_PLAYER, 'Elena')]);
    expect(playHud({ state: deleted, model, player: { playerId: DISCORD_PLAYER }, factions, revealing: false, at: 0, avatar: HASH }).chipAvatar).toStrictEqual({
      url: undefined,
      initial: 'E',
    });
  });

  it('FR-847 FR-851 anonymous players and Discord players without an avatar get initial fallback only', async () => {
    const model = await liveModel();
    const noAvatar = playHud({ state: initialPlayFor(DISCORD_PLAYER), model, player: { playerId: DISCORD_PLAYER }, factions, revealing: false, at: 0 });
    expect(noAvatar.chipAvatar).toStrictEqual({ url: undefined, initial: '1' });
    const anon = playHud({ state: withScores(initialPlayFor(ANON_PLAYER), { total: 5, items: [], name: 'Ana' }), model, player: { playerId: ANON_PLAYER }, factions, revealing: false, at: 0, avatar: HASH });
    expect(anon.chipAvatar).toStrictEqual({ url: undefined, initial: 'A' });
    const spectator = playHud({ state: initialPlayFor(''), model, player: undefined, factions, revealing: false, at: 0, avatar: HASH });
    expect(spectator.chipAvatar).toBeUndefined();
  });
});

function fakeNet(script: { me?: PlayRead<Me>; rows?: LeaderboardRow[]; name?: string } = {}): { net: PlayNet; meCalls: number } {
  const state = { meCalls: 0 };
  const no = (): never => {
    throw new Error('not used');
  };
  const net: PlayNet = {
    config: no,
    create: no,
    join: no,
    joinAsAccount: no,
    signOut: no,
    deleteAccount: no,
    profile: no,
    ownMaps: no,
    ownMapPreviewData: no,
    uploadOwnMap: no,
    uploadOwnMapVersion: no,
    discardOwnMapEdit: no,
    deleteOwnMap: no,
    createOnOwnMap: no,
    start: no,
    async players() {
      return no();
    },
    async me() {
      state.meCalls += 1;
      return script.me ?? { ok: true, value: { signedIn: false } };
    },
    async submit(_m, _t, _b: SubmissionBody) {
      return no();
    },
    async ownPredictions() {
      return { ok: true, value: [] };
    },
    async playerResults() {
      return { ok: true, value: { total: 10, items: [] as PlayerResult[], name: script.name ?? 'Elena' } };
    },
    async leaderboardPage() {
      return { ok: true, value: { items: script.rows ?? [] } };
    },
    async playersPage() {
      return { ok: true, value: { items: [] as PlayerListItem[] } };
    },
    async winners() {
      return { ok: true, value: [] as PhaseWinner[] };
    },
  };
  return { net, get meCalls() { return state.meCalls; } };
}

describe('FR-847 FR-851 createPlaySession loads the signed-in account avatar without touching anonymous play', () => {
  it('FR-847 reads /me once for a discord: player and populates chipAvatar even before the row is on the board', async () => {
    const model = await liveModel();
    const fake = fakeNet({ me: { ok: true, value: { signedIn: true, discordId: DISCORD_ID, name: 'Elena', avatar: HASH, admin: false } } });
    let changes = 0;
    const player: PlayerCredentials = { playerId: DISCORD_PLAYER, token: TOKEN };
    const session = createPlaySession({ matchId: MATCH_ID, net: fake.net, player, factions, pageUrl: 'https://mbrg.test/', makeId: () => 'req-1', changed: () => void (changes += 1) });
    session.view(model, 0, idle);
    await tick();
    await tick();
    expect(fake.meCalls).toBe(1);
    expect(changes).toBeGreaterThan(0);
    expect(session.view(model, 0, idle).chipAvatar).toStrictEqual({ url: URL1, initial: 'E' });
  });

  it('FR-851 never calls /me for an anonymous player and keeps initial fallback', async () => {
    const model = await liveModel();
    const fake = fakeNet({ name: 'Ana' });
    const player: PlayerCredentials = { playerId: ANON_PLAYER, token: TOKEN };
    const session = createPlaySession({ matchId: MATCH_ID, net: fake.net, player, factions, pageUrl: 'https://mbrg.test/', makeId: () => 'req-1', changed: () => undefined });
    session.view(model, 0, idle);
    await tick();
    await tick();
    expect(fake.meCalls).toBe(0);
    expect(session.view(model, 0, idle).chipAvatar).toStrictEqual({ url: undefined, initial: 'A' });
  });
});

function mountPanel(width: number): { doc: FakeDocument; root: FakeElement; update: (play?: Partial<PlayHud>) => void } {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { innerWidth: width, innerHeight: 800, addEventListener: () => undefined });
  const container = doc.createElement('div');
  const panel = createLivePanel(asElement(container), new Map(), {
    onNavigate: () => undefined,
    onReset: () => undefined,
    onSkip: () => undefined,
    onArchive: () => undefined,
    onMinimap: () => undefined,
    onMinimapZoom: () => undefined,
    onMinimapPinch: () => undefined,
    onBannerDismiss: () => undefined,
  });
  const view: LivePanelView = { round: 'R1', stage: '', countdown: undefined, victim: undefined, winner: undefined, halt: undefined, notice: undefined, mismatch: undefined, legend: [], controls: undefined };
  const update = (play: Partial<PlayHud> = {}): void => {
    const hud: HudView = {
      bar: { round: 'R1', phase: 'Fase 1', alive: 5, countdown: '0:30', chip: undefined },
      state: 'live',
      card: undefined,
      live: undefined,
      band: undefined,
      track: { items: [] },
      rows: [],
      chronicle: [],
      play: {
        chip: 'Elena · 10 pts · 1.º',
        chipParts: { name: 'Elena', stats: '10 pts · 1.º' },
        chipAvatar: { url: URL1, initial: 'E' },
        predict: undefined,
        result: undefined,
        board: undefined,
        champion: undefined,
        winners: new Map(),
        ...play,
      },
    };
    panel.update(view, hud);
  };
  return { doc, root: container.children[0]!, update };
}

describe('FR-847..FR-851 NFR-240 NFR-244 in-match top bar player badge DOM', () => {
  it.each([
    ['desktop', 1280, 'desk'],
    ['mobile', 390, 'phone'],
  ])('FR-847 FR-848 renders the Discord avatar image on %s with no-referrer, lazy, async, alt="" and explicit size', (_label, width, layout) => {
    const { root, update } = mountPanel(width);
    expect(root.dataset.layout).toBe(layout);
    update();
    const chip = root.byClass('hud-playerchip')[0]!;
    expect(chip.hidden).toBe(false);
    const slot = chip.byClass('hud-chip-avatar')[0]!;
    expect(slot.className).toContain('hud-avatar');
    const img = slot.children.find((c) => c.tagName === 'IMG')!;
    expect(img).toBeDefined();
    expect(img.getAttribute('src')).toBe(URL1);
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('width')).toBe(String(CHIP_AVATAR_PX));
    expect(img.getAttribute('height')).toBe(String(CHIP_AVATAR_PX));
    expect(slot.byClass('hud-avatar-initial')[0]!.textContent).toBe('E');
  });

  it('FR-850 NFR-240 repeated HUD ticks do not recreate the chip image; error falls back to initial and does not retry', () => {
    const { doc, root, update } = mountPanel(1280);
    update();
    const chip = root.byClass('hud-playerchip')[0]!;
    const img = chip.all().find((e) => e.tagName === 'IMG')!;
    const made = doc.made_('img').length;
    for (let i = 0; i < 5; i++) update();
    expect(chip.all().find((e) => e.tagName === 'IMG')).toBe(img);
    expect(doc.made_('img')).toHaveLength(made);
    img.dispatch('error');
    expect(chip.all().filter((e) => e.tagName === 'IMG')).toHaveLength(0);
    expect(chip.byClass('hud-avatar-initial')[0]!.textContent).toBe('E');
    update();
    expect(doc.made_('img')).toHaveLength(made);
  });

  it('FR-847 FR-851 renders initial badge with no image for anonymous or no-avatar players', () => {
    const { root, update } = mountPanel(390);
    update({ chip: 'Ana · 5 pts', chipParts: { name: 'Ana', stats: '5 pts' }, chipAvatar: { url: undefined, initial: 'A' } });
    const chip = root.byClass('hud-playerchip')[0]!;
    expect(chip.all().filter((e) => e.tagName === 'IMG')).toHaveLength(0);
    expect(chip.byClass('hud-avatar-initial')[0]!.textContent).toBe('A');
  });
});
