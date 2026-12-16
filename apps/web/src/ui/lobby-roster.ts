// The players list of the lobby (spec 013 FR-398, spec 049 FR-847, FR-850): one card per player, each with its avatar slot. The list is
// patched by player id: a join adds a card, a card already drawn is left alone unless its text changed, so no avatar `<img>` is
// recreated and no image is asked for again when somebody else joins. Thin: what a card says is decided here from the model's row.
import { avatarSpecOf } from '../core/account';
import type { PlayerListItem } from '@mbrg/protocol';
import { STRINGS, fillTemplate } from '../core/strings';
import { createAvatarNode, patchAvatarNode } from './avatar';

/** The side of the avatar slot of a card, in pixels. */
export const ROSTER_AVATAR_PX = 28;
const AVATAR_LOOK = 'hud-player-initial';

export interface RosterView {
  paint(players: readonly PlayerListItem[], who: { readonly me: string; readonly host: boolean }): void;
}

interface Card {
  readonly node: HTMLElement;
  readonly face: HTMLElement;
  readonly name: HTMLElement;
  readonly badge: HTMLElement;
}

/** Binds the roster to the `<ul>` of the lobby; `doc` makes the elements. */
export function createRoster(doc: Document, list: HTMLElement): RosterView {
  const cards = new Map<string, Card>();
  let nobody: HTMLElement | undefined;

  const make = (player: PlayerListItem): Card => {
    const node = doc.createElement('li');
    node.className = 'hud-player-card';
    const face = createAvatarNode(doc, avatarSpecOf(player.playerId, player.avatar, player.name), { px: ROSTER_AVATAR_PX, className: AVATAR_LOOK });
    const info = doc.createElement('div');
    info.className = 'hud-player-info';
    const name = doc.createElement('span');
    name.className = 'hud-player-name';
    info.append(name);
    const badge = doc.createElement('span');
    node.append(face, info, badge);
    return { node, face, name, badge };
  };

  return {
    paint(players, who) {
      if (players.length === 0) {
        if (nobody === undefined) {
          nobody = doc.createElement('li');
          nobody.className = 'hud-note';
          nobody.textContent = STRINGS.lobbyNobody;
        }
        cards.clear();
        list.replaceChildren(nobody);
        return;
      }
      const wanted: HTMLElement[] = [];
      const keep = new Set<string>();
      for (const player of players) {
        keep.add(player.playerId);
        let card = cards.get(player.playerId);
        if (card === undefined) {
          card = make(player);
          cards.set(player.playerId, card);
        }
        const isMe = player.playerId === who.me;
        const className = isMe ? 'hud-player-card me' : 'hud-player-card';
        if (card.node.className !== className) card.node.className = className;
        patchAvatarNode(card.face, avatarSpecOf(player.playerId, player.avatar, player.name));
        const name = isMe ? fillTemplate(STRINGS.lobbyYou, { name: player.name }) : player.name;
        if (card.name.textContent !== name) card.name.textContent = name;
        const host = isMe && who.host;
        const badgeClass = host ? 'hud-player-badge host' : 'hud-player-badge ready';
        if (card.badge.className !== badgeClass) card.badge.className = badgeClass;
        const badgeText = host ? STRINGS.lobbyHostBadge : STRINGS.lobbyReadyBadge;
        if (card.badge.textContent !== badgeText) card.badge.textContent = badgeText;
        wanted.push(card.node);
      }
      for (const id of [...cards.keys()]) if (!keep.has(id)) cards.delete(id);
      // A join lands at the end: the cards drawn stay where they are and only the new ones are added. Only when the order differs
      // (a roster read landed after a frame) the cards are moved; no card, so no `<img>`, is ever recreated here.
      const current = Array.from(list.children);
      const prefix = current.length <= wanted.length && current.every((child, i) => child === wanted[i]);
      if (prefix) list.append(...wanted.slice(current.length));
      else list.replaceChildren(...wanted);
    },
  };
}
