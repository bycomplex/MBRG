// What the match screen shows for the player (spec 013 FR-401 to FR-407, FR-397): one immutable state of the player's session and one
// pure function from that state and the live model to the data the panel draws. The shell (`ui/play-session.ts`) owns the calls and
// the timers; every transition of the state and every sentence is here. No DOM, no network, no token.
import type { LeaderboardRow, OwnPrediction, PlayerListItem, PlayerResult, PredictionReply } from '@mbrg/protocol';
import { avatarSpecOf, type AvatarSpec } from './account';
import { boardOwnAvatar, boardOwnName, boardPlayers, boardRankOf, boardReady, boardScored, boardView, emptyBoard, type BoardState, type BoardView } from './board-model';
import { estimateAt, type LiveModel } from './live-model';
import { emptyLobby, lobbyAfterFrame, lobbyAfterPlayers, type LobbyModel } from './lobby-model';
import { countdownTime, scheduleOf } from './live-text';
import type { FactionName } from './live-view';
import { bookAfterReply, bookFromOwn, emptyBook, offerOf, offerText, sentFor, sentText, type Book, type Offer } from './predict-model';
import {
  championLine,
  chipParts,
  chipText,
  latestScored,
  resultFor,
  resultView,
  scoredKey,
  winnersView,
  type ResultView,
  type Scored,
  type WinnersView,
} from './results-model';

export interface PlayState {
  readonly book: Book;
  readonly sending: boolean;
  readonly notice: string | undefined;
  /** The player's scored rows and total as last read; undefined before the first read. */
  readonly scores: { readonly total: number; readonly items: readonly PlayerResult[]; readonly name: string | undefined } | undefined;
  /** The scored phase the results panel talks about. */
  readonly scored: Scored | undefined;
  /** FR-432: the `player-joined` frames read (dedup, join order). */
  readonly lobby: LobbyModel;
  /** Spec 019: the leaderboard read page by page, what the screen asked for and the state of the reads. */
  readonly board: BoardState;
  /** The names that guessed a scored phase right, by `round:phase`. */
  readonly winners: ReadonlyMap<string, readonly string[]>;
  readonly expanded: ReadonlySet<string>;
  readonly winnersPage: ReadonlyMap<string, number>;
}

/** The state of a session; `me` is the viewer's player id, '' for a spectator. */
export const initialPlayFor = (me: string): PlayState => ({
  book: emptyBook,
  sending: false,
  notice: undefined,
  scores: undefined,
  scored: undefined,
  lobby: emptyLobby,
  board: emptyBoard(me),
  winners: new Map(),
  expanded: new Set(),
  winnersPage: new Map(),
});

export const initialPlay: PlayState = initialPlayFor('');

export const withOwn = (state: PlayState, items: readonly OwnPrediction[]): PlayState => ({ ...state, book: bookFromOwn(items) });
/** FR-401: the server stored the choice; FR-404 the notice of an earlier failure goes away. */
export const withReply = (state: PlayState, reply: PredictionReply): PlayState => ({ ...state, book: bookAfterReply(state.book, reply), sending: false, notice: undefined });
export const withSending = (state: PlayState, sending: boolean): PlayState => ({ ...state, sending });
export const withNotice = (state: PlayState, notice: string | undefined): PlayState => ({ ...state, notice, sending: false });

/** FR-406: the player's scored rows; the panel talks about `scored` when given, else about the latest scored phase of the rows. */
export function withScores(state: PlayState, scores: NonNullable<PlayState['scores']>, scored?: Scored): PlayState {
  // An earlier phase named by a `results` event wins over the rows' latest: a slow start read must not move the panel back.
  return { ...state, scores, scored: scored ?? state.scored ?? latestScored(scores.items) };
}
/** Spec 019: the board state after a reducer of `board-model` (a read, a scroll, a search). */
export const withBoardState = (state: PlayState, board: BoardState): PlayState => (board === state.board ? state : { ...state, board });
/** FR-432: an event frame; a `player-joined` adds the player at once, any other frame returns the same state. */
export function withJoined(state: PlayState, data: unknown): PlayState {
  const next = lobbyAfterFrame(state.lobby, data);
  return next.outcome === 'joined' ? { ...state, lobby: next.model, board: boardPlayers(state.board, next.model.players) } : state;
}
export const withWinners = (state: PlayState, scored: Scored, names: readonly string[]): PlayState => ({ ...state, winners: new Map(state.winners).set(scoredKey(scored), names) });
export function toggleWinners(state: PlayState, key: string): PlayState {
  const expanded = new Set(state.expanded);
  if (!expanded.delete(key)) expanded.add(key);
  return { ...state, expanded, winnersPage: new Map(state.winnersPage).set(key, 0) };
}
export const pageWinners = (state: PlayState, key: string, delta: number): PlayState => ({ ...state, winnersPage: new Map(state.winnersPage).set(key, Math.max(0, (state.winnersPage.get(key) ?? 0) + delta)) });

export interface ChoiceView {
  readonly faction: number;
  readonly name: string;
  readonly selected: boolean;
}

export interface PredictView {
  readonly title: string;
  readonly line: string;
  /** The factions to choose from, in order; empty when nothing can be chosen. */
  readonly choices: readonly ChoiceView[];
  /** The "already predicted" seal, or undefined. */
  readonly seal: string | undefined;
  readonly notice: string | undefined;
  readonly sending: boolean;
  /** The countdown of the open phase (`M:SS`), from the server clock offset. */
  readonly countdown: string | undefined;
}

export interface WinnersLine {
  readonly key: string;
  readonly phase: 1 | 2;
  readonly view: WinnersView;
}

export interface PlayHud {
  /** The player chip of the top bar; undefined for a viewer who did not join. */
  readonly chip: string | undefined;
  /** The chip in two parts: the screen shortens the name only, never the score. */
  readonly chipParts: { readonly name: string; readonly stats: string } | undefined;
  /** Spec 049 FR-847: the avatar slot of the top bar player badge; undefined for a spectator. */
  readonly chipAvatar: AvatarSpec | undefined;
  readonly predict: PredictView | undefined;
  readonly result: ResultView | undefined;
  /** Spec 019: the board for the screen; undefined until something was read. */
  readonly board: BoardView | undefined;
  /** FR-448: the player who wins the finished match, for the state card. */
  readonly champion: { readonly text: string; readonly you: boolean } | undefined;
  /** FR-407: the lines under the chronicle entry of each round. */
  readonly winners: ReadonlyMap<number, readonly WinnersLine[]>;
}

export interface PlayInput {
  readonly state: PlayState;
  readonly model: LiveModel;
  /** The joined player, or undefined for a spectator. */
  readonly player: { readonly playerId: string } | undefined;
  readonly factions: readonly FactionName[];
  /** A victim reveal tour is running (FR-409): no choice is offered for the absorber yet. */
  readonly revealing: boolean;
  readonly at: number;
  /** The rounds whose absorber was forced, remembered by the session: the revealed victim is gone once the round is applied. */
  readonly forcedRounds?: ReadonlySet<number>;
  /** Spec 020: the match is client-only, so a spectator is told predictions are made from Discord. */
  readonly clientOnly?: boolean;
  /** Spec 049 FR-847: the signed-in account's avatar reference from `/me`, used before the player's row is in the board. */
  readonly avatar?: string;
}

const localName = (playerId: string): string => playerId.slice(playerId.indexOf(':') + 1);

/** The offer of the screen for the model and the player (the one place that combines the live model with `predict-model`). */
export const offerFor = (model: LiveModel, joined: boolean, revealing: boolean): Offer => offerOf(model, { joined, revealing });

export function playHud(input: PlayInput): PlayHud {
  const { state, model, player, factions } = input;
  const nameOf = (faction: number): string => factions.find((f) => f.id === faction)?.name ?? String(faction);
  // Spec 019: the player's rank and name come from the rows read; a row the list does not hold yet shows what the player read says.
  const rank = player === undefined ? undefined : boardRankOf(state.board);
  const myName = player === undefined ? undefined : (state.scores?.name ?? boardOwnName(state.board) ?? localName(player.playerId));
  const chipTotal = state.scored === undefined ? undefined : state.scores?.total;
  const chip = player === undefined || myName === undefined ? undefined : chipText(myName, chipTotal, rank);
  const parts = player === undefined || myName === undefined ? undefined : chipParts(myName, chipTotal, rank);
  const myAvatar = player === undefined ? undefined : (state.board.data.index.has(player.playerId) ? boardOwnAvatar(state.board) : input.avatar);
  const chipAvatar = player === undefined || myName === undefined ? undefined : avatarSpecOf(player.playerId, myAvatar, myName);

  const offer = offerFor(model, player !== undefined, input.revealing);
  let predict: PredictView | undefined;
  if (player !== undefined || state.notice !== undefined) {
    const text = offerText(offer, nameOf, input.clientOnly === true);
    const choiceList = offer.type === 'victim' || offer.type === 'absorber' ? offer.choices : [];
    const chosen = sentFor(state.book, offer);
    const open = offer.type === 'victim' || offer.type === 'absorber' || offer.type === 'forced';
    predict = {
      title: text.title,
      line: text.line,
      choices: choiceList.map((faction) => ({ faction, name: nameOf(faction), selected: faction === chosen })),
      seal: chosen === undefined ? undefined : sentText(nameOf(chosen)),
      // FR-471: a notice that says what the line already says is not drawn twice.
      notice: state.notice === text.line ? undefined : state.notice,
      sending: state.sending,
      countdown: open ? countdownTime(model.stage, model.timing, scheduleOf(model.stage, model.schedule, model.victim), estimateAt(model, input.at)) : undefined,
    };
  }

  const result =
    player === undefined || state.scored === undefined || state.scores === undefined
      ? undefined
      : resultView({ scored: state.scored, item: resultFor(state.scores.items, state.scored), nameOf, forced: input.forcedRounds?.has(state.scored.round) === true || (model.victim?.round === state.scored.round && model.victim.forced === true) });

  const lines = new Map<number, WinnersLine[]>();
  for (const [key, names] of state.winners) {
    const [round, phase] = key.split(':').map(Number) as [number, 1 | 2];
    const view = winnersView(phase, names, state.expanded.has(key), state.winnersPage.get(key) ?? 0);
    lines.set(round, [...(lines.get(round) ?? []), { key, phase, view }].sort((a, b) => a.phase - b.phase));
  }
  const board = boardReady(state.board)
    ? boardView(state.board, myName === undefined ? undefined : { name: myName, total: state.scores?.total ?? 0, ...(myAvatar === undefined ? {} : { avatar: myAvatar }) })
    : undefined;
  const champion = model.stage === 'finished' && boardReady(state.board) ? championLine(boardScored(state.board), player?.playerId ?? '') : undefined;
  return { chip, chipParts: parts, chipAvatar, predict, result, board, champion, winners: lines };
}

