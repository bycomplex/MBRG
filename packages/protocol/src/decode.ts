import { ERROR_ORDER, ERROR_REPLY_KEYS, type ErrorReply } from './errors';
import { isCredentialText, isDiscordPlayerId, isLocalId, isMapId, isPlayerId, isTokenPlayerId } from './ids';
import { readName } from './names';
import { isUserMapId, readUserMapName } from './upload';
import {
  EVENT_KEYS,
  HALT_REASONS,
  HISTORY_ASKER_KEYS,
  HISTORY_ENTRY_KEYS,
  HISTORY_PAGE_KEYS,
  HISTORY_TOP_KEYS,
  HISTORY_TOP_MAX,
  JOIN_REPLY_KEYS,
  LEADERBOARD_ROW_KEYS,
  OWN_PREDICTION_KEYS,
  PAGE_KEYS,
  PHASE_WINNERS_PAGE_KEYS,
  PHASE_WINNER_KEYS,
  PLAYER_LIST_ITEM_KEYS,
  PLAYER_RESULTS_PAGE_KEYS,
  PLAYER_RESULT_KEYS,
  PREDICTION_KINDS,
  PREDICTION_REPLY_KEYS,
  PROFILE_KEYS,
  MATCH_MAP_KEYS, PROFILE_RECENT_KEYS,
  PROFILE_RECENT_MAX,
  PROFILE_STATS_KEYS,
  ME_KEYS,
  ME_SIGNED_OUT_KEYS,
  OWN_MAP_KEYS,
  OWN_MAP_PENDING_KEYS,
  OWN_MAP_LIST_KEYS,
  PUBLIC_CONFIG_ALL_KEYS,
  isAvatarRef,
  isDiscordId,
  type Me,
  PUBLIC_MATCH_KEYS,
  PUBLIC_VICTIM_KEYS,
  RANKING_ASKER_KEYS,
  RANKING_PAGE_KEYS,
  RANKING_ROW_KEYS,
  RECORD_REPLY_KEYS,
  STAGES,
  STATE_REPLY_KEYS,
  type HistoryAsker,
  type HistoryEntry,
  type HistoryPage,
  type HistoryTopRow,
  type JoinReply,
  type LeaderboardRow,
  type MatchEvent,
  type OwnPrediction,
  type Page,
  type PhaseWinner,
  type PhaseWinnersPage,
  type PlayerListItem,
  type PlayerResult,
  type PlayerResultsPage,
  type PredictionReply,
  type MatchMap,
  type ProfileReply,
  type ProfileRecentMatch,
  type ProfileStats,
  type OwnMap,
  type OwnMapPending,
  type OwnMapList,
  type PublicConfig,
  type PublicMatch,
  type PublicSchedule,
  type PublicState,
  type PublicVictim,
  type RankingAsker,
  type RankingPage,
  type RankingRow,
  type RecordReply,
  type StateReply,
  type Timing,
} from './wire';

/**
 * Readers of what the server sends (PD36): untrusted JSON in, a typed value or the first failing field out. Every shape is
 * read with the exact key set of its encoder (a missing, extra, inherited or ill-typed member is refused), the own-property
 * rule (a member exists only as an own property) and whole non-negative numbers. The input is never changed and the value
 * is a fresh copy. A refusal names a field (a dotted path), never a value.
 */

/** The result of a reader: the value, or the first failing field in the key order of the shape. */
export type Decoded<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly field: string };

/** The result of `readEvent`: a known event, an event of a type this client does not know (only its number), or a refusal. */
export type EventRead =
  | { readonly status: 'known'; readonly event: MatchEvent }
  | { readonly status: 'unknown'; readonly seq: number }
  | { readonly status: 'invalid'; readonly field: string };

type Raw = Record<string, unknown>;
type Reader<T> = (v: unknown, field: string) => T;

class Refusal extends Error {
  constructor(readonly field: string) {
    super('refused');
  }
}
const refuse = (field: string): never => {
  throw new Refusal(field);
};
const run = <T>(read: () => T): Decoded<T> => {
  try {
    return { ok: true, value: read() };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, field: e.field };
    throw e;
  }
};

const own = (o: Raw, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
const HEX64 = /^[0-9a-f]{64}$/;

const int =
  (min: number): Reader<number> =>
  (v, f) =>
    isInt(v, min) ? v : refuse(f);
const oneOf =
  <T extends string>(list: readonly T[]): Reader<T> =>
  (v, f) =>
    typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : refuse(f);
const textWhere =
  (test: (v: string) => boolean): Reader<string> =>
  (v, f) =>
    typeof v === 'string' && test(v) ? v : refuse(f);
const text = textWhere((v) => v.length > 0);
const hex = textWhere((v) => HEX64.test(v));
/** A name as the server serves it: valid under the name rule and already in its trimmed NFC form (FR-384). */
const nameOf: Reader<string> = (v, f) => {
  const read = readName(v);
  return read.ok && read.name === v ? read.name : refuse(f);
};
/**
 * The optional `avatar` of a player row or event (spec 049 FR-844): a Discord avatar hash, present only on a `discord:<id>` player.
 * Absent gives an empty object, so the member is never written as `undefined`.
 */
function avatarOf(m: Members, playerId: string): { avatar?: string } {
  if (!m.has('avatar')) return {};
  const avatar = m.get('avatar', textWhere(isAvatarRef));
  return isDiscordPlayerId(playerId) ? { avatar } : refuse(m.path('avatar'));
}
const bool: Reader<boolean> = (v, f) => (typeof v === 'boolean' ? v : refuse(f));
const list =
  <T>(item: Reader<T>): Reader<T[]> =>
  (v, f) =>
    Array.isArray(v) ? v.map((x, i) => item(x, `${f}[${i}]`)) : refuse(f);
const nullOr =
  <T>(item: Reader<T>): Reader<T | null> =>
  (v, f) =>
    v === null ? null : item(v, f);
const ids = list(int(1));
const pair: Reader<readonly [number, number]> = (v, f) => {
  if (!Array.isArray(v) || v.length !== 2) return refuse(f);
  return [int(1)(v[0], `${f}[0]`), int(1)(v[1], `${f}[1]`)];
};
const pairs = list(pair);
const phase: Reader<1 | 2> = (v, f) => (v === 1 || v === 2 ? v : refuse(f));

/** The members of one object, read in key order; `done` refuses the first member outside the key set (sorted). */
interface Members {
  get<T>(key: string, read: Reader<T>): T;
  has(key: string): boolean;
  path(key: string): string;
}

function object<T>(v: unknown, field: string, keys: readonly string[], body: (m: Members) => T): T {
  if (!isObject(v)) return refuse(field === '' ? 'body' : field);
  const path = (key: string): string => (field === '' ? key : `${field}.${key}`);
  const members: Members = {
    get: (key, read) => (own(v, key) ? read(v[key], path(key)) : refuse(path(key))),
    has: (key) => own(v, key),
    path,
  };
  const out = body(members);
  const extra = Object.keys(v)
    .filter((k) => !keys.includes(k))
    .sort()[0];
  if (extra !== undefined) refuse(path(extra));
  return out;
}

/** An optional member: read when present, and refused when its presence disagrees with `expected`. */
function optional<T>(m: Members, key: string, expected: boolean, read: Reader<T>): T | undefined {
  if (m.has(key) !== expected) return refuse(m.path(key));
  return expected ? m.get(key, read) : undefined;
}

const timing: Reader<Timing> = (v, f) => {
  if (v === 'manual') return v;
  return object(v, f, ['i', 'l1', 'l2'], (m) => ({ i: m.get('i', int(0)), l1: m.get('l1', int(0)), l2: m.get('l2', int(0)) }));
};

const schedule: Reader<PublicSchedule> = (v, f) =>
  object(v, f, ['c1', 'c2', 'a'], (m) => ({ c1: m.get('c1', int(0)), c2: m.get('c2', int(0)), a: m.get('a', int(0)) }));

const stateOf =
  (applied: number): Reader<PublicState> =>
  (v, f) =>
    object(v, f, ['mode', 'round', 'owners'], (m) => {
      m.get('mode', oneOf(['classic']));
      const round = m.get('round', int(0));
      if (round !== applied) refuse(m.path('round'));
      return { mode: 'classic', round, owners: m.get('owners', pairs) };
    });

/** `c2` and `a` are null together (a match without a clock) or both whole; `manual` fixes which when it is known. */
function anchors(m: Members, manual: boolean | undefined): { c2: number | null; a: number | null } {
  const c2 = m.get('c2', nullOr(int(0)));
  const a = m.get('a', nullOr(int(0)));
  if (manual !== undefined && (c2 === null) !== manual) refuse(m.path('c2'));
  if ((c2 === null) !== (a === null)) refuse(m.path('a'));
  return { c2, a };
}

/** The forced mark exists only when true (a single candidate): absent gives `undefined`, `false` or anything else is refused. */
function forcedMark(m: Members): true | undefined {
  return m.has('forced') ? m.get('forced', (v, f) => (v === true ? true : refuse(f))) : undefined;
}

/** The victim is among the living and every candidate is too (the neighbours it can be absorbed by are alive). */
function withinLiving(m: Members, victim: number, candidates: readonly number[], living: readonly number[]): void {
  if (!living.includes(victim)) refuse(m.path('victim'));
  if (candidates.some((c) => !living.includes(c))) refuse(m.path('candidates'));
}

/** `round` is the round being decided, which must be the one after the applied rounds. */
const victimOf =
  (manual: boolean, applied: number): Reader<PublicVictim> =>
  (v, f) =>
    object(v, f, PUBLIC_VICTIM_KEYS, (m) => {
      const round = m.get('round', int(1));
      if (round !== applied + 1) refuse(m.path('round'));
      const victim = m.get('victim', int(1));
      const candidates = m.get('candidates', ids);
      const living = m.get('living', ids);
      withinLiving(m, victim, candidates, living);
      const revealedAt = m.get('revealedAt', int(0));
      const { c2, a } = anchors(m, manual);
      const forced = forcedMark(m);
      const seq = m.get('seq', int(1));
      return forced ? { round, victim, candidates, living, revealedAt, c2, a, forced, seq } : { round, victim, candidates, living, revealedAt, c2, a, seq };
    });

const RUNNING = ['phase-1', 'phase-2', 'locked'] as const;
const SCHEDULE_STAGES = [...RUNNING, 'lobby', 'expired'] as const;
const isRunning = (stage: string): boolean => (RUNNING as readonly string[]).includes(stage);

/** The public view of a match (the `GET /matches/{id}` reply and the `match` of a creation or advance reply). */
export function readPublicMatch(input: unknown): Decoded<PublicMatch> {
  return run(() =>
    object(input, '', PUBLIC_MATCH_KEYS, (m) => {
      const matchId = m.get('matchId', text);
      const mapId = m.get('mapId', textWhere(isMapId));
      const mapDigest = m.get('mapDigest', hex);
      const totalRounds = m.get('totalRounds', int(1));
      const clock = m.get('timing', timing);
      const commitment = m.get('commitment', hex);
      const stage = m.get('stage', oneOf(STAGES));
      const appliedRounds = m.get('appliedRounds', int(0));
      // The applied rounds fit the stage: all of them when finished, fewer than the total while the match runs.
      const allApplied = appliedRounds === totalRounds;
      if (appliedRounds > totalRounds || (stage !== 'halted' && (stage === 'finished') !== allApplied)) refuse(m.path('appliedRounds'));
      const state = m.get('state', stateOf(appliedRounds));
      const stateDigest = m.get('stateDigest', hex);
      const lastSeq = m.get('lastSeq', int(1));
      const reportedTime = m.get('reportedTime', int(0));
      const view: { -readonly [K in keyof PublicMatch]: PublicMatch[K] } = {
        matchId, mapId, mapDigest, totalRounds, timing: clock, commitment, stage, appliedRounds, state, stateDigest, lastSeq, reportedTime,
      };
      const count = m.has('playerCount') ? m.get('playerCount', int(0)) : undefined;
      if (count === undefined && (stage === 'lobby' || stage === 'expired')) refuse(m.path('playerCount'));
      if (count !== undefined) view.playerCount = count;
      if (m.has('clientOnly')) view.clientOnly = m.get('clientOnly', (v, f) => (v === true ? true : refuse(f)));
      const sched = optional(m, 'schedule', isRunning(stage) && clock !== 'manual', schedule);
      if (sched !== undefined) view.schedule = sched;
      // The victim fields: required in phase-2 and locked, optional after a reveal in halted, never elsewhere.
      const victimStage = stage === 'phase-2' || stage === 'locked';
      if (m.has('victim') || victimStage) {
        if (!victimStage && stage !== 'halted') refuse(m.path('victim'));
        view.victim = m.get('victim', victimOf(clock === 'manual', appliedRounds));
      }
      const winner = optional(m, 'winner', stage === 'finished', int(1));
      if (winner !== undefined) view.winner = winner;
      const secret = optional(m, 'matchSecret', stage === 'finished', hex);
      if (secret !== undefined) view.matchSecret = secret;
      const halt = optional(m, 'haltReason', stage === 'halted', oneOf(HALT_REASONS));
      if (halt !== undefined) view.haltReason = halt;
      return view;
    }),
  );
}

const recordOf: Reader<RecordReply> = (v, f) =>
  object(v, f, RECORD_REPLY_KEYS, (m) => ({
    round: m.get('round', int(1)),
    eliminated: m.get('eliminated', int(1)),
    absorber: m.get('absorber', int(1)),
    transferred: m.get('transferred', ids),
  }));

/** The reply of `GET /matches/{id}/states/{round}`. */
export function readStateReply(input: unknown): Decoded<StateReply> {
  return run(() =>
    object(input, '', STATE_REPLY_KEYS, (m) => ({
      round: m.get('round', int(0)),
      owners: m.get('owners', pairs),
      stateDigest: m.get('stateDigest', hex),
      reportedTime: m.get('reportedTime', int(0)),
    })),
  );
}

/** The reply of `GET /matches/{id}/records/{round}`. */
export function readRecordReply(input: unknown): Decoded<RecordReply> {
  return run(() => recordOf(input, ''));
}

/** An error reply (FR-301): `kind`, then `items`, `stage`, `appliedRounds`, `retryAfter` when present. */
export function readErrorReply(input: unknown): Decoded<ErrorReply> {
  return run(() =>
    object(input, '', ERROR_REPLY_KEYS, (m) => {
      const out: { -readonly [K in keyof ErrorReply]: ErrorReply[K] } = { kind: m.get('kind', oneOf(ERROR_ORDER)) };
      if (m.has('items')) out.items = m.get('items', list(textWhere(() => true)));
      if (m.has('stage')) out.stage = m.get('stage', oneOf(STAGES));
      if (m.has('appliedRounds')) out.appliedRounds = m.get('appliedRounds', int(0));
      if (m.has('retryAfter')) out.retryAfter = m.get('retryAfter', int(1));
      return out;
    }),
  );
}

/** The kind of a prediction and its `round`, present exactly for `victim` and `absorber`. */
function kindAndRound(m: Members): { kind: PredictionReply['kind']; round?: number } {
  const kind = m.get('kind', oneOf(PREDICTION_KINDS));
  const round = optional(m, 'round', kind !== 'winner', int(1));
  return round === undefined ? { kind } : { kind, round };
}

/** The reply of an accepted prediction (FR-267). */
export function readPredictionReply(input: unknown): Decoded<PredictionReply> {
  return run(() =>
    object(input, '', PREDICTION_REPLY_KEYS, (m) => {
      const head = kindAndRound(m);
      return { ...head, choice: m.get('choice', int(1)), version: m.get('version', int(1)) };
    }),
  );
}

const ownPrediction: Reader<OwnPrediction> = (v, f) =>
  object(v, f, OWN_PREDICTION_KEYS, (m) => {
    const playerId = m.get('playerId', textWhere(isLocalId));
    const head = kindAndRound(m);
    return { playerId, ...head, choice: m.get('choice', int(1)), version: m.get('version', int(1)) };
  });

const pageOf = <T>(item: Reader<T>): Reader<Page<T>> => (v, f) =>
  object(v, f, PAGE_KEYS, (m) => {
    const items = m.get('items', list(item));
    return m.has('next') ? { items, next: m.get('next', text) } : { items };
  });

/** A page of the caller's own predictions (FR-270). */
export function readOwnPredictionsPage(input: unknown): Decoded<Page<OwnPrediction>> {
  return run(() => pageOf(ownPrediction)(input, ''));
}

const playerResult: Reader<PlayerResult> = (v, f) =>
  object(v, f, PLAYER_RESULT_KEYS, (m) => {
    const head = kindAndRound(m);
    const choice = m.get('choice', int(1));
    const correct = m.get('correct', bool);
    const points = m.get('points', int(0));
    if (!correct && points !== 0) refuse(m.path('points'));
    return { ...head, choice, correct, points };
  });

/** A page of a player's scored predictions. */
export function readPlayerResultsPage(input: unknown): Decoded<PlayerResultsPage> {
  return run(() =>
    object(input, '', PLAYER_RESULTS_PAGE_KEYS, (m) => {
      const playerId = m.get('playerId', textWhere(isPlayerId));
      const total = m.get('total', int(0));
      const items = m.get('items', list(playerResult));
      return {
        playerId,
        total,
        items,
        ...(m.has('next') ? { next: m.get('next', text) } : {}),
        ...(m.has('name') ? { name: m.get('name', nameOf) } : {}),
      };
    }),
  );
}

const leaderboardRow: Reader<LeaderboardRow> = (v, f) =>
  object(v, f, LEADERBOARD_ROW_KEYS, (m) => {
    const rank = m.get('rank', int(1));
    const playerId = m.get('playerId', textWhere(isPlayerId));
    const total = m.get('total', int(0));
    const correctVictims = m.get('correctVictims', int(0));
    const correctAbsorbers = m.get('correctAbsorbers', int(0));
    const correctWinner = m.get('correctWinner', (x, ff) => (x === 0 || x === 1 ? x : refuse(ff)));
    const name = m.has('name') ? { name: m.get('name', nameOf) } : {};
    return { rank, playerId, total, correctVictims, correctAbsorbers, correctWinner, ...name, ...avatarOf(m, playerId) };
  });

/** A page of the leaderboard. */
export function readLeaderboardPage(input: unknown): Decoded<Page<LeaderboardRow>> {
  return run(() => pageOf(leaderboardRow)(input, ''));
}

const historyTop: Reader<HistoryTopRow> = (v, f) =>
  object(v, f, HISTORY_TOP_KEYS, (m) => {
    const playerId = m.get('playerId', textWhere(isPlayerId));
    const name = m.has('name') ? m.get('name', nameOf) : undefined;
    return { playerId, ...(name === undefined ? {} : { name }), points: m.get('points', int(1)), rank: m.get('rank', int(1)) };
  });

/** `{ played: false }` or `{ points, rank }`, and nothing else. */
const historyAsker: Reader<HistoryAsker> = (v, f) =>
  object(v, f, HISTORY_ASKER_KEYS, (m) => {
    if (m.has('played')) {
      m.get('played', (x, ff) => (x === false ? x : refuse(ff)));
      if (m.has('points')) refuse(m.path('points'));
      if (m.has('rank')) refuse(m.path('rank'));
      return { played: false };
    }
    return { points: m.get('points', int(0)), rank: m.get('rank', int(1)) };
  });

const historyEntry: Reader<HistoryEntry> = (v, f) =>
  object(v, f, HISTORY_ENTRY_KEYS, (m) => {
    const matchId = m.get('matchId', text);
    const mapId = m.get('mapId', textWhere(isMapId));
    const finishedAt = m.get('finishedAt', int(0));
    const winner = m.get('winner', int(1));
    const playerCount = m.get('playerCount', int(0));
    const top = m.get('top', (x, ff) => {
      const rows = list(historyTop)(x, ff);
      return rows.length <= HISTORY_TOP_MAX ? rows : refuse(ff);
    });
    const more = m.get('more', int(0));
    if (top.length + more > playerCount) refuse(m.path('more'));
    const base = { matchId, mapId, finishedAt, winner, playerCount, top, more };
    return m.has('asker') ? { ...base, asker: m.get('asker', historyAsker) } : base;
  });

/** A page of the history of a community: `items`, the snapshot `total` (at least the items) and `next` when present. */
export function readHistoryPage(input: unknown): Decoded<HistoryPage> {
  return run(() =>
    object(input, '', HISTORY_PAGE_KEYS, (m) => {
      const items = m.get('items', list(historyEntry));
      const total = m.get('total', int(0));
      if (items.length > total) refuse(m.path('total'));
      return m.has('next') ? { items, total, next: m.get('next', text) } : { items, total };
    }),
  );
}

/** The statistics of one ranking row or of the asker (spec 025 FR-564): `correct <= scored` and `won <= played <= scored`. */
const rankingStats = (m: Members): { points: number; correct: number; scored: number; played: number; won: number } => {
  const points = m.get('points', int(0));
  const correct = m.get('correct', int(0));
  const scored = m.get('scored', int(0));
  const played = m.get('played', int(0));
  const won = m.get('won', int(0));
  if (correct > scored) refuse(m.path('correct'));
  if (played > scored) refuse(m.path('played'));
  if (won > played) refuse(m.path('won'));
  return { points, correct, scored, played, won };
};

const rankingRow: Reader<RankingRow> = (v, f) =>
  object(v, f, RANKING_ROW_KEYS, (m) => {
    const playerId = m.get('playerId', textWhere(isPlayerId));
    const name = m.has('name') ? m.get('name', nameOf) : undefined;
    const row = { playerId, ...(name === undefined ? {} : { name }), ...rankingStats(m) };
    return m.has('rank') ? { ...row, rank: m.get('rank', int(1)) } : row;
  });

/** The asker's statistics (with an optional rank) or `{ played: false }` alone, and nothing else. */
const rankingAsker: Reader<RankingAsker> = (v, f) =>
  object(v, f, RANKING_ASKER_KEYS, (m) => {
    // `played` is the number of matches played in the statistics form and the `false` mark of the no-row form.
    const played = m.has('played')
      ? m.get('played', (x, ff) => (x === false || isInt(x, 0) ? x : refuse(ff)))
      : undefined;
    if (played === false) {
      for (const k of ['points', 'correct', 'scored', 'won', 'rank'] as const) if (m.has(k)) refuse(m.path(k));
      return { played: false };
    }
    if (typeof played !== 'number') return refuse(m.path('played'));
    const points = m.get('points', int(0));
    const correct = m.get('correct', int(0));
    const scored = m.get('scored', int(0));
    const won = m.get('won', int(0));
    if (correct > scored) refuse(m.path('correct'));
    if (played > scored) refuse(m.path('played'));
    if (won > played) refuse(m.path('won'));
    const stats = { points, correct, scored, played, won };
    return m.has('rank') ? { ...stats, rank: m.get('rank', int(1)) } : stats;
  });

/** A page of the ranking of a community: `items`, the snapshot `total` (at least the items), `next` and the `asker` when present. */
export function readRankingPage(input: unknown): Decoded<RankingPage> {
  return run(() =>
    object(input, '', RANKING_PAGE_KEYS, (m) => {
      const items = m.get('items', list(rankingRow));
      const total = m.get('total', int(0));
      if (items.length > total) refuse(m.path('total'));
      const base = m.has('next') ? { items, total, next: m.get('next', text) } : { items, total };
      return m.has('asker') ? { ...base, asker: m.get('asker', rankingAsker) } : base;
    }),
  );
}

const phaseWinner: Reader<PhaseWinner> = (v, f) =>
  object(v, f, PHASE_WINNER_KEYS, (m) => ({
    playerId: m.get('playerId', textWhere(isPlayerId)),
    name: m.get('name', nameOf),
  }));

/** A page of the named players who guessed a scored phase right. */
export function readPhaseWinnersPage(input: unknown): Decoded<PhaseWinnersPage> {
  return run(() =>
    object(input, '', PHASE_WINNERS_PAGE_KEYS, (m) => {
      const round = m.get('round', int(1));
      const ph = m.get('phase', phase);
      const items = m.get('items', list(phaseWinner));
      return m.has('next') ? { round, phase: ph, items, next: m.get('next', text) } : { round, phase: ph, items };
    }),
  );
}

const playersItem: Reader<PlayerListItem> = (v, f) =>
  object(v, f, PLAYER_LIST_ITEM_KEYS, (m) => {
    const playerId = m.get('playerId', textWhere(isTokenPlayerId));
    const name = m.get('name', nameOf);
    const joinedSeq = m.get('joinedSeq', int(1));
    return { playerId, name, joinedSeq, ...avatarOf(m, playerId) };
  });

/** A page of the players of a match (FR-385). */
export function readPlayersPage(input: unknown): Decoded<Page<PlayerListItem>> {
  return run(() => pageOf(playersItem)(input, ''));
}

/** The reply to a join (FR-377). */
export function readJoinReply(input: unknown): Decoded<JoinReply> {
  return run(() =>
    object(input, '', JOIN_REPLY_KEYS, (m) => {
      const playerId = m.get('playerId', textWhere(isTokenPlayerId));
      const name = m.get('name', nameOf);
      const playerToken = m.get('playerToken', textWhere(isCredentialText));
      const match = m.get('match', (v, f) => {
        const read = readPublicMatch(v);
        return read.ok ? read.value : refuse(`${f}.${read.field}`);
      });
      return { playerId, name, playerToken, match };
    }),
  );
}

/**
 * The public config (FR-416): exact key set, whole numbers >= 1, map ids of the map-id shape without duplicates, and an
 * `enabled` that agrees with the list (true exactly when it is not empty).
 */
/** Who the caller is (spec 048 FR-825): `{signedIn:false}` exactly, or the five members of a signed-in account. */
export function readMe(input: unknown): Decoded<Me> {
  return run(() => {
    if (isObject(input) && input.signedIn === false) return object(input, '', ME_SIGNED_OUT_KEYS, () => ({ signedIn: false as const }));
    return object(input, '', ME_KEYS, (m) => {
      if (m.get('signedIn', bool) !== true) refuse(m.path('signedIn'));
      const discordId = m.get('discordId', textWhere(isDiscordId));
      const name = m.get('name', nameOf);
      const avatar = m.get('avatar', nullOr(textWhere(isAvatarRef)));
      const admin = m.get('admin', bool);
      return { signedIn: true as const, discordId, name, avatar, admin };
    });
  });
}

const profileRecent: Reader<ProfileRecentMatch> = (v, f) =>
  object(v, f, PROFILE_RECENT_KEYS, (m) => {
    const matchId = m.get('matchId', text);
    const mapId = m.get('mapId', textWhere(isMapId));
    const mapName = m.has('mapName') ? m.get('mapName', textWhere((t) => readUserMapName(t) === t)) : undefined;
    const finishedAt = m.get('finishedAt', int(0));
    const playerCount = m.get('playerCount', int(1));
    const rank = m.get('rank', int(1));
    if (rank > playerCount) refuse(m.path('rank'));
    const points = m.get('points', int(0));
    const correct = m.get('correct', int(0));
    const scored = m.get('scored', int(1));
    if (correct > scored) refuse(m.path('correct'));
    return { matchId, mapId, ...(mapName === undefined ? {} : { mapName }), finishedAt, playerCount, rank, points, correct, scored };
  });

const profileStats: Reader<ProfileStats> = (v, f) =>
  object(v, f, PROFILE_STATS_KEYS, (m) => {
    const matchesPlayed = m.get('matchesPlayed', int(0));
    const correctPredictions = m.get('correctPredictions', int(0));
    const scoredPredictions = m.get('scoredPredictions', int(0));
    if (correctPredictions > scoredPredictions || scoredPredictions < matchesPlayed) refuse(m.path('scoredPredictions'));
    const bestRank = optional(m, 'bestRank', matchesPlayed > 0, int(1));
    const wins = m.get('wins', int(0));
    if (wins > matchesPlayed) refuse(m.path('wins'));
    const totalPoints = m.get('totalPoints', int(0));
    const base = { matchesPlayed, correctPredictions, scoredPredictions, wins, totalPoints };
    return bestRank === undefined ? base : { matchesPlayed, correctPredictions, scoredPredictions, bestRank, wins, totalPoints };
  });

/** The profile of the signed-in account (spec 049 FR-852, FR-855..FR-857): exact key set, at most 5 recent matches, counts that agree. */
export function readProfile(input: unknown): Decoded<ProfileReply> {
  return run(() =>
    object(input, '', PROFILE_KEYS, (m) => {
      const discordId = m.get('discordId', textWhere(isDiscordId));
      const name = m.get('name', nameOf);
      const avatar = m.has('avatar') ? m.get('avatar', textWhere(isAvatarRef)) : undefined;
      const createdAt = m.get('createdAt', int(0));
      const stats = m.get('stats', profileStats);
      const recentMatches = m.get('recentMatches', list(profileRecent));
      if (recentMatches.length > PROFILE_RECENT_MAX || recentMatches.length > stats.matchesPlayed) refuse(m.path('recentMatches'));
      const base = { discordId, name, createdAt, stats, recentMatches };
      return avatar === undefined ? base : { discordId, name, avatar, createdAt, stats, recentMatches };
    }),
  );
}

export function readPublicConfig(input: unknown): Decoded<PublicConfig> {
  return run(() =>
    object(input, '', PUBLIC_CONFIG_ALL_KEYS, (m) => {
      const maps = m.get('maps', list(textWhere(isMapId)));
      const dup = maps.findIndex((id, i) => maps.indexOf(id) !== i);
      if (dup >= 0) refuse(`${m.path('maps')}[${dup}]`);
      const minInterval = m.get('minInterval', int(1));
      const maxInterval = m.get('maxInterval', int(1));
      const minPhase1 = m.get('minPhase1', int(1));
      const minPhase2 = m.get('minPhase2', int(1));
      const maxPlayers = m.get('maxPlayers', int(1));
      const enabled = m.get('enabled', bool);
      if (enabled !== maps.length > 0) refuse(m.path('enabled'));
      const signIn = m.get('signIn', bool);
      const base = { maps, minInterval, maxInterval, minPhase1, minPhase2, maxPlayers, enabled, signIn };
      // Spec 052: `userMaps` exists only when true; `false` is refused, so the writer has one form only.
      return m.has('userMaps') ? { ...base, userMaps: m.get('userMaps', (v, f) => (v === true ? true : refuse(f))) } : base;
    }),
  );
}

const ownMapPending: Reader<OwnMapPending> = (v, f) =>
  object(v, f, OWN_MAP_PENDING_KEYS, (m) => ({ version: m.get('version', int(1)), runningMatches: m.get('runningMatches', int(0)) }));

const ownMap: Reader<OwnMap> = (v, f) =>
  object(v, f, OWN_MAP_KEYS, (m) => ({
    id: m.get('id', textWhere(isUserMapId)),
    name: m.get('name', textWhere((t) => readUserMapName(t) === t)),
    version: m.get('version', int(1)),
    digest: m.get('digest', hex),
    territories: m.get('territories', int(1)),
    factions: m.get('factions', int(2)),
    bytes: m.get('bytes', int(1)),
    flags: m.get('flags', bool),
    updatedAt: m.get('updatedAt', int(0)),
    ...(m.has('pending') ? { pending: m.get('pending', ownMapPending) } : {}),
  }));

/** The name of the private map of a match (spec 052 FR-977). */
export function readMatchMap(input: unknown): Decoded<MatchMap> {
  return run(() => object(input, '', MATCH_MAP_KEYS, (m) => ({ name: m.get('name', textWhere((t) => readUserMapName(t) === t)) })));
}

/** One private map of the owner (spec 052 FR-975). */
export function readOwnMap(input: unknown): Decoded<OwnMap> {
  return run(() => ownMap(input, ''));
}

/** The reply of `GET /account/maps` (spec 052 FR-975). */
export function readOwnMapList(input: unknown): Decoded<OwnMapList> {
  return run(() => object(input, '', OWN_MAP_LIST_KEYS, (m) => ({ items: m.get('items', list(ownMap)) })));
}

const knownEvent = (type: MatchEvent['type'], input: unknown): MatchEvent =>
  object(input, '', EVENT_KEYS[type], (m): MatchEvent => {
    m.get('type', oneOf([type]));
    const seq = m.get('seq', int(1));
    switch (type) {
      case 'phase-closed':
        return { type, seq, round: m.get('round', int(1)), phase: m.get('phase', phase), at: m.get('at', int(0)) };
      case 'victim-revealed': {
        const round = m.get('round', int(1));
        const victim = m.get('victim', int(1));
        const candidates = m.get('candidates', ids);
        const living = m.get('living', ids);
        withinLiving(m, victim, candidates, living);
        const revealedAt = m.get('revealedAt', int(0));
        const { c2, a } = anchors(m, undefined);
        const forced = forcedMark(m);
        const reportedTime = m.get('reportedTime', int(0));
        return forced
          ? { type, seq, round, victim, candidates, living, revealedAt, c2, a, forced, reportedTime }
          : { type, seq, round, victim, candidates, living, revealedAt, c2, a, reportedTime };
      }
      case 'round-applied': {
        const round = m.get('round', int(1));
        const record = m.get('record', recordOf);
        if (record.round !== round) refuse(m.path('record.round'));
        return { type, seq, round, record, stateDigest: m.get('stateDigest', hex), appliedAt: m.get('appliedAt', int(0)) };
      }
      case 'results':
        return { type, seq, round: m.get('round', int(1)), phase: m.get('phase', phase) };
      case 'schedule': {
        const stage = m.get('stage', oneOf(SCHEDULE_STAGES));
        if (m.has('schedule') && (stage === 'lobby' || stage === 'expired')) refuse(m.path('schedule'));
        const sched = m.has('schedule') ? m.get('schedule', schedule) : undefined;
        const reportedTime = m.get('reportedTime', int(0));
        return sched === undefined ? { type, seq, stage, reportedTime } : { type, seq, stage, schedule: sched, reportedTime };
      }
      case 'match-finished':
        return {
          type,
          seq,
          winner: m.get('winner', int(1)),
          matchSecret: m.get('matchSecret', hex),
          rule: m.get('rule', text),
          reportedTime: m.get('reportedTime', int(0)),
        };
      case 'match-halted':
        return { type, seq, round: m.get('round', int(1)), reason: m.get('reason', oneOf(HALT_REASONS)), reportedTime: m.get('reportedTime', int(0)) };
      case 'player-joined': {
        const playerId = m.get('playerId', textWhere(isTokenPlayerId));
        const name = m.get('name', nameOf);
        return { type, seq, playerId, name, ...avatarOf(m, playerId) };
      }
    }
  });

/**
 * One event frame payload. A type this client does not know with a whole `seq` is `unknown` (the model consumes it by
 * number: forward compatibility); a known type with a refused payload, or an unknown type without a whole `seq`, is `invalid`.
 */
export function readEvent(input: unknown): EventRead {
  if (!isObject(input)) return { status: 'invalid', field: 'body' };
  const type = own(input, 'type') ? input.type : undefined;
  if (typeof type !== 'string') return { status: 'invalid', field: 'type' };
  if (!Object.prototype.hasOwnProperty.call(EVENT_KEYS, type)) {
    const seq = own(input, 'seq') ? input.seq : undefined;
    return isInt(seq, 1) ? { status: 'unknown', seq } : { status: 'invalid', field: 'seq' };
  }
  const read = run(() => knownEvent(type as MatchEvent['type'], input));
  return read.ok ? { status: 'known', event: read.value } : { status: 'invalid', field: read.field };
}
