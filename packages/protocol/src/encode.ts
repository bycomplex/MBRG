import { ERROR_ORDER, ERROR_REPLY_KEYS, listsSeveral, type ErrorReply } from './errors';
import { isCredentialText, isDiscordPlayerId, isLocalId, isMapId, isPlayerId, isTokenPlayerId } from './ids';
import { readName } from './names';
import { isUserMapId, readUserMapName } from './upload';
import { encodePublicMatch } from './public';
import {
  ADVANCE_REPLY_KEYS,
  CREATION_REPLY_KEYS,
  EVENT_KEYS,
  HALT_REASONS,
  HISTORY_ASKER_KEYS,
  HISTORY_ENTRY_KEYS,
  HISTORY_PAGE_KEYS,
  HISTORY_TOP_KEYS,
  HISTORY_TOP_MAX,
  JOIN_REPLY_KEYS,
  LEADERBOARD_ROW_KEYS,
  MATCH_SUMMARY_KEYS,
  OWN_PREDICTION_KEYS,
  PAGE_KEYS,
  PHASE_RESULTS_PAGE_KEYS,
  PHASE_RESULT_KEYS,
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
  OWN_MAP_KEYS,
  OWN_MAP_PENDING_KEYS,
  OWN_MAP_LIST_KEYS,
  PUBLIC_CONFIG_ALL_KEYS,
  PUBLIC_CONFIG_KEYS,
  isAvatarRef,
  isDiscordId,
  type Me,
  RANKING_ASKER_KEYS,
  RANKING_PAGE_KEYS,
  RANKING_ROW_KEYS,
  RECORD_REPLY_KEYS,
  STAGES,
  STATE_REPLY_KEYS,
  STEP_CAUSES,
  STEP_INFO_KEYS,
  STEP_KINDS,
  type AdvanceReply,
  type CreationReply,
  type JoinReply,
  type HistoryPage,
  type LeaderboardRow,
  type MatchEvent,
  type MatchSummary,
  type OwnPrediction,
  type Page,
  type PhaseResultsPage,
  type PhaseWinnersPage,
  type PlayerListItem,
  type PlayerResultsPage,
  type PredictionReply,
  type MatchMap,
  type ProfileReply,
  type OwnMap,
  type OwnMapList,
  type PublicConfig,
  type RankingPage,
  type RecordReply,
  type StateReply,
} from './wire';

/**
 * The wire encoders (FR-257 (encoders), FR-301 (reply shapes), PD19). Each writes the keys of its reply in the order of
 * its key list whatever the order of the input object, omits an absent member (a member that is not an own property or
 * is `undefined`; never `null`), and refuses an input that carries a key outside its list, an inherited field, or a
 * value out of shape. Equal inputs give equal bytes. Messages name fields, never values.
 */

type Raw = Record<string, unknown>;

const bad = (what: string): never => {
  throw new RangeError(`invalid reply: ${what}`);
};
const own = (o: Raw, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const present = (o: Raw, k: string): boolean => own(o, k) && o[k] !== undefined;
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
const HEX64 = /^[0-9a-f]{64}$/;
const oneOf = (list: readonly string[], v: unknown): v is string => typeof v === 'string' && list.includes(v);

function objectOf(v: unknown, what: string, keys: readonly string[]): Raw {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad(`${what} is not an object`);
  const o = v as Raw;
  for (const k of Object.keys(o)) if (!keys.includes(k)) bad(`${what} has a field outside its key list (${k})`);
  return o;
}

/** Joins `"key":text` for the members given, in the order of `keys`; a writer returning undefined omits its member. */
function write(
  o: Raw,
  what: string,
  keys: readonly string[],
  writers: Record<string, (v: unknown) => string>,
  optional: readonly string[] = [],
  nullable: readonly string[] = [],
): string {
  const parts: string[] = [];
  for (const k of keys) {
    if (!present(o, k)) {
      if (!optional.includes(k)) bad(`${what}.${k} is required`);
      continue;
    }
    if (o[k] === null) {
      if (!nullable.includes(k)) bad(`${what}.${k} is null`);
      parts.push(`${JSON.stringify(k)}:null`);
      continue;
    }
    const writer = writers[k];
    if (writer === undefined) return bad(`${what}.${k} has no writer`);
    parts.push(`${JSON.stringify(k)}:${writer(o[k])}`);
  }
  return `{${parts.join(',')}}`;
}

const int = (what: string, min: number) => (v: unknown): string => (isInt(v, min) ? String(v) : bad(`${what} is not a whole number >= ${min}`));
const text = (what: string, test: (v: string) => boolean = (v) => v.length > 0) => (v: unknown): string =>
  typeof v === 'string' && test(v) ? JSON.stringify(v) : bad(`${what} is not a valid text`);
const member = (what: string, list: readonly string[]) => (v: unknown): string => (oneOf(list, v) ? JSON.stringify(v) : bad(`${what} is not allowed`));
const hex64 = (what: string) => (v: unknown): string => (typeof v === 'string' && HEX64.test(v) ? `"${v}"` : bad(`${what} is not 64 hex characters`));
const ids = (what: string) => (v: unknown): string =>
  Array.isArray(v) && v.every((x) => isInt(x, 1)) ? `[${(v as number[]).join(',')}]` : bad(`${what} is not a list of ids`);

/** The error reply: `kind`, then `items`, `stage`, `appliedRounds`, `retryAfter` when present (C6). */
export function encodeError(reply: ErrorReply): string {
  const o = objectOf(reply, 'error', ERROR_REPLY_KEYS);
  return write(
    o,
    'error',
    ERROR_REPLY_KEYS,
    {
      kind: member('error.kind', ERROR_ORDER),
      items: (v) => {
        if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) return bad('error.items is not a list of texts');
        if (v.length > 1 && !listsSeveral(o.kind as never)) return bad('error.items lists several for a kind that lists one');
        return `[${(v as string[]).map((x) => JSON.stringify(x)).join(',')}]`;
      },
      stage: member('error.stage', STAGES),
      appliedRounds: int('error.appliedRounds', 0),
      retryAfter: int('error.retryAfter', 1),
    },
    ['items', 'stage', 'appliedRounds', 'retryAfter'],
  );
}

/** The creation reply (FR-231): match id, the public view encoding, host token. */
export function encodeCreation(reply: CreationReply): string {
  const o = objectOf(reply, 'creation', CREATION_REPLY_KEYS);
  return write(o, 'creation', CREATION_REPLY_KEYS, {
    matchId: text('creation.matchId'),
    match: (v) => encodePublicMatch(v as never),
    hostToken: text('creation.hostToken'),
  });
}

const encodeStepInfo = (v: unknown): string => {
  const o = objectOf(v, 'step', STEP_INFO_KEYS);
  return write(o, 'step', STEP_INFO_KEYS, {
    round: int('step.round', 1),
    kind: member('step.kind', STEP_KINDS),
    instant: int('step.instant', 0),
    cause: member('step.cause', STEP_CAUSES),
  });
};

/** The advance reply (FR-295 (b)): result, step, the public view encoding. */
export function encodeAdvance(reply: AdvanceReply): string {
  const o = objectOf(reply, 'advance', ADVANCE_REPLY_KEYS);
  return write(o, 'advance', ADVANCE_REPLY_KEYS, {
    result: member('advance.result', ['performed', 'already-performed']),
    step: encodeStepInfo,
    match: (v) => encodePublicMatch(v as never),
  });
}

/** Checks the round rule of a prediction: present exactly for `victim` and `absorber`. */
function predictionWriters(o: Raw, what: string): Record<string, (v: unknown) => string> {
  if (!oneOf(PREDICTION_KINDS, o.kind) || !own(o, 'kind')) bad(`${what}.kind is not a prediction kind`);
  if ((o.kind === 'winner') === present(o, 'round')) bad(`${what}.round is present exactly for victim and absorber`);
  return {
    playerId: text(`${what}.playerId`, isLocalId),
    kind: member(`${what}.kind`, PREDICTION_KINDS),
    round: int(`${what}.round`, 1),
    choice: int(`${what}.choice`, 1),
    version: int(`${what}.version`, 1),
  };
}

/** The reply of an accepted prediction (FR-267): kind, round (not for the winner), choice, version. */
export function encodePrediction(reply: PredictionReply): string {
  const o = objectOf(reply, 'prediction', PREDICTION_REPLY_KEYS);
  return write(o, 'prediction', PREDICTION_REPLY_KEYS, predictionWriters(o, 'prediction'), ['round']);
}

/** One own prediction (FR-270): local player id, kind, round (not for the winner), choice, version. */
export function encodeOwnPrediction(reply: OwnPrediction): string {
  const o = objectOf(reply, 'own prediction', OWN_PREDICTION_KEYS);
  return write(o, 'own prediction', OWN_PREDICTION_KEYS, predictionWriters(o, 'own prediction'), ['round']);
}

/** One row of the match list. */
export function encodeMatchSummary(reply: MatchSummary): string {
  const o = objectOf(reply, 'summary', MATCH_SUMMARY_KEYS);
  return write(o, 'summary', MATCH_SUMMARY_KEYS, {
    matchId: text('summary.matchId'),
    mapId: text('summary.mapId', isMapId),
    stage: member('summary.stage', STAGES),
    appliedRounds: int('summary.appliedRounds', 0),
    totalRounds: int('summary.totalRounds', 1),
    createdAt: int('summary.createdAt', 0),
    clientOnly: (v) => (v === true ? 'true' : bad('summary.clientOnly is not true')),
  }, ['clientOnly']);
}

/** The state at an applied round: owners as [territory, faction] pairs in map order. */
export function encodeState(reply: StateReply): string {
  const o = objectOf(reply, 'state', STATE_REPLY_KEYS);
  return write(o, 'state', STATE_REPLY_KEYS, {
    round: int('state.round', 0),
    owners: (v) => {
      if (!Array.isArray(v)) return bad('state.owners is not a list');
      const pairs = (v as unknown[]).map((p) =>
        Array.isArray(p) && p.length === 2 && isInt(p[0], 1) && isInt(p[1], 1) ? `[${p[0]},${p[1]}]` : bad('state.owners holds a bad pair'),
      );
      return `[${pairs.join(',')}]`;
    },
    stateDigest: hex64('state.stateDigest'),
    reportedTime: int('state.reportedTime', 0),
  });
}

/** The record of an applied round. */
export function encodeRecord(reply: RecordReply): string {
  const o = objectOf(reply, 'record', RECORD_REPLY_KEYS);
  return write(o, 'record', RECORD_REPLY_KEYS, {
    round: int('record.round', 1),
    eliminated: int('record.eliminated', 1),
    absorber: int('record.absorber', 1),
    transferred: ids('record.transferred'),
  });
}

/** One page of a list (FR-279 (a)): the items through their own encoder, then `next` when the page is not the last. */
export function encodePage<T>(page: Page<T>, encodeItem: (item: T) => string): string {
  const o = objectOf(page, 'page', PAGE_KEYS);
  return write(
    o,
    'page',
    PAGE_KEYS,
    {
      items: (v) => (Array.isArray(v) ? `[${(v as T[]).map((item) => encodeItem(item)).join(',')}]` : bad('page.items is not a list')),
      next: text('page.next'),
    },
    ['next'],
  );
}

const bool = (what: string) => (v: unknown): string => (typeof v === 'boolean' ? String(v) : bad(`${what} is not a boolean`));
const playerId = (what: string) => text(what, isPlayerId);
const phaseOf = (v: unknown): string => (v === 1 || v === 2 ? String(v) : bad('phase is not 1 or 2'));

/** Refuses an inherited member of the key list (the writers read own members only, so an inherited one would be dropped silently). */
function noInherited(o: Raw, what: string, keys: readonly string[]): void {
  for (const k of keys) if (k in o && !own(o, k)) bad(`${what}.${k} is inherited`);
}

/** A wrong prediction is worth nothing: `points` must be 0 when `correct` is false. */
function checkPoints(o: Raw, what: string): void {
  if (o.correct === false && o.points !== 0) bad(`${what}.points is not 0 for a wrong choice`);
}

const encodeListOf = (what: string, encodeItem: (item: unknown) => string) => (v: unknown): string =>
  Array.isArray(v) ? `[${(v as unknown[]).map((item) => encodeItem(item)).join(',')}]` : bad(`${what}.items is not a list`);

function encodePhaseResult(v: unknown): string {
  const o = objectOf(v, 'phase result', PHASE_RESULT_KEYS);
  noInherited(o, 'phase result', PHASE_RESULT_KEYS);
  checkPoints(o, 'phase result');
  return write(o, 'phase result', PHASE_RESULT_KEYS, {
    playerId: playerId('phase result.playerId'),
    choice: int('phase result.choice', 1),
    correct: bool('phase result.correct'),
    points: int('phase result.points', 0),
    name: nameText('phase result.name'),
  }, ['name']);
}

/**
 * One page of the results of a scored phase (plan 20.7, FR-257 (results encoders)): `round`, `phase`, `victim` exactly for
 * phase 1, `record` (the record of that round) exactly for phase 2, `items`, then `next` when present.
 */
export function encodePhaseResults(page: PhaseResultsPage): string {
  const o = objectOf(page, 'phase results', PHASE_RESULTS_PAGE_KEYS);
  noInherited(o, 'phase results', PHASE_RESULTS_PAGE_KEYS);
  if (o.phase !== 1 && o.phase !== 2) bad('phase results.phase is not 1 or 2');
  if ((o.phase === 1) !== present(o, 'victim')) bad('phase results.victim is present exactly for phase 1');
  if ((o.phase === 2) !== present(o, 'record')) bad('phase results.record is present exactly for phase 2');
  return write(
    o,
    'phase results',
    PHASE_RESULTS_PAGE_KEYS,
    {
      round: int('phase results.round', 1),
      phase: phaseOf,
      victim: int('phase results.victim', 1),
      record: (v) => {
        const encoded = encodeRecord(v as RecordReply);
        if ((v as RecordReply).round !== o.round) bad('phase results.record is not the record of the page round');
        return encoded;
      },
      items: encodeListOf('phase results', encodePhaseResult),
      next: text('phase results.next'),
    },
    ['victim', 'record', 'next'],
  );
}

function encodePlayerResult(v: unknown): string {
  const o = objectOf(v, 'player result', PLAYER_RESULT_KEYS);
  noInherited(o, 'player result', PLAYER_RESULT_KEYS);
  if (!oneOf(PREDICTION_KINDS, o.kind) || !own(o, 'kind')) bad('player result.kind is not a prediction kind');
  if ((o.kind === 'winner') === present(o, 'round')) bad('player result.round is present exactly for victim and absorber');
  checkPoints(o, 'player result');
  return write(
    o,
    'player result',
    PLAYER_RESULT_KEYS,
    {
      kind: member('player result.kind', PREDICTION_KINDS),
      round: int('player result.round', 1),
      choice: int('player result.choice', 1),
      correct: bool('player result.correct'),
      points: int('player result.points', 0),
    },
    ['round'],
  );
}

/** One page of a player's scored predictions (plan 20.7): `playerId`, `total`, `items`, then `next` when present. */
export function encodePlayerResults(page: PlayerResultsPage): string {
  const o = objectOf(page, 'player results', PLAYER_RESULTS_PAGE_KEYS);
  noInherited(o, 'player results', PLAYER_RESULTS_PAGE_KEYS);
  return write(
    o,
    'player results',
    PLAYER_RESULTS_PAGE_KEYS,
    {
      playerId: playerId('player results.playerId'),
      total: int('player results.total', 0),
      items: encodeListOf('player results', encodePlayerResult),
      next: text('player results.next'),
      name: nameText('player results.name'),
    },
    ['next', 'name'],
  );
}

/** One row of the top of a history entry (spec 024 FR-550): a namespaced player id, the name when stored, points above 0, rank. */
function encodeHistoryTop(v: unknown): string {
  const o = objectOf(v, 'history top', HISTORY_TOP_KEYS);
  noInherited(o, 'history top', HISTORY_TOP_KEYS);
  return write(
    o,
    'history top',
    HISTORY_TOP_KEYS,
    { playerId: text('history top.playerId', isPlayerId), name: nameText('history top.name'), points: int('history top.points', 1), rank: int('history top.rank', 1) },
    ['name'],
  );
}

/** The asker of an entry (FR-551): `{ points, rank }` or `{ played: false }`, nothing else. */
function encodeHistoryAsker(v: unknown): string {
  const o = objectOf(v, 'history asker', HISTORY_ASKER_KEYS);
  noInherited(o, 'history asker', HISTORY_ASKER_KEYS);
  if (own(o, 'played')) {
    if (o.played !== false || Object.keys(o).length !== 1) bad('history asker holds played false alone');
    return '{"played":false}';
  }
  return write(o, 'history asker', HISTORY_ASKER_KEYS, { points: int('history asker.points', 0), rank: int('history asker.rank', 1) }, ['played']);
}

function encodeHistoryEntry(v: unknown): string {
  const o = objectOf(v, 'history entry', HISTORY_ENTRY_KEYS);
  noInherited(o, 'history entry', HISTORY_ENTRY_KEYS);
  const writers: Record<string, (x: unknown) => string> = {
    matchId: text('history entry.matchId'),
    mapId: text('history entry.mapId', isMapId),
    finishedAt: int('history entry.finishedAt', 0),
    winner: int('history entry.winner', 1),
    playerCount: int('history entry.playerCount', 0),
    top: (x) => {
      if (!Array.isArray(x) || x.length > HISTORY_TOP_MAX) return bad(`history entry.top is not a list of at most ${HISTORY_TOP_MAX} rows`);
      return `[${(x as unknown[]).map(encodeHistoryTop).join(',')}]`;
    },
    more: int('history entry.more', 0),
    asker: encodeHistoryAsker,
  };
  const out = write(o, 'history entry', HISTORY_ENTRY_KEYS, writers, ['asker']);
  if ((o.top as unknown[]).length + (o.more as number) > (o.playerCount as number)) bad('history entry.top and more exceed playerCount');
  return out;
}

/** One page of the history of a community (spec 024 FR-549): `items`, the snapshot `total` (at least the items), then `next` when present. */
export function encodeHistoryPage(page: HistoryPage): string {
  const o = objectOf(page, 'history page', HISTORY_PAGE_KEYS);
  noInherited(o, 'history page', HISTORY_PAGE_KEYS);
  const out = write(
    o,
    'history page',
    HISTORY_PAGE_KEYS,
    { items: encodeListOf('history page', encodeHistoryEntry), total: int('history page.total', 0), next: text('history page.next') },
    ['next'],
  );
  if ((o.items as unknown[]).length > (o.total as number)) bad('history page.items outnumber total');
  return out;
}

/** The statistics of one ranking row or of the asker (spec 025 FR-564): `correct <= scored` and `won <= played <= scored`. */
function checkRankingStats(what: string, correct: number, scored: number, played: number, won: number): void {
  if (correct > scored) bad(`${what}.correct exceeds ${what}.scored`);
  if (played > scored) bad(`${what}.played exceeds ${what}.scored`);
  if (won > played) bad(`${what}.won exceeds ${what}.played`);
}

/** One row of the ranking (spec 025 FR-563): a namespaced player id, the shown name when stored, the statistics of FR-564 and the competition rank (FR-565, absent in the accuracy tail). */
function encodeRankingRow(v: unknown): string {
  const o = objectOf(v, 'ranking row', RANKING_ROW_KEYS);
  noInherited(o, 'ranking row', RANKING_ROW_KEYS);
  const out = write(
    o,
    'ranking row',
    RANKING_ROW_KEYS,
    {
      playerId: text('ranking row.playerId', isPlayerId),
      name: nameText('ranking row.name'),
      points: int('ranking row.points', 0),
      correct: int('ranking row.correct', 0),
      scored: int('ranking row.scored', 0),
      played: int('ranking row.played', 0),
      won: int('ranking row.won', 0),
      rank: int('ranking row.rank', 1),
    },
    ['name', 'rank'],
  );
  checkRankingStats('ranking row', o.correct as number, o.scored as number, o.played as number, o.won as number);
  return out;
}

/** The asker of a ranking page (spec 025 FR-567): `{ played: false }` alone or their statistics with an optional rank, nothing else. */
function encodeRankingAsker(v: unknown): string {
  const o = objectOf(v, 'ranking asker', RANKING_ASKER_KEYS);
  noInherited(o, 'ranking asker', RANKING_ASKER_KEYS);
  // `played` is the number of matches played in the statistics form and the `false` mark of the no-row form.
  if (o.played === false) {
    if (Object.keys(o).length !== 1) bad('ranking asker holds played false alone');
    return '{"played":false}';
  }
  const out = write(
    o,
    'ranking asker',
    RANKING_ASKER_KEYS,
    {
      points: int('ranking asker.points', 0),
      correct: int('ranking asker.correct', 0),
      scored: int('ranking asker.scored', 0),
      played: int('ranking asker.played', 0),
      won: int('ranking asker.won', 0),
      rank: int('ranking asker.rank', 1),
    },
    ['rank'],
  );
  checkRankingStats('ranking asker', o.correct as number, o.scored as number, o.played as number, o.won as number);
  return out;
}

/** One page of the ranking of a community (spec 025 FR-565): `items`, the snapshot `total`, `next` and the `asker` when present. */
export function encodeRankingPage(page: RankingPage): string {
  const o = objectOf(page, 'ranking page', RANKING_PAGE_KEYS);
  noInherited(o, 'ranking page', RANKING_PAGE_KEYS);
  const out = write(
    o,
    'ranking page',
    RANKING_PAGE_KEYS,
    { items: encodeListOf('ranking page', encodeRankingRow), total: int('ranking page.total', 0), next: text('ranking page.next'), asker: encodeRankingAsker },
    ['next', 'asker'],
  );
  if ((o.items as unknown[]).length > (o.total as number)) bad('ranking page.items outnumber total');
  return out;
}

/** One leaderboard row (plan 20.7); a page of rows goes through `encodePage`. */
export function encodeLeaderboardRow(row: LeaderboardRow): string {
  const o = objectOf(row, 'leaderboard row', LEADERBOARD_ROW_KEYS);
  noInherited(o, 'leaderboard row', LEADERBOARD_ROW_KEYS);
  checkAvatarOwner(o, 'leaderboard row');
  return write(o, 'leaderboard row', LEADERBOARD_ROW_KEYS, {
    rank: int('leaderboard row.rank', 1),
    playerId: playerId('leaderboard row.playerId'),
    total: int('leaderboard row.total', 0),
    correctVictims: int('leaderboard row.correctVictims', 0),
    correctAbsorbers: int('leaderboard row.correctAbsorbers', 0),
    correctWinner: (v) => (v === 0 || v === 1 ? String(v) : bad('leaderboard row.correctWinner is not 0 or 1')),
    name: nameText('leaderboard row.name'),
    avatar: avatarText('leaderboard row.avatar'),
  }, ['name', 'avatar']);
}

/** A Discord avatar hash (spec 049 FR-844): the `a_` prefix optional, then 32 lowercase hexadecimal characters. */
const avatarText = (what: string) => text(what, isAvatarRef);

/** An avatar belongs to a Discord player (spec 049 FR-844, FR-845): the member on any other player id is refused. */
function checkAvatarOwner(o: Raw, what: string): void {
  if (present(o, 'avatar') && !isDiscordPlayerId(o.playerId)) bad(`${what}.avatar is allowed only for a Discord player`);
}

/** A name as the server stores and serves it: it already satisfies the name rule and is its own trimmed NFC form (FR-384). */
const nameText = (what: string) =>
  text(what, (v) => {
    const read = readName(v);
    return read.ok && read.name === v;
  });
const joinedPlayerId = (what: string) => text(what, isTokenPlayerId);

function encodePhaseWinner(v: unknown): string {
  const o = objectOf(v, 'phase winner', PHASE_WINNER_KEYS);
  noInherited(o, 'phase winner', PHASE_WINNER_KEYS);
  return write(o, 'phase winner', PHASE_WINNER_KEYS, {
    playerId: text('phase winner.playerId', isPlayerId),
    name: nameText('phase winner.name'),
  });
}

/** One page of the named players who guessed a scored phase right: `round`, `phase`, `items` (id and name only), then `next` when present. */
export function encodePhaseWinners(page: PhaseWinnersPage): string {
  const o = objectOf(page, 'phase winners', PHASE_WINNERS_PAGE_KEYS);
  noInherited(o, 'phase winners', PHASE_WINNERS_PAGE_KEYS);
  return write(
    o,
    'phase winners',
    PHASE_WINNERS_PAGE_KEYS,
    {
      round: int('phase winners.round', 1),
      phase: phaseOf,
      items: encodeListOf('phase winners', encodePhaseWinner),
      next: text('phase winners.next'),
    },
    ['next'],
  );
}

/** The reply to a join (FR-377): player id, name, the player token (given here once) and the public data after the join. */
export function encodeJoinReply(reply: JoinReply): string {
  const o = objectOf(reply, 'join reply', JOIN_REPLY_KEYS);
  noInherited(o, 'join reply', JOIN_REPLY_KEYS);
  return write(o, 'join reply', JOIN_REPLY_KEYS, {
    playerId: joinedPlayerId('join reply.playerId'),
    name: nameText('join reply.name'),
    playerToken: text('join reply.playerToken', isCredentialText),
    match: (v) => encodePublicMatch(v as never),
  });
}

/** One row of the players list (FR-385); a page of rows goes through `encodePage`. No token, digest or prediction. */
export function encodePlayerListItem(item: PlayerListItem): string {
  const o = objectOf(item, 'player', PLAYER_LIST_ITEM_KEYS);
  noInherited(o, 'player', PLAYER_LIST_ITEM_KEYS);
  checkAvatarOwner(o, 'player');
  return write(
    o,
    'player',
    PLAYER_LIST_ITEM_KEYS,
    {
      playerId: joinedPlayerId('player.playerId'),
      name: nameText('player.name'),
      joinedSeq: int('player.joinedSeq', 1),
      avatar: avatarText('player.avatar'),
    },
    ['avatar'],
  );
}

/**
 * The public config (FR-416): flat, fixed key order, no whitespace, whole numbers. Written field by field, so a property
 * outside the list is refused and never reaches the text. Maps are map ids without duplicates and `enabled` must agree with
 * them (true exactly when the list is not empty), as the decoder demands.
 */
export function encodePublicConfig(config: PublicConfig): string {
  const o = objectOf(config, 'config', PUBLIC_CONFIG_ALL_KEYS);
  noInherited(o, 'config', PUBLIC_CONFIG_ALL_KEYS);
  const maps = o.maps;
  if (!Array.isArray(maps) || !maps.every((m) => isMapId(m))) bad('config.maps is not a list of map ids');
  if (new Set(maps as string[]).size !== (maps as string[]).length) bad('config.maps has a duplicate');
  if (o.enabled !== ((maps as string[]).length > 0)) bad('config.enabled disagrees with config.maps');
  return write(o, 'config', PUBLIC_CONFIG_ALL_KEYS, {
    maps: (v) => `[${(v as string[]).map((m) => JSON.stringify(m)).join(',')}]`,
    minInterval: int('config.minInterval', 1),
    maxInterval: int('config.maxInterval', 1),
    minPhase1: int('config.minPhase1', 1),
    minPhase2: int('config.minPhase2', 1),
    maxPlayers: int('config.maxPlayers', 1),
    enabled: (v) => (typeof v === 'boolean' ? String(v) : bad('config.enabled is not a boolean')),
    signIn: (v) => (typeof v === 'boolean' ? String(v) : bad('config.signIn is not a boolean')),
    userMaps: (v) => (v === true ? 'true' : bad('config.userMaps is present only when true')),
  }, ['userMaps']);
}

/** One private map of the owner (spec 052 FR-975): fixed key order, names written as JSON strings. */
export function encodeOwnMap(map: OwnMap): string {
  const o = objectOf(map, 'own map', OWN_MAP_KEYS);
  noInherited(o, 'own map', OWN_MAP_KEYS);
  return write(
    o,
    'own map',
    OWN_MAP_KEYS,
    {
    id: text('own map.id', isUserMapId),
    name: text('own map.name', (v) => readUserMapName(v) === v),
    version: int('own map.version', 1),
    digest: hex64('own map.digest'),
    territories: int('own map.territories', 1),
    factions: int('own map.factions', 2),
    bytes: int('own map.bytes', 1),
    flags: bool('own map.flags'),
    updatedAt: int('own map.updatedAt', 0),
    pending: encodeOwnMapPending,
    },
    ['pending'],
  );
}

function encodeOwnMapPending(v: unknown): string {
  const o = objectOf(v, 'own map pending', OWN_MAP_PENDING_KEYS);
  noInherited(o, 'own map pending', OWN_MAP_PENDING_KEYS);
  return write(o, 'own map pending', OWN_MAP_PENDING_KEYS, {
    version: int('own map pending.version', 1),
    runningMatches: int('own map pending.runningMatches', 0),
  });
}

/** `GET /account/maps` (spec 052 FR-975): `{"items":[...]}` in the order given. */
export function encodeOwnMapList(list: OwnMapList): string {
  const o = objectOf(list, 'own map list', OWN_MAP_LIST_KEYS);
  noInherited(o, 'own map list', OWN_MAP_LIST_KEYS);
  return write(o, 'own map list', OWN_MAP_LIST_KEYS, { items: encodeListOf('own map list', (m) => encodeOwnMap(m as OwnMap)) });
}

/** Who the caller is (spec 048 FR-825): `{"signedIn":false}`, or the account with fixed key order. */
export function encodeMe(me: Me): string {
  const o = objectOf(me, 'me', ME_KEYS);
  if (o.signedIn === false) {
    for (const k of Object.keys(o)) if (k !== 'signedIn') bad('me has a member besides signedIn when signed out');
    return '{"signedIn":false}';
  }
  if (o.signedIn !== true) bad('me.signedIn is not a boolean');
  return write(
    o,
    'me',
    ME_KEYS,
    {
      signedIn: () => 'true',
      discordId: text('me.discordId', isDiscordId),
      name: text('me.name'),
      avatar: text('me.avatar', isAvatarRef),
      admin: (v) => (typeof v === 'boolean' ? String(v) : bad('me.admin is not a boolean')),
    },
    [],
    ['avatar'],
  );
}

const SCHEDULE_STAGES = ['phase-1', 'phase-2', 'locked', 'lobby', 'expired'] as const;
const nullOrInt = (what: string, min: number) => (v: unknown): string => (v === null ? 'null' : int(what, min)(v));
const schedule = (v: unknown): string => {
  const o = objectOf(v, 'event.schedule', ['c1', 'c2', 'a']);
  return write(o, 'event.schedule', ['c1', 'c2', 'a'], { c1: int('event.schedule.c1', 0), c2: int('event.schedule.c2', 0), a: int('event.schedule.a', 0) });
};

/** The writers of the members of each event type (the key lists are `EVENT_KEYS`). */
const EVENT_WRITERS: Record<MatchEvent['type'], Record<string, (v: unknown) => string>> = {
  'phase-closed': { seq: int('event.seq', 1), round: int('event.round', 1), phase: (v) => (v === 1 || v === 2 ? String(v) : bad('event.phase is not 1 or 2')), at: int('event.at', 0) },
  'victim-revealed': {
    seq: int('event.seq', 1),
    round: int('event.round', 1),
    victim: int('event.victim', 1),
    candidates: ids('event.candidates'),
    living: ids('event.living'),
    revealedAt: int('event.revealedAt', 0),
    c2: nullOrInt('event.c2', 0),
    a: nullOrInt('event.a', 0),
    forced: (v) => (v === true ? 'true' : bad('event.forced is present but not true')),
    reportedTime: int('event.reportedTime', 0),
  },
  'round-applied': {
    seq: int('event.seq', 1),
    round: int('event.round', 1),
    record: (v) => encodeRecord(v as RecordReply),
    stateDigest: hex64('event.stateDigest'),
    appliedAt: int('event.appliedAt', 0),
  },
  results: { seq: int('event.seq', 1), round: int('event.round', 1), phase: (v) => (v === 1 || v === 2 ? String(v) : bad('event.phase is not 1 or 2')) },
  schedule: { seq: int('event.seq', 1), stage: member('event.stage', SCHEDULE_STAGES), schedule, reportedTime: int('event.reportedTime', 0) },
  'match-finished': { seq: int('event.seq', 1), winner: int('event.winner', 1), matchSecret: hex64('event.matchSecret'), rule: text('event.rule'), reportedTime: int('event.reportedTime', 0) },
  'match-halted': { seq: int('event.seq', 1), round: int('event.round', 1), reason: member('event.reason', HALT_REASONS), reportedTime: int('event.reportedTime', 0) },
  'player-joined': { seq: int('event.seq', 1), playerId: joinedPlayerId('event.playerId'), name: nameText('event.name'), avatar: avatarText('event.avatar') },
};

/**
 * One event (FR-257 (event encoders), FR-287): `type` first, then the members of its `EVENT_KEYS` list. Refuses an unknown
 * type, a member outside the list, an inherited member, a null member (only `c2` and `a` of a victim are null, both together,
 * for a match without a clock) and a value out of shape. `schedule` of a schedule event is the only optional member.
 */
export function encodeEvent(event: MatchEvent): string {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return bad('event is not an object');
  const raw = event as unknown as Raw;
  const type = own(raw, 'type') ? raw.type : undefined;
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(EVENT_KEYS, type)) return bad('event.type is not an event type');
  const kind = type as MatchEvent['type'];
  const keys = EVENT_KEYS[kind];
  const o = objectOf(raw, 'event', keys);
  for (const k of keys) if (k in o && !own(o, k)) bad(`event.${k} is inherited`);
  if (kind === 'schedule' && (o.stage === 'lobby' || o.stage === 'expired') && o.schedule !== undefined) bad('event.schedule is not allowed in a lobby stage');
  if (kind === 'victim-revealed' && (o.c2 === null) !== (o.a === null)) bad('event.c2 and event.a are null together or not at all');
  if (kind === 'player-joined') checkAvatarOwner(o, 'event');
  return write(
    o,
    'event',
    keys,
    { type: member('event.type', [kind]), ...EVENT_WRITERS[kind] },
    kind === 'schedule' ? ['schedule'] : kind === 'victim-revealed' ? ['forced'] : kind === 'player-joined' ? ['avatar'] : [],
    kind === 'victim-revealed' ? ['c2', 'a'] : [],
  );
}

/** The name of the private map of a match (spec 052 FR-977). */
export function encodeMatchMap(reply: MatchMap): string {
  const o = objectOf(reply, 'match map', MATCH_MAP_KEYS);
  noInherited(o, 'match map', MATCH_MAP_KEYS);
  return write(o, 'match map', MATCH_MAP_KEYS, { name: text('match map.name', (name) => readUserMapName(name) === name) });
}

/** One recent counted match of a profile (spec 049 FR-856): a rank within its players, hits within its scored predictions, one scored prediction at least. */
function encodeProfileRecent(v: unknown): string {
  const o = objectOf(v, 'profile match', PROFILE_RECENT_KEYS);
  noInherited(o, 'profile match', PROFILE_RECENT_KEYS);
  const out = write(
    o,
    'profile match',
    PROFILE_RECENT_KEYS,
    {
      matchId: text('profile match.matchId'),
      mapId: text('profile match.mapId', isMapId),
      mapName: text('profile match.mapName', (name) => readUserMapName(name) === name),
      finishedAt: int('profile match.finishedAt', 0),
      playerCount: int('profile match.playerCount', 1),
      rank: int('profile match.rank', 1),
      points: int('profile match.points', 0),
      correct: int('profile match.correct', 0),
      scored: int('profile match.scored', 1),
    },
    ['mapName'],
  );
  if ((o.rank as number) > (o.playerCount as number)) bad('profile match.rank exceeds profile match.playerCount');
  if ((o.correct as number) > (o.scored as number)) bad('profile match.correct exceeds profile match.scored');
  return out;
}

/** The statistics of a profile (spec 049 FR-855, FR-857): the best rank is present exactly when a match was played. */
function encodeProfileStats(v: unknown): string {
  const o = objectOf(v, 'profile stats', PROFILE_STATS_KEYS);
  noInherited(o, 'profile stats', PROFILE_STATS_KEYS);
  if ((o.matchesPlayed === 0) === present(o, 'bestRank')) bad('profile stats.bestRank is present exactly when a match was played');
  const out = write(
    o,
    'profile stats',
    PROFILE_STATS_KEYS,
    {
      matchesPlayed: int('profile stats.matchesPlayed', 0),
      correctPredictions: int('profile stats.correctPredictions', 0),
      scoredPredictions: int('profile stats.scoredPredictions', 0),
      bestRank: int('profile stats.bestRank', 1),
      wins: int('profile stats.wins', 0),
      totalPoints: int('profile stats.totalPoints', 0),
    },
    ['bestRank'],
  );
  if ((o.correctPredictions as number) > (o.scoredPredictions as number)) bad('profile stats.correctPredictions exceeds profile stats.scoredPredictions');
  if ((o.wins as number) > (o.matchesPlayed as number)) bad('profile stats.wins exceeds profile stats.matchesPlayed');
  if ((o.scoredPredictions as number) < (o.matchesPlayed as number)) bad('profile stats.scoredPredictions is below profile stats.matchesPlayed');
  return out;
}

/** The profile of the signed-in account (spec 049 FR-852): fixed key order, `avatar` omitted when absent, at most 5 recent matches. */
export function encodeProfile(reply: ProfileReply): string {
  const o = objectOf(reply, 'profile', PROFILE_KEYS);
  noInherited(o, 'profile', PROFILE_KEYS);
  const out = write(
    o,
    'profile',
    PROFILE_KEYS,
    {
      discordId: text('profile.discordId', isDiscordId),
      name: nameText('profile.name'),
      avatar: avatarText('profile.avatar'),
      createdAt: int('profile.createdAt', 0),
      stats: encodeProfileStats,
      recentMatches: (v) => {
        if (!Array.isArray(v) || v.length > PROFILE_RECENT_MAX) return bad(`profile.recentMatches is not a list of at most ${PROFILE_RECENT_MAX} matches`);
        return `[${(v as unknown[]).map(encodeProfileRecent).join(',')}]`;
      },
    },
    ['avatar'],
  );
  if ((o.recentMatches as unknown[]).length > ((o.stats as Raw).matchesPlayed as number)) bad('profile.recentMatches outnumber profile.stats.matchesPlayed');
  return out;
}
