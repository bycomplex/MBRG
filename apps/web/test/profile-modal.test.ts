import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProfileReply } from '@mbrg/protocol';
import { avatarUrl } from '../src/core/account';
import { STRINGS } from '../src/core/strings';
import accountControlSource from '../src/ui/account-control.ts?raw';
import { PANEL_CSS } from '../src/ui/live-panel-style';
import { createLivePanel, type HudView } from '../src/ui/live-panel';
import type { MapSource } from '../src/core/map-source';
import type { LiveNet, PlayNet, PlayRead } from '../src/ui/live-net';
import { showLobby } from '../src/ui/play-lobby';
import { createPlaySession } from '../src/ui/play-session';
import { openProfileModal } from '../src/ui/profile-modal';
import { FakeDocument, FakeElement, asDocument, asElement } from './helpers/fake-dom';
import { Driver, MATCH_ID, eventsOfRound, scripted } from './helpers/scripted-match';

// Spec 049 T9 (FR-859..FR-863, NFR-244): Profile Variant A modal / mobile bottom sheet, entry points, and M2 review fixes.

afterEach(() => vi.unstubAllGlobals());

const DISCORD_ID = '123456789012345678';
const DISCORD_PLAYER = `discord:${DISCORD_ID}`;
const ANON_PLAYER = 'player:Ab3_x-9.Qz1k';
const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0ken_-';
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const sampleProfile = (overrides: Partial<ProfileReply> = {}): ProfileReply => ({
  discordId: DISCORD_ID,
  name: 'Elena',
  avatar: HASH,
  createdAt: Date.UTC(2026, 2, 15, 10, 0, 0),
  stats: { matchesPlayed: 2, correctPredictions: 7, scoredPredictions: 10, bestRank: 1, wins: 1, totalPoints: 25 },
  recentMatches: [
    { matchId: 'match00000000001', mapId: 'spain-provinces', finishedAt: Date.UTC(2026, 11, 16, 18, 5, 0), playerCount: 12, rank: 1, points: 18, correct: 5, scored: 6 },
    { matchId: 'match00000000002', mapId: 'retired-map', finishedAt: Date.UTC(2026, 11, 10, 9, 45, 0), playerCount: 4, rank: 2, points: 7, correct: 2, scored: 4 },
  ],
  ...overrides,
});

function netWithProfile(handler: () => Promise<PlayRead<ProfileReply>>): PlayNet {
  const no = (): never => {
    throw new Error('not used');
  };
  return {
    config: no,
    create: no,
    join: no,
    joinAsAccount: no,
    me: async () => ({ ok: true, value: { signedIn: true, discordId: DISCORD_ID, name: 'Elena', avatar: HASH, admin: false } }),
    profile: handler,
    signOut: no,
    deleteAccount: no,
    ownMaps: no,
    ownMapPreviewData: no,
    uploadOwnMap: no,
    uploadOwnMapVersion: no,
    discardOwnMapEdit: no,
    deleteOwnMap: no,
    createOnOwnMap: no,
    start: no,
    players: no,
    submit: no,
    ownPredictions: async () => ({ ok: true, value: [] }),
    playerResults: async () => ({ ok: true, value: { total: 10, items: [], name: 'Elena' } }),
    leaderboardPage: async () => ({ ok: true, value: { items: [] } }),
    playersPage: async () => ({ ok: true, value: { items: [] } }),
    winners: async () => ({ ok: true, value: [] }),
  };
}

describe('FR-860..FR-863 NFR-244 openProfileModal DOM behaviour', () => {
  it('FR-860 FR-861 FR-862 shows loading, then renders 4 cards, 128 px avatar, and map thumbnails via loadPreview', async () => {
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    const trigger = doc.createElement('button');
    let resolveProfile!: (value: PlayRead<ProfileReply>) => void;
    const net = netWithProfile(() => new Promise((resolve) => { resolveProfile = resolve; }));
    const previewCalls: string[] = [];
    const loadPreview = async (source: MapSource) => {
      const mapId = 'mapId' in source ? source.mapId : source.matchId;
      previewCalls.push(mapId);
      return mapId === 'spain-provinces' ? { url: 'blob:spain-preview', counts: undefined } : { url: undefined, counts: undefined };
    };

    const handle = openProfileModal({ net, host: asElement(host), trigger: asElement(trigger), loadPreview, doc: asDocument(doc) });
    const dialog = host.byClass('profile-dialog')[0]!;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('profile-dialog-title');
    expect(host.byClass('profile-status')[0]!.textContent).toBe(STRINGS.profileLoading);
    expect(doc.head.all().some((e) => e.id === 'account-style')).toBe(true);

    resolveProfile({ ok: true, value: sampleProfile() });
    await tick();
    await tick();

    expect(host.byClass('profile-name')[0]!.textContent).toBe('Elena');
    const avatarImg = host.byClass('profile-avatar')[0]!.children.find((c) => c.tagName === 'IMG')!;
    expect(avatarImg.getAttribute('src')).toBe(avatarUrl(DISCORD_ID, HASH, 128));
    expect(avatarImg.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(avatarImg.getAttribute('alt')).toBe('');
    expect(host.byClass('profile-card')).toHaveLength(4);
    expect(host.byClass('profile-row')).toHaveLength(2);
    expect(previewCalls).toStrictEqual(['spain-provinces', 'retired-map']);
    const thumbImgs = host.byClass('profile-thumb-img');
    expect(thumbImgs).toHaveLength(1);
    expect(thumbImgs[0]!.getAttribute('src')).toBe('blob:spain-preview');
    expect(thumbImgs[0]!.getAttribute('alt')).toBe('');

    handle.close();
    expect(host.byClass('profile-scrim')).toHaveLength(0);
    expect(trigger.focused).toBe(true);
    expect(doc.listenerCount('keydown')).toBe(0);
  });

  it('FR-862 renders Spanish empty state with 0 preview calls when user has no counted matches', async () => {
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    const net = netWithProfile(async () => ({
      ok: true,
      value: sampleProfile({
        stats: { matchesPlayed: 0, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 },
        recentMatches: [],
      }),
    }));
    let previews = 0;
    const handle = openProfileModal({
      net,
      host: asElement(host),
      loadPreview: async () => { previews += 1; return { url: undefined, counts: undefined }; },
      doc: asDocument(doc),
    });
    await tick();
    await tick();

    expect(host.byClass('profile-empty')[0]!.textContent).toBe(STRINGS.profileEmpty);
    expect(host.byClass('profile-row')).toHaveLength(0);
    expect(previews).toBe(0);
    handle.close();
  });

  it('FR-862 shows error state with retry button and recovers on retry', async () => {
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    let attempt = 0;
    const net = netWithProfile(async () => {
      attempt += 1;
      return attempt === 1 ? { ok: false, outcome: 'network', status: undefined } : { ok: true, value: sampleProfile() };
    });
    const handle = openProfileModal({
      net,
      host: asElement(host),
      loadPreview: async () => ({ url: undefined, counts: undefined }),
      doc: asDocument(doc),
    });
    await tick();
    await tick();

    expect(host.byClass('profile-error')[0]!.textContent).toBe(STRINGS.profileError);
    const retry = host.byClass('profile-retry')[0]!;
    retry.dispatch('click');
    await tick();
    await tick();

    expect(attempt).toBe(2);
    expect(host.byClass('profile-card')).toHaveLength(4);
    handle.close();
  });

  it('FR-860 closes via Escape, close button, or backdrop click (not inner dialog click) and restores focus', async () => {
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    const trigger = doc.createElement('button');
    const net = netWithProfile(async () => ({ ok: true, value: sampleProfile() }));
    const open = () => openProfileModal({
      net,
      host: asElement(host),
      trigger: asElement(trigger),
      loadPreview: async () => ({ url: undefined, counts: undefined }),
      doc: asDocument(doc),
    });

    // 1. Escape closes and restores focus.
    open();
    doc.dispatch('keydown', { key: 'Escape' });
    expect(host.byClass('profile-scrim')).toHaveLength(0);
    expect(trigger.focused).toBe(true);

    // 2. Backdrop click closes, dialog click does not.
    trigger.focused = false;
    open();
    const scrim = host.byClass('profile-scrim')[0]!;
    const dialog = host.byClass('profile-dialog')[0]!;
    scrim.dispatch('click', { target: dialog });
    expect(host.byClass('profile-scrim')).toHaveLength(1);
    scrim.dispatch('click', { target: scrim });
    expect(host.byClass('profile-scrim')).toHaveLength(0);
    expect(trigger.focused).toBe(true);

    // 3. Close button closes and restores focus.
    trigger.focused = false;
    open();
    host.byClass('profile-close')[0]!.dispatch('click');
    expect(host.byClass('profile-scrim')).toHaveLength(0);
    expect(trigger.focused).toBe(true);
  });

  it('FR-860 NFR-244 traps Tab and Shift+Tab focus within the dialog', async () => {
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    const net = netWithProfile(async () => ({ ok: false, outcome: 'network', status: undefined }));
    const handle = openProfileModal({ net, host: asElement(host), doc: asDocument(doc) });
    await tick();
    await tick();

    const closeBtn = host.byClass('profile-close')[0]!;
    const retryBtn = host.byClass('profile-retry')[0]!;
    expect(doc.activeElement).toBe(closeBtn);

    // Shift+Tab on first focusable wraps to last (retryBtn).
    let prevented = false;
    doc.dispatch('keydown', { key: 'Tab', shiftKey: true, preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    expect(doc.activeElement).toBe(retryBtn);

    // Tab on last focusable wraps to first (closeBtn).
    prevented = false;
    doc.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    expect(doc.activeElement).toBe(closeBtn);

    // Tab on first (not last) lets browser advance normally without preventDefault.
    prevented = false;
    doc.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(false);

    handle.close();
  });
});

describe('FR-859 FR-851 Mi perfil entry points, uninterrupted stream, and M2 review fixes', () => {
  it('FR-859 account-control places Mi perfil above Cerrar sesion and Borrar cuenta', () => {
    const idxProfile = accountControlSource.indexOf('STRINGS.accountProfile');
    const idxSignOut = accountControlSource.indexOf('STRINGS.accountSignOut');
    const idxDelete = accountControlSource.indexOf('STRINGS.accountDelete');
    expect(idxProfile).toBeGreaterThan(-1);
    expect(idxProfile).toBeLessThan(idxSignOut);
    expect(idxSignOut).toBeLessThan(idxDelete);
  });

  it('FR-859 FR-851 play-session exposes onProfile for discord: players only and does not interrupt live state', async () => {
    const s = await scripted();
    const d = new Driver(s, MATCH_ID);
    await d.load(0);
    await d.events(eventsOfRound(s, 1).slice(0, 1));
    const factions = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `F${i + 1}` }));
    const net = netWithProfile(async () => ({ ok: true, value: sampleProfile() }));

    const signedIn = createPlaySession({
      matchId: MATCH_ID,
      net,
      player: { playerId: DISCORD_PLAYER, token: TOKEN },
      factions,
      pageUrl: 'https://mbrg.test/',
      makeId: () => 'req-1',
      changed: () => undefined,
    });
    expect(signedIn.handlers.onProfile).toBeTypeOf('function');
    const beforeHud = signedIn.view(d.model, 0, { revealing: false, absorbing: false });
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    const host = doc.createElement('div');
    const trigger = doc.createElement('button');
    signedIn.handlers.onProfile!(asElement(host), asElement(trigger));
    expect(host.byClass('profile-dialog')).toHaveLength(1);
    const afterHud = signedIn.view(d.model, 0, { revealing: false, absorbing: false });
    expect(afterHud.chip).toBe(beforeHud.chip);

    const anon = createPlaySession({
      matchId: MATCH_ID,
      net,
      player: { playerId: ANON_PLAYER, token: TOKEN },
      factions,
      pageUrl: 'https://mbrg.test/',
      makeId: () => 'req-2',
      changed: () => undefined,
    });
    expect(anon.handlers.onProfile).toBeUndefined();
  });

  it('FR-859 M2 findings: live-panel adds Mi perfil in chip popover when onProfile is present, clears chipAvatar when undefined, and uses compact phone chip padding', () => {
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', { innerWidth: 390, innerHeight: 844, addEventListener: () => undefined });
    const container = doc.createElement('div');
    let opened = 0;
    const panel = createLivePanel(asElement(container), new Map(), {
      onNavigate: () => undefined,
      onReset: () => undefined,
      onSkip: () => undefined,
      onArchive: () => undefined,
      onMinimap: () => undefined,
      onMinimapZoom: () => undefined,
      onMinimapPinch: () => undefined,
      onBannerDismiss: () => undefined,
      play: {
        onPick: () => undefined,
        onBoardWant: () => undefined,
        onBoardQuery: () => undefined,
        onBoardMine: () => undefined,
        onBoardCancel: () => undefined,
        onBoardRetry: () => undefined,
        onBoardJumped: () => undefined,
        onWinnersToggle: () => undefined,
        onWinnersPage: () => undefined,
        fillPersonal: () => undefined,
        onProfile: () => { opened += 1; },
      },
    });
    const root = container.children[0]!;
    const chip = root.byClass('hud-playerchip')[0]!;
    chip.dispatch('click');
    const profileBtn = root.byClass('hud-pop-profile')[0]!;
    expect(profileBtn.textContent).toBe(STRINGS.accountProfile);
    profileBtn.dispatch('click');
    expect(opened).toBe(1);

    // M2 finding #2: clearing chipAvatar when undefined removes any previous image/initial.
    const view = { round: 'R1', stage: '', countdown: undefined, victim: undefined, winner: undefined, halt: undefined, notice: undefined, mismatch: undefined, legend: [], controls: undefined };
    const baseHud: HudView = { bar: { round: 'R1', phase: 'Fase 1', alive: 5, countdown: '0:30', chip: undefined }, state: 'live', card: undefined, live: undefined, band: undefined, track: { items: [] }, rows: [], chronicle: [] };
    panel.update(view, {
      ...baseHud,
      play: { chip: 'Elena', chipParts: { name: 'Elena', stats: '' }, chipAvatar: { url: avatarUrl(DISCORD_ID, HASH), initial: 'E' }, predict: undefined, result: undefined, board: undefined, champion: undefined, winners: new Map() },
    });
    expect(chip.all().filter((e) => e.tagName === 'IMG')).toHaveLength(1);
    panel.update(view, baseHud);
    expect(chip.all().filter((e) => e.tagName === 'IMG')).toHaveLength(0);
    expect(chip.byClass('hud-avatar-initial')[0]!.textContent).toBe('');

    // M2 finding #1: phone top-bar chip uses compact horizontal padding.
    expect(PANEL_CSS).toContain('.hud[data-layout="phone"] .hud-top .hud-playerchip');
    expect(PANEL_CSS).toContain('padding: 2px 6px');
  });

  it('FR-859 FR-851 showLobby mounts hud-lobby-profile for signed-in discord: players only and opens profile without aborting the stream', async () => {
    const mountLobby = (playerId: string) => {
      const doc = new FakeDocument();
      const panel = doc.createElement('div');
      panel.id = 'panel';
      vi.stubGlobal('document', doc);
      vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720, addEventListener: () => undefined });
      let streamAborted = false;
      const net = {
        ...netWithProfile(async () => ({ ok: true, value: sampleProfile() })),
        players: async () => ({ ok: true as const, value: [] }),
      };
      const live: LiveNet = {
        readPublic: async () => ({ ok: false, outcome: 'retry' }),
        readState: async () => ({ ok: false, outcome: 'retry' }),
        readRecord: async () => ({ ok: false, outcome: 'retry' }),
        readMapFiles: async () => ({ ok: false, outcome: 'retry' }),
        readFlagAtlas: async () => undefined,
        openStream: (_matchId, _start, _handlers, signal) => new Promise(() => {
          signal.addEventListener('abort', () => { streamAborted = true; });
        }),
      };
      showLobby({
        matchId: MATCH_ID,
        net,
        live,
        after: () => () => undefined,
        player: { playerId, token: TOKEN },
        hostToken: undefined,
        pageUrl: 'https://mbrg.test/',
        makeId: () => 'req-lobby',
        onStarted: () => undefined,
        onExpired: () => undefined,
      });
      return { panel, isAborted: () => streamAborted };
    };

    const signed = mountLobby(DISCORD_PLAYER);
    await tick();
    await tick();
    const btn = signed.panel.byClass('hud-lobby-profile')[0]!;
    expect(btn).toBeDefined();
    expect(btn.byClass('hud-chip-name')[0]!.textContent).toBe('Elena');
    expect(btn.all().find((e) => e.tagName === 'IMG')?.getAttribute('src')).toBe(avatarUrl(DISCORD_ID, HASH));
    btn.dispatch('click');
    await tick();
    await tick();
    expect(signed.panel.byClass('profile-dialog')).toHaveLength(1);
    expect(signed.isAborted()).toBe(false);

    const anon = mountLobby(ANON_PLAYER);
    await tick();
    expect(anon.panel.byClass('hud-lobby-profile')).toHaveLength(0);
  });

  it('releases the keydown trap when its host is detached before close()', () => {
    const doc = new FakeDocument();
    const host = doc.createElement('div');
    const trigger = doc.createElement('button');
    const net = netWithProfile(async () => ({ ok: true, value: sampleProfile() }));
    openProfileModal({ net, host: asElement(host), trigger: asElement(trigger), loadPreview: async () => ({ url: undefined, counts: undefined }), doc: asDocument(doc) });
    expect(doc.listenerCount('keydown')).toBe(1);
    host.replaceChildren();
    let prevented = false;
    doc.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(false);
    expect(doc.listenerCount('keydown')).toBe(0);
  });
});
