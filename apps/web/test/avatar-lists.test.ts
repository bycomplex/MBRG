import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeaderboardRow, PlayerListItem } from '@mbrg/protocol';
import { avatarUrl } from '../src/core/account';
import { boardAfterPage, boardBegin, boardPlayers, boardRefresh, boardView, emptyBoard, nextFetch } from '../src/core/board-model';
import type { BoardState } from '../src/core/board-model';
import { MAX_DOM_ROWS } from '../src/core/board-window';
import { emptyLobby, lobbyAfterFrame, lobbyAfterPlayers } from '../src/core/lobby-model';
import { createBoardPanel } from '../src/ui/board-panel';
import { createRoster } from '../src/ui/lobby-roster';
import { FakeDocument, FakeElement, asDocument, asElement, asFake } from './helpers/fake-dom';

// Spec 049 T6 (FR-847..FR-851, NFR-240): the avatar in the lobby list and in the virtualised ranking, with the initial as fallback.

afterEach(() => vi.unstubAllGlobals());

const snowflake = (n: number): string => `1${String(n).padStart(17, '0')}`;
const hash = (n: number): string => (n % 5 === 0 ? 'a_' : '') + (n % 16).toString(16).repeat(32);
const discord = (n: number): string => `discord:${snowflake(n)}`;
const urlOf = (n: number): string => avatarUrl(snowflake(n), hash(n)) as string;

describe('FR-844 FR-847 the lobby model keeps the avatar of a player', () => {
  it('FR-847 a player-joined frame and a players read carry the avatar into the list; an anonymous join has none', () => {
    const frame = (seq: number, playerId: string, avatar?: string): unknown => ({ type: 'player-joined', seq, playerId, name: `P${seq}`, ...(avatar === undefined ? {} : { avatar }) });
    let model = lobbyAfterFrame(emptyLobby, frame(2, discord(1), hash(1))).model;
    model = lobbyAfterFrame(model, frame(3, 'player:Zoe123456789')).model;
    model = lobbyAfterPlayers(model, [{ playerId: discord(4), name: 'Four', joinedSeq: 4, avatar: hash(4) }, { playerId: discord(2), name: 'Two', joinedSeq: 5 }]);
    expect(model.players.map((p) => [p.playerId, p.avatar])).toStrictEqual([
      [discord(1), hash(1)],
      ['player:Zoe123456789', undefined],
      [discord(4), hash(4)],
      [discord(2), undefined],
    ]);
  });

  it('FR-847 an avatar on a player id that is not a Discord account is not accepted by the frame reader', () => {
    const frame = { type: 'player-joined', seq: 2, playerId: 'player:Zoe123456789', name: 'Zoe', avatar: hash(1) };
    expect(lobbyAfterFrame(emptyLobby, frame).outcome).toBe('ignored');
  });
});

const roster = (): { doc: FakeDocument; list: FakeElement; view: ReturnType<typeof createRoster> } => {
  const doc = new FakeDocument();
  const list = doc.createElement('ul');
  return { doc, list, view: createRoster(asDocument(doc), asElement(list)) };
};
const item = (n: number, withAvatar: boolean, anonymous = false): PlayerListItem => ({
  playerId: anonymous ? `player:Anon${String(n).padStart(8, '0')}` : discord(n),
  name: `Jugador ${n}`,
  joinedSeq: n,
  ...(withAvatar && !anonymous ? { avatar: hash(n) } : {}),
});
const imgsOf = (list: FakeElement): FakeElement[] => list.all().filter((e) => e.tagName === 'IMG');

describe('FR-847 FR-849 FR-851 the lobby players list', () => {
  it('FR-847 a Discord player with an avatar shows the image, the others show their initial', () => {
    const { list, view } = roster();
    view.paint([item(1, true), item(2, false), item(3, true, true)], { me: discord(2), host: false });
    expect(list.children).toHaveLength(3);
    expect(imgsOf(list).map((i) => i.getAttribute('src'))).toStrictEqual([urlOf(1)]);
    expect(list.children.map((card) => card.byClass('hud-avatar-initial')[0]!.textContent)).toStrictEqual(['J', 'J', 'J']);
    expect(list.children[1]!.className).toBe('hud-player-card me');
    expect(list.children[1]!.byClass('hud-player-name')[0]!.textContent).toContain('Jugador 2');
  });

  it('FR-851 an anonymous player gets the initial and no image whatever the server sent', () => {
    const { list, view } = roster();
    view.paint([{ ...item(1, false, true), avatar: hash(1) }], { me: '', host: false });
    expect(imgsOf(list)).toHaveLength(0);
  });

  it('FR-850 NFR-240 a join adds one card and leaves the others, and their images, as they were', () => {
    const { doc, list, view } = roster();
    const players = [item(1, true), item(2, true), item(3, false)];
    view.paint(players, { me: discord(1), host: true });
    const before = imgsOf(list);
    const made = doc.made.length;
    view.paint([...players, item(4, true)], { me: discord(1), host: true });
    expect(list.children).toHaveLength(4);
    expect(imgsOf(list).slice(0, 2)).toStrictEqual(before);
    // Everything made hangs from the new card (and one of it is its image): no earlier card was touched.
    const fresh = doc.made.slice(made);
    expect(fresh.filter((e) => e.tagName === 'IMG')).toHaveLength(1);
    const added = list.children[3]!;
    expect(fresh.every((e) => added.contains(e))).toBe(true);
    // Painting the same list again makes nothing.
    const again = doc.made.length;
    view.paint([...players, item(4, true)], { me: discord(1), host: true });
    expect(doc.made.length).toBe(again);
  });

  it('FR-850 a roster read that lands between two cards moves the cards without making an image again', () => {
    const { doc, list, view } = roster();
    view.paint([item(1, true), item(3, true)], { me: '', host: false });
    const before = imgsOf(list);
    const made = doc.made.length;
    view.paint([item(1, true), item(2, true), item(3, true)], { me: '', host: false });
    expect(list.children.map((c) => c.byClass('hud-player-name')[0]!.textContent)).toStrictEqual(['Jugador 1', 'Jugador 2', 'Jugador 3']);
    expect(imgsOf(list)).toContain(before[0]);
    expect(imgsOf(list)).toContain(before[1]);
    expect(doc.made.slice(made).filter((e) => e.tagName === 'IMG')).toHaveLength(1);
  });

  it('FR-849 an image that fails leaves the initial and is not asked for again on the next paint', () => {
    const { list, view, doc } = roster();
    view.paint([item(1, true)], { me: '', host: false });
    imgsOf(list)[0]!.dispatch('error');
    expect(imgsOf(list)).toHaveLength(0);
    view.paint([item(1, true), item(2, false)], { me: '', host: false });
    expect(imgsOf(list)).toHaveLength(0);
    expect(doc.made_('img')).toHaveLength(1);
  });

  it('FR-847 an empty list says nobody is here, and the first player replaces the line', () => {
    const { list, view } = roster();
    view.paint([], { me: '', host: false });
    expect(list.children).toHaveLength(1);
    expect(list.children[0]!.className).toBe('hud-note');
    view.paint([item(1, true)], { me: '', host: false });
    expect(list.children).toHaveLength(1);
    expect(list.children[0]!.className).toBe('hud-player-card');
  });
});

const row = (n: number, total: number, avatar = true): LeaderboardRow => ({
  rank: n,
  playerId: n % 2 === 0 ? discord(n) : `player:Anon${String(n).padStart(8, '0')}`,
  total,
  correctVictims: 0,
  correctAbsorbers: 0,
  correctWinner: 0,
  name: `Jugador ${n}`,
  ...(avatar && n % 2 === 0 ? { avatar: hash(n) } : {}),
});

const loaded = (rows: readonly LeaderboardRow[], me = ''): BoardState => {
  const first = boardBegin(boardRefresh(emptyBoard(me)));
  const read = nextFetch(boardRefresh(emptyBoard(me)))!;
  return boardAfterPage(first, read, { items: rows });
};

describe('FR-847 the ranking rows of the board model', () => {
  it('FR-847 a scored row, a joined player with no score and the own row before it is listed all carry their avatar slot', () => {
    const mine = discord(2);
    let state = loaded([row(2, 5), row(1, 3)], mine);
    state = boardPlayers(state, [{ playerId: discord(8), name: 'Ocho', joinedSeq: 8, avatar: hash(8) }, { playerId: 'player:Anon00000009', name: 'Nueve', joinedSeq: 9 }]);
    const view = boardView(state);
    expect(view.at(0).avatar).toStrictEqual({ url: urlOf(2), initial: 'J' });
    expect(view.at(1).avatar).toStrictEqual({ url: undefined, initial: 'J' });
    expect(view.at(2).avatar).toStrictEqual({ url: urlOf(8), initial: 'O' });
    expect(view.at(3).avatar).toStrictEqual({ url: undefined, initial: 'N' });
    const own = boardView(emptyBoardWith(discord(6)), { name: 'Seis', total: 0, avatar: hash(6) });
    expect(own.mine?.row.avatar).toStrictEqual({ url: urlOf(6), initial: 'S' });
  });
});

const emptyBoardWith = (me: string): BoardState => boardAfterPage(boardBegin(boardRefresh(emptyBoard(me))), nextFetch(boardRefresh(emptyBoard(me)))!, { items: [] });

const startPanel = (): { doc: FakeDocument; parent: FakeElement; panel: ReturnType<typeof createBoardPanel>; scroller: FakeElement; layer: FakeElement } => {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  const parent = doc.createElement('div');
  const panel = createBoardPanel(asElement(parent), { want: () => undefined, query: () => undefined, mine: () => undefined, cancel: () => undefined, retry: () => undefined, jumped: () => undefined });
  const scroller = parent.byClass('hud-boardscroll')[0]!;
  scroller.clientHeight = 440;
  return { doc, parent, panel, scroller, layer: parent.byClass('hud-boardlayer')[0]! };
};
const drawn = (layer: FakeElement): FakeElement[] => layer.children.filter((c) => c.byClass('hud-boardname').length > 0 || c.children.length === 4);

describe('FR-847 FR-850 NFR-240 the virtualised ranking panel', () => {
  const ROWS = 600;
  const rows = (bump = 0): LeaderboardRow[] => Array.from({ length: ROWS }, (_, i) => row(i + 1, 1000 - i + bump));

  it('NFR-240 600 rows keep at most 60 rows in the DOM, each with an avatar slot, and an image only on the Discord rows that have one', () => {
    const { panel, layer } = startPanel();
    panel.render(boardView(loaded(rows())));
    const list = drawn(layer);
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(MAX_DOM_ROWS);
    for (const node of list) {
      expect(node.children).toHaveLength(4);
      const face = node.children[1]!;
      expect(face.className).toContain('hud-avatar');
      const image = face.children.find((c) => c.tagName === 'IMG');
      const n = Number(node.getAttribute('aria-posinset'));
      if (n % 2 === 0) expect(image?.getAttribute('src')).toBe(urlOf(n));
      else expect(image).toBeUndefined();
    }
  });

  it('NFR-240 FR-850 a refresh with new points makes no image again and moves none: the same elements stay', () => {
    const { panel, layer, doc } = startPanel();
    panel.render(boardView(loaded(rows())));
    const before = layer.all().filter((e) => e.tagName === 'IMG');
    expect(before.length).toBeGreaterThan(0);
    const made = doc.made.length;
    for (let tick = 1; tick <= 20; tick++) panel.render(boardView(loaded(rows(tick))));
    expect(layer.all().filter((e) => e.tagName === 'IMG')).toStrictEqual(before);
    expect(doc.made).toHaveLength(made);
  });

  it('NFR-240 scrolling draws the rows now in view and drops the others: the DOM stays under 60 rows and the images match the rows', () => {
    const { panel, layer, scroller, doc } = startPanel();
    panel.render(boardView(loaded(rows())));
    scroller.scrollTop = 44 * 400;
    scroller.dispatch('scroll');
    const list = drawn(layer);
    expect(list.length).toBeLessThanOrEqual(MAX_DOM_ROWS);
    const positions = list.map((n) => Number(n.getAttribute('aria-posinset')));
    expect(Math.min(...positions)).toBeGreaterThan(300);
    for (const node of list) {
      const n = Number(node.getAttribute('aria-posinset'));
      const image = node.children[1]!.children.find((c) => c.tagName === 'IMG');
      expect(image?.getAttribute('src')).toBe(n % 2 === 0 ? urlOf(n) : undefined);
    }
    expect(layer.all().filter((e) => e.tagName === 'IMG').length).toBeLessThanOrEqual(MAX_DOM_ROWS);
    // Only the rows that came into view made images.
    expect(doc.made_('img').length).toBeLessThanOrEqual(MAX_DOM_ROWS + 30);
  });

  it('FR-847 FR-849 a row whose image fails shows its initial and the next refresh does not ask again', () => {
    const { panel, layer, doc } = startPanel();
    panel.render(boardView(loaded(rows())));
    const first = layer.all().find((e) => e.tagName === 'IMG') as FakeElement;
    first.dispatch('error');
    const made = doc.made_('img').length;
    panel.render(boardView(loaded(rows(1))));
    expect(doc.made_('img')).toHaveLength(made);
    expect(layer.all().filter((e) => e.tagName === 'IMG')).not.toContain(first);
  });

  it('FR-847 the pinned own row shows the avatar of the viewer while the row itself is out of view', () => {
    const { panel, parent, scroller } = startPanel();
    const me = discord(500);
    const state = loaded(rows(), me);
    panel.render(boardView(state));
    scroller.scrollTop = 0;
    const pinned = parent.byClass('hud-board-mine')[0]!;
    // The view is the top of the list and the own row is the 500th: the pinned copy is shown, with its image.
    panel.render(boardView(loaded(rows(1), me)));
    expect(pinned.hidden).toBe(false);
    const image = pinned.all().find((e) => e.tagName === 'IMG');
    expect(image?.getAttribute('src')).toBe(urlOf(500));
    expect(asFake(pinned).textContent).toContain('Jugador 500');
  });
});
