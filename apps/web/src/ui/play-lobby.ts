// The lobby (spec 013 FR-398 to FR-400): the player count, the names (the players read plus the `player-joined` events), the share
// link, "Empezar" for the host and the wait for everybody else. It leaves for the match screen on the first `schedule` event, with
// no reload. No round data is read or shown: a lobby has none. The event stream is reopened after a drop with the usual headers.
import { avatarSpecOf, discordIdOf } from '../core/account';
import { lobbyAfterFrame, lobbyAfterPlayers, lobbyStageOf, lobbyView, emptyLobby } from '../core/lobby-model';
import type { LobbyModel } from '../core/lobby-model';
import { isUserMapId } from '@mbrg/protocol';
import { mapCatalogCard, mapDisplayName } from '../core/map-catalog';
import { durationText, startFailure } from '../core/play-forms';
import { matchLink } from '../core/play-token';
import type { PlayerCredentials } from '../core/play-token';
import { STRINGS, fillTemplate } from '../core/strings';
import type { LiveNet, PlayNet } from './live-net';
import { createAvatarNode, patchAvatarNode } from './avatar';
import { createBackLink } from './back-nav';
import { mountLanguageSelector } from './language-selector';
import { createRoster } from './lobby-roster';
import { personalBlock } from './play-join';
import { button, h, linkRow, openCard } from './play-dom';
import { openProfileModal } from './profile-modal';
import type { After } from './live-timer';

const LOBBY_AVATAR_PX = 20;
const LOBBY_AVATAR_LOOK = 'hud-chip-avatar';

export interface LobbyDeps {
  readonly matchId: string;
  readonly net: PlayNet;
  readonly live: LiveNet;
  readonly after: After;
  readonly player: PlayerCredentials;
  /** The host token when this browser created the match. */
  readonly hostToken: string | undefined;
  readonly pageUrl: string;
  readonly makeId: () => string;
  /** The lobby is over for this viewer: the match runs (or is over). The stream is already closed. */
  readonly onStarted: () => void;
  /** The lobby expired without starting. */
  readonly onExpired: () => void;
}

const RETRY_MS = 3000;

const LOBBY_BACK_CLASS = 'hud-btn';

export function showLobby(deps: LobbyDeps): void {
  const card = openCard(STRINGS.lobbyTitle, '', { showLanguage: false });
  card.querySelector('p')?.remove();
  card.classList.add('hud-lobby');
  const root = card.parentElement as HTMLElement;

  // Full-bleed darkened map backdrop + slim topbar (juliobsz/skills direction, sharp 0px cartographic frames).
  const bg = h('div', 'hud-lobby-bg');
  bg.setAttribute('aria-hidden', 'true');
  const veil = h('div', 'hud-lobby-veil');
  veil.setAttribute('aria-hidden', 'true');
  const topbar = h('header', 'hud-lobby-topbar');
  const topbarLeft = h('div', 'hud-lobby-chips', topbar);
  topbarLeft.append(createBackLink(LOBBY_BACK_CLASS));
  h('span', 'hud-lobby-brand', topbarLeft).textContent = STRINGS.hudBrand;
  const chips = h('div', 'hud-lobby-chips', topbar);
  const openChip = h('span', 'hud-lobby-chip live', chips);
  openChip.textContent = STRINGS.lobbyOpen;
  const mapChip = h('span', 'hud-lobby-chip', chips);
  mapChip.hidden = true;
  const paceChip = h('span', 'hud-lobby-chip', chips);
  paceChip.hidden = true;
  mountLanguageSelector(chips, { compact: true, mobileShort: true, dialogHost: root });
  // Spec 049 FR-859: signed-in Discord players can open their profile from the lobby top bar without closing the stream.
  const signedDiscordId = discordIdOf(deps.player.playerId);
  let lobbyAvatarNode: HTMLElement | undefined;
  let lobbyProfileName: HTMLElement | undefined;
  if (signedDiscordId !== undefined) {
    const profileBtn = h('button', 'hud-lobby-profile', chips) as HTMLButtonElement;
    profileBtn.type = 'button';
    profileBtn.setAttribute('aria-label', STRINGS.accountProfile);
    lobbyAvatarNode = createAvatarNode(document, avatarSpecOf(deps.player.playerId, undefined, STRINGS.accountProfile), { px: LOBBY_AVATAR_PX, className: LOBBY_AVATAR_LOOK });
    profileBtn.append(lobbyAvatarNode);
    lobbyProfileName = h('span', 'hud-chip-name', profileBtn);
    lobbyProfileName.textContent = STRINGS.accountProfile;
    profileBtn.addEventListener('click', () => openProfileModal({ net: deps.net, host: root, trigger: profileBtn }));
    void deps.net.me().then((read) => {
      if (finished || !read.ok || !read.value.signedIn || read.value.discordId !== signedDiscordId) return;
      if (lobbyAvatarNode !== undefined) patchAvatarNode(lobbyAvatarNode, avatarSpecOf(deps.player.playerId, read.value.avatar, read.value.name));
      if (lobbyProfileName !== undefined) lobbyProfileName.textContent = read.value.name;
    });
  }
  root.prepend(bg, veil, topbar);

  // Header inside the lobby card: title + subtitle on left, match code badge on right.
  const head = h('div', 'hud-lobby-head');
  const headLeft = h('div', 'hud-lobby-head-left', head);
  const titleNode = card.querySelector('.hud-title');
  if (titleNode !== null) headLeft.append(titleNode);
  h('p', 'hud-lobby-sub', headLeft).textContent = STRINGS.lobbySubtitle;
  const codeBadge = h('span', 'hud-lobby-code hud-num', head);
  codeBadge.textContent = deps.matchId;
  card.prepend(head);

  const meta = h('div', 'hud-lobby-meta', card);
  meta.hidden = true;

  // Two columns on the desk (players left, invite and start right), one on the phone.
  const side = h('div', 'hud-lobby-players', card);
  const main = h('div', 'hud-lobby-share', card);
  const sideHead = h('div', 'hud-lobby-colhead', side);
  h('span', 'hud-lobby-coltitle', sideHead).textContent = STRINGS.lobbyPlayersHeading;
  const count = h('span', 'hud-count hud-num', sideHead);
  const list = h('ul', 'hud-players', side);
  list.setAttribute('aria-label', STRINGS.lobbyTitle);
  const roster = createRoster(document, list);

  const link = h('div', 'hud-share', main);
  const inviteHead = h('div', 'hud-lobby-colhead', link);
  h('span', 'hud-lobby-coltitle', inviteHead).textContent = STRINGS.lobbyInviteHeading;
  const inviteHint = h('span', 'hud-lobby-colhint', inviteHead);
  inviteHint.textContent = STRINGS.lobbyInvitePublic;
  linkRow(link, STRINGS.shareLabel, matchLink(deps.pageUrl, deps.matchId), STRINGS.shareCopy);
  const inviteHelp = h('p', 'hud-note', link);
  inviteHelp.textContent = STRINGS.lobbyInviteHelp;

  personalBlock(main, deps.pageUrl, deps.matchId, deps.player);
  const action = h('div', 'hud-form hud-lobby-action', main);
  const problem = h('div', 'hud-messages', main);
  problem.setAttribute('role', 'alert');
  const notice = h('div', 'hud-note', main);
  notice.setAttribute('role', 'status');

  let model: LobbyModel = emptyLobby;
  let publicCount: number | undefined;
  let finished = false;
  let starting = false;
  let startRequest: string | undefined;
  const control = new AbortController();
  const host = deps.hostToken !== undefined;

  const leave = (then: () => void): void => {
    if (finished) return;
    finished = true;
    control.abort();
    then();
  };

  const render = (): void => {
    const view = lobbyView(model, { host, publicCount });
    count.textContent = view.count === 1 ? STRINGS.lobbyCountOne : fillTemplate(STRINGS.lobbyCount, { count: view.count });
    roster.paint(model.players, { me: deps.player.playerId, host });
    if (lobbyAvatarNode !== undefined) {
      const own = model.players.find((p) => p.playerId === deps.player.playerId);
      if (own !== undefined) {
        patchAvatarNode(lobbyAvatarNode, avatarSpecOf(own.playerId, own.avatar, own.name));
        if (lobbyProfileName !== undefined) lobbyProfileName.textContent = own.name;
      }
    }
    action.replaceChildren();
    if (view.start === 'waiting') {
      h('span', 'hud-note', action).textContent = STRINGS.lobbyWaiting;
      return;
    }
    const start = button(action, starting ? STRINGS.lobbyStarting : STRINGS.lobbyStart, () => {
      if (deps.hostToken === undefined || starting) return;
      starting = true;
      problem.textContent = '';
      startRequest = startRequest ?? deps.makeId();
      render();
      void deps.net.start(deps.matchId, deps.hostToken, startRequest).then((read) => {
        starting = false;
        if (read.ok) return leave(deps.onStarted);
        problem.textContent = startFailure(read.outcome);
        render();
      });
    }, 'hud-btn primary');
    start.disabled = view.start === 'disabled' || starting;
    if (view.start === 'disabled') h('span', 'hud-note', action).textContent = STRINGS.lobbyNeedsOne;
  };

  /** Spec 052: the name of a private map, read once by the match link. */
  let privateName: string | undefined;

  /** One public read: the count, map/pace metadata, map backdrop, and whether the match is still waiting. */
  const check = async (): Promise<void> => {
    const read = await deps.live.readPublic(deps.matchId);
    if (finished || !read.ok) return;
    publicCount = read.value.playerCount;
    const mapInfo = mapCatalogCard(read.value.mapId);
    if (mapInfo.thumbnailUrl !== undefined) {
      bg.style.backgroundImage = `url("${mapInfo.thumbnailUrl}")`;
    }
    if (isUserMapId(read.value.mapId)) {
      inviteHint.textContent = STRINGS.lobbyInvitePrivate;
      inviteHint.classList.add('private');
      inviteHelp.textContent = STRINGS.lobbyInvitePrivateHelp;
      if (privateName === undefined) {
        privateName = await deps.net.matchMap?.(deps.matchId);
        if (finished) return;
      }
    }
    const mapLabel = privateName ?? mapDisplayName(read.value.mapId);
    mapChip.textContent = mapLabel;
    mapChip.hidden = false;
    const timing = read.value.timing;
    if (timing !== 'manual') {
      const paceText = durationText(timing.i);
      paceChip.textContent = fillTemplate(STRINGS.createPaceLine, { time: paceText });
      paceChip.hidden = false;
      meta.textContent = fillTemplate(STRINGS.lobbyMeta, { name: mapLabel, time: paceText });
    } else {
      meta.textContent = mapLabel;
    }
    meta.hidden = false;
    const stage = lobbyStageOf(read.value);
    if (stage === 'expired') return leave(deps.onExpired);
    if (stage !== 'lobby') return leave(deps.onStarted);
  };

  let opened = false;
  const connect = async (): Promise<void> => {
    notice.textContent = '';
    const end = await deps.live.openStream(
      deps.matchId,
      { after: model.lastSeq, via: opened ? 'header' : 'parameter' },
      {
        opened: () => void (opened = true),
        bytes: () => undefined,
        frame: (data) => {
          const next = lobbyAfterFrame(model, data);
          model = next.model;
          if (next.outcome === 'started' || next.outcome === 'ended') return leave(deps.onStarted);
          render();
        },
      },
      control.signal,
    );
    if (finished || end.type === 'aborted') return;
    notice.textContent = STRINGS.lobbyReconnecting;
    deps.after(RETRY_MS, () => {
      void check().then(() => {
        if (!finished) void connect();
      });
    });
  };

  render();
  void deps.net.players(deps.matchId).then((read) => {
    if (read.ok) model = lobbyAfterPlayers(model, read.value);
    render();
  });
  void check();
  void connect();
}

export interface WaitDeps {
  readonly matchId: string;
  readonly live: LiveNet;
  readonly after: After;
  /** The match started (or is over): the stream is already closed. */
  readonly onStarted: () => void;
  readonly onExpired: () => void;
}

/**
 * Spec 020 FR-520: the lobby of a client-only match. One plain sentence, no name field and no button; the scene opens by itself on the
 * first `schedule` event (or when a public read shows the lobby is over). Same stream and retry as `showLobby`, no player involved.
 */
export function showClientOnlyWait(deps: WaitDeps): void {
  const card = openCard(STRINGS.lobbyTitle, STRINGS.clientOnlyLobbyText);
  card.prepend(createBackLink(LOBBY_BACK_CLASS));
  const notice = h('div', 'hud-note', card);
  notice.setAttribute('role', 'status');
  let model: LobbyModel = emptyLobby;
  let finished = false;
  const control = new AbortController();
  const leave = (then: () => void): void => {
    if (finished) return;
    finished = true;
    control.abort();
    then();
  };
  const check = async (): Promise<void> => {
    const read = await deps.live.readPublic(deps.matchId);
    if (finished || !read.ok) return;
    const stage = lobbyStageOf(read.value);
    if (stage === 'expired') return leave(deps.onExpired);
    if (stage !== 'lobby') return leave(deps.onStarted);
  };
  let opened = false;
  const connect = async (): Promise<void> => {
    notice.textContent = '';
    const end = await deps.live.openStream(
      deps.matchId,
      { after: model.lastSeq, via: opened ? 'header' : 'parameter' },
      {
        opened: () => void (opened = true),
        bytes: () => undefined,
        frame: (data) => {
          const next = lobbyAfterFrame(model, data);
          model = next.model;
          if (next.outcome === 'started' || next.outcome === 'ended') leave(deps.onStarted);
        },
      },
      control.signal,
    );
    if (finished || end.type === 'aborted') return;
    notice.textContent = STRINGS.lobbyReconnecting;
    deps.after(RETRY_MS, () => {
      void check().then(() => {
        if (!finished) void connect();
      });
    });
  };
  void check();
  void connect();
}
