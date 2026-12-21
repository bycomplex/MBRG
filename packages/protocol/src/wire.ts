/** Wire types of the request bodies (payload types only; replies and events come in later tasks). */

/** The timing setting of a creation: `manual` or the host's I, L1, L2 in whole seconds (FR-233). */
export type Timing = 'manual' | { readonly i: number; readonly l1: number; readonly l2: number };

/** The three steps of a round (spec Definitions "Step"). */
export const STEP_KINDS = ['phase-1-close', 'phase-2-close', 'application'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** The three kinds of prediction (FR-261). */
export const PREDICTION_KINDS = ['victim', 'absorber', 'winner'] as const;
export type PredictionKind = (typeof PREDICTION_KINDS)[number];

export interface CreationBody {
  readonly mapId: string;
  readonly timing: Timing;
  readonly requestId: string;
  /** Absent means `open` (spec 018 FR-490). */
  readonly joinPolicy?: JoinPolicy;
  /** The community key of the Discord server that creates the match (spec 024 FR-545): 64 lowercase hexadecimal characters. */
  readonly community?: string;
}

export interface AdvanceBody {
  readonly round: number;
  readonly step: StepKind;
  readonly requestId?: string;
}

/** The start body of a lobby: empty, or just a client request id (FR-296). */
export interface StartBody {
  readonly requestId?: string;
}

/** The join body of a lobby or a running match: the player's chosen name and a client request id (FR-377, FR-296). */
export interface JoinBody {
  readonly name: string;
  readonly requestId: string;
}

export interface SubmissionBody {
  readonly kind: PredictionKind;
  /** Present exactly for `victim` and `absorber`. */
  readonly round?: number;
  readonly faction: number;
  /** The local player id (no namespace: the server builds the player id from the credential). */
  readonly playerId: string;
  readonly requestId?: string;
  /** The display name of a client player (spec 022 FR-530): read with the name rule, NFC and trimmed. Absent when not sent. */
  readonly name?: string;
}

/** Documented field order of each body (FR-296): the first failing field in this order is named. */
export const CREATION_FIELDS = ['mapId', 'timing', 'requestId', 'joinPolicy', 'community'] as const;

/** Who may join a match (spec 018 FR-490): `open` is the 011 behaviour, `client` admits only the creating client's players. */
export const JOIN_POLICIES = ['open', 'client'] as const;
export type JoinPolicy = (typeof JOIN_POLICIES)[number];
export const ADVANCE_FIELDS = ['round', 'step', 'requestId'] as const;
export const START_FIELDS = ['requestId'] as const;
export const JOIN_FIELDS = ['name', 'requestId'] as const;
export const SUBMISSION_FIELDS = ['kind', 'round', 'faction', 'playerId', 'requestId', 'name'] as const;
/** Members of the history request body (spec 024 FR-573): the community key, the asker's local player id, the page size and the cursor. */
export const HISTORY_FIELDS = ['community', 'playerId', 'limit', 'cursor'] as const;

/**
 * Stages of a match (spec Definitions "Stage"). `lobby` (created, not started) and `expired` (never started, closed) have
 * no round: no anchors, victim, winner or secret.
 */
export const STAGES = ['phase-1', 'phase-2', 'locked', 'finished', 'halted', 'lobby', 'expired'] as const;
export type Stage = (typeof STAGES)[number];

/** Halt reasons: data of a `halted` match, not error kinds (FR-250, FR-251). */
export const HALT_REASONS = ['map-changed', 'isolated-faction', 'victim-mismatch'] as const;
export type HaltReason = (typeof HALT_REASONS)[number];

/** The anchors C1, C2, A of the pending round as currently scheduled (instants in ms). Only while the clock runs. */
export interface PublicSchedule {
  readonly c1: number;
  readonly c2: number;
  readonly a: number;
}

/**
 * The FR-288 fields, public from the phase-1 close of round k: the victim, its absorption candidates in the state at N,
 * the factions living at N in faction order (victim included), the reveal instant (the phase-1 close step), C2 and A
 * (null when the timing is `manual`) and the sequence number of the `victim-revealed` event. No absorber.
 */
export interface PublicVictim {
  readonly round: number;
  readonly victim: number;
  readonly candidates: readonly number[];
  readonly living: readonly number[];
  readonly revealedAt: number;
  readonly c2: number | null;
  readonly a: number | null;
  /** Present, and `true`, only when the victim has a single candidate (the absorber is forced): never `false`. */
  readonly forced?: true;
  readonly seq: number;
}
export const PUBLIC_VICTIM_KEYS = ['round', 'victim', 'candidates', 'living', 'revealedAt', 'c2', 'a', 'forced', 'seq'] as const;

/** Owners of the state at N in map order, as [territory, faction] pairs (the shape of a sim `MatchState`). */
export interface PublicState {
  readonly mode: 'classic';
  readonly round: number;
  readonly owners: readonly (readonly [number, number])[];
}

/**
 * The public view of a match (spec Definitions "Public data"): the only input of reply and event builders (FR-257,
 * NFR-47 (b)). There is no field for an absorber, a pending state or a round seed. `matchSecret` exists only for a
 * finished match (FR-253, FR-259); it is never present in another stage.
 */
export interface PublicMatch {
  readonly matchId: string;
  readonly mapId: string;
  readonly mapDigest: string;
  readonly totalRounds: number;
  readonly timing: Timing;
  readonly commitment: string;
  readonly stage: Stage;
  /** N: the number of applied rounds. */
  readonly appliedRounds: number;
  readonly state: PublicState;
  readonly stateDigest: string;
  readonly lastSeq: number;
  readonly reportedTime: number;
  /** Required in `lobby` and `expired`; optional elsewhere, and absent means the 008 bytes (a whole number >= 0). */
  readonly playerCount?: number;
  /** Present, and `true`, exactly when the match admits only the players of its creating client (spec 018 FR-501). */
  readonly clientOnly?: true;
  /** Present exactly while the match is running and its timing is not `manual`. */
  readonly schedule?: PublicSchedule;
  /** Present in `phase-2` and `locked`, and in `halted` when the halting round's victim was revealed (FR-288). */
  readonly victim?: PublicVictim;
  /** Present exactly in `finished`. */
  readonly winner?: number;
  /** Present exactly in `finished` (64 hexadecimal characters). */
  readonly matchSecret?: string;
  /** Present exactly in `halted`. */
  readonly haltReason?: HaltReason;
}
/** Field order of the public view encoding (fixed, independent of the order of the input). */
export const PUBLIC_MATCH_KEYS = [
  'matchId',
  'mapId',
  'mapDigest',
  'totalRounds',
  'timing',
  'commitment',
  'stage',
  'appliedRounds',
  'state',
  'stateDigest',
  'lastSeq',
  'reportedTime',
  'playerCount',
  'clientOnly',
  'schedule',
  'victim',
  'winner',
  'matchSecret',
  'haltReason',
] as const;

/** Reply to a creation (FR-231): the match id, its public data at round 0 and the host token. */
export interface CreationReply {
  readonly matchId: string;
  readonly match: PublicMatch;
  readonly hostToken: string;
}

/** Event payloads of FR-287, in the order they are sent within one step. `seq` starts at 1 (FR-289). */
export interface PhaseClosedEvent {
  readonly type: 'phase-closed';
  readonly seq: number;
  readonly round: number;
  readonly phase: 1 | 2;
  readonly at: number;
}
export interface VictimRevealedEvent extends PublicVictim {
  readonly type: 'victim-revealed';
  readonly reportedTime: number;
}
export interface RoundAppliedEvent {
  readonly type: 'round-applied';
  readonly seq: number;
  readonly round: number;
  readonly record: { readonly round: number; readonly eliminated: number; readonly absorber: number; readonly transferred: readonly number[] };
  readonly stateDigest: string;
  readonly appliedAt: number;
}
export interface ResultsEvent {
  readonly type: 'results';
  readonly seq: number;
  readonly round: number;
  readonly phase: 1 | 2;
}
export interface ScheduleEvent {
  readonly type: 'schedule';
  readonly seq: number;
  readonly stage: Stage;
  readonly schedule?: PublicSchedule;
  readonly reportedTime: number;
}
export interface MatchFinishedEvent {
  readonly type: 'match-finished';
  readonly seq: number;
  readonly winner: number;
  readonly matchSecret: string;
  readonly rule: string;
  readonly reportedTime: number;
}
export interface MatchHaltedEvent {
  readonly type: 'match-halted';
  readonly seq: number;
  readonly round: number;
  readonly reason: HaltReason;
  readonly reportedTime: number;
}
/**
 * A player joined (FR-376): the namespaced player id and the name, nothing else (no token, no digest, no request id). Spec 049
 * FR-844: `avatar` (the Discord avatar hash) only for a `discord:<id>` player with an active account that has one; it is added
 * when the event is served, never stored in it.
 */
export interface PlayerJoinedEvent {
  readonly type: 'player-joined';
  readonly seq: number;
  readonly playerId: string;
  readonly name: string;
  readonly avatar?: string;
}
export type MatchEvent =
  | PhaseClosedEvent
  | VictimRevealedEvent
  | RoundAppliedEvent
  | ResultsEvent
  | ScheduleEvent
  | MatchFinishedEvent
  | MatchHaltedEvent
  | PlayerJoinedEvent;

/**
 * Wire key order of each event type (FR-257 (event encoders), FR-287): fixed, whatever the order of the input object.
 * No list holds an absorber before its application, a round seed or a credential; `matchSecret` is in `match-finished` only.
 */
export const EVENT_KEYS = {
  'phase-closed': ['type', 'seq', 'round', 'phase', 'at'],
  'victim-revealed': ['type', 'seq', 'round', 'victim', 'candidates', 'living', 'revealedAt', 'c2', 'a', 'forced', 'reportedTime'],
  'round-applied': ['type', 'seq', 'round', 'record', 'stateDigest', 'appliedAt'],
  results: ['type', 'seq', 'round', 'phase'],
  schedule: ['type', 'seq', 'stage', 'schedule', 'reportedTime'],
  'match-finished': ['type', 'seq', 'winner', 'matchSecret', 'rule', 'reportedTime'],
  'match-halted': ['type', 'seq', 'round', 'reason', 'reportedTime'],
  'player-joined': ['type', 'seq', 'playerId', 'name', 'avatar'],
} as const satisfies Record<MatchEvent['type'], readonly string[]>;

/** Why a step was performed (FR-240): the clock on time, a manual advance, or a late catch-up (FR-248). */
export const STEP_CAUSES = ['clock', 'manual', 'late'] as const;
export type StepCause = (typeof STEP_CAUSES)[number];

/** A step as an advance reply carries it (FR-295 (b)): round, kind, instant in whole ms and cause. */
export interface StepInfo {
  readonly round: number;
  readonly kind: StepKind;
  readonly instant: number;
  readonly cause: StepCause;
}

/**
 * The reply to an accepted advance (FR-295 (b)): `performed` with the step just performed, or `already-performed` with
 * the stored row of the named step (nothing was performed); both carry the public data after the decision. A data
 * result, not an error (FR-301).
 */
export interface AdvanceReply {
  readonly result: 'performed' | 'already-performed';
  readonly step: StepInfo;
  readonly match: PublicMatch;
}

// The `step-mismatch` reply (FR-295 (b)) is an `ErrorReply` with `stage` and `appliedRounds` (C6, `stepMismatch`).

/** The reply of an accepted prediction: the stored prediction and its version (FR-267); `round` is absent for the winner. */
export interface PredictionReply {
  readonly kind: PredictionKind;
  readonly round?: number;
  readonly choice: number;
  readonly version: number;
}

/** One stored prediction of a client's own player (FR-270): the local player id (no namespace) and the stored prediction. */
export interface OwnPrediction {
  readonly playerId: string;
  readonly kind: PredictionKind;
  /** Absent exactly for the winner. */
  readonly round?: number;
  readonly choice: number;
  readonly version: number;
}

/**
 * The reply to a join (FR-377): the player's namespaced id, the stored name, the player token (given once, here only) and
 * the public data after the join, as a creation reply carries it.
 */
export interface JoinReply {
  readonly playerId: string;
  readonly name: string;
  readonly playerToken: string;
  readonly match: PublicMatch;
}

/**
 * One row of the players list (FR-385): id, name and the sequence number of the event that announced the join. Spec 049 FR-844:
 * `avatar` is the Discord avatar hash of a `discord:<id>` player with an active account that has one, absent otherwise (FR-845).
 */
export interface PlayerListItem {
  readonly playerId: string;
  readonly name: string;
  readonly joinedSeq: number;
  readonly avatar?: string;
}

/** One row of the match list (FR-279 (b): ordered by creation instant, then match id). */
export interface MatchSummary {
  readonly matchId: string;
  readonly mapId: string;
  readonly stage: Stage;
  readonly appliedRounds: number;
  readonly totalRounds: number;
  readonly createdAt: number;
  /** Present, and `true`, exactly for a client-only match (spec 018 FR-501). */
  readonly clientOnly?: true;
}

/** The state at an applied round j <= N with its state digest and the reported time of the read (FR-302). */
export interface StateReply {
  readonly round: number;
  readonly owners: readonly (readonly [number, number])[];
  readonly stateDigest: string;
  readonly reportedTime: number;
}

/** The record of an applied round j >= 1 (spec 001 record). */
export interface RecordReply {
  readonly round: number;
  readonly eliminated: number;
  readonly absorber: number;
  readonly transferred: readonly number[];
}

/** One scored prediction of a phase (plan 20.7): the namespaced player id, the stored choice, whether it was right, the points. */
export interface PhaseResult {
  readonly playerId: string;
  readonly choice: number;
  readonly correct: boolean;
  readonly points: number;
  /** The name of a player who joined by name; absent for a client-credential player. */
  readonly name?: string;
}

/**
 * One page of the results of a scored phase (round k, phase 1 or 2): `victim` exactly for phase 1, `record` (the record of
 * round k) exactly for phase 2, then the items ordered by player id; `next` exactly when more items follow.
 */
export interface PhaseResultsPage {
  readonly round: number;
  readonly phase: 1 | 2;
  readonly victim?: number;
  readonly record?: RecordReply;
  readonly items: readonly PhaseResult[];
  readonly next?: string;
}

/** One scored prediction of a player: `round` is absent exactly for the winner. */
export interface PlayerResult {
  readonly kind: PredictionKind;
  readonly round?: number;
  readonly choice: number;
  readonly correct: boolean;
  readonly points: number;
}

/** One page of a player's scored predictions; `total` sums every scored item of the player as of the read. */
export interface PlayerResultsPage {
  readonly playerId: string;
  readonly total: number;
  readonly items: readonly PlayerResult[];
  readonly next?: string;
  /** The name of the player when it joined by name; absent otherwise. */
  readonly name?: string;
}

/** One leaderboard row: competition rank (equal totals share it), totals and correct counts (`correctWinner` is 0 or 1). */
export interface LeaderboardRow {
  readonly rank: number;
  readonly playerId: string;
  readonly total: number;
  readonly correctVictims: number;
  readonly correctAbsorbers: number;
  readonly correctWinner: number;
  /** The name of the player when it joined by name; absent otherwise. */
  readonly name?: string;
  /** The Discord avatar hash of a `discord:<id>` player with an active account that has one (spec 049 FR-844); absent otherwise (FR-845). */
  readonly avatar?: string;
}

/** One player who guessed a scored phase right: only the id and the name (no choice, no points). */
export interface PhaseWinner {
  readonly playerId: string;
  readonly name: string;
}

/** One page of the named players who guessed right in a scored phase, ordered by player id; `next` exactly when more follow. */
export interface PhaseWinnersPage {
  readonly round: number;
  readonly phase: 1 | 2;
  readonly items: readonly PhaseWinner[];
  readonly next?: string;
}

/** One page of a list read (FR-279 (a)): `next` is present exactly when the page is not the last. */
export interface Page<T> {
  readonly items: readonly T[];
  readonly next?: string;
}

/** One row of the top 5 of a counted match (spec 024 FR-550): only rows above 0 points; the name only when 022 stored one for that match. */
export interface HistoryTopRow {
  readonly playerId: string;
  readonly name?: string;
  readonly points: number;
  readonly rank: number;
}

/** The asker's own row in a counted match (FR-551): their points and rank (0 points included), or that they have no row in it. */
export type HistoryAsker = { readonly points: number; readonly rank: number } | { readonly played: false };

/** What the history shows of one counted match (FR-550): public data only, no community key and no namespace. */
export interface HistoryEntry {
  readonly matchId: string;
  readonly mapId: string;
  /** The instant of the step that applied the last round. */
  readonly finishedAt: number;
  readonly winner: number;
  /** Rows of the public leaderboard, 0-point rows included. */
  readonly playerCount: number;
  /** At most 5 rows above 0 points, in leaderboard order. */
  readonly top: readonly HistoryTopRow[];
  /** Rows above 0 points left out of the top. */
  readonly more: number;
  /** Present exactly when the request named a player id. */
  readonly asker?: HistoryAsker;
}

/** One page of the history (FR-549): the 008 page shape plus `total`, the counted matches of the walk's snapshot. */
export interface HistoryPage {
  readonly items: readonly HistoryEntry[];
  readonly total: number;
  readonly next?: string;
}

/** Wire key order of the history replies (spec 024): fixed, whatever the order of the input object. */
export const HISTORY_TOP_KEYS = ['playerId', 'name', 'points', 'rank'] as const;
export const HISTORY_ASKER_KEYS = ['points', 'rank', 'played'] as const;
export const HISTORY_ENTRY_KEYS = ['matchId', 'mapId', 'finishedAt', 'winner', 'playerCount', 'top', 'more', 'asker'] as const;
export const HISTORY_PAGE_KEYS = ['items', 'total', 'next'] as const;
/** The most rows a history entry's top holds (FR-550). */
export const HISTORY_TOP_MAX = 5;

/** The orders of the ranking (spec 025 FR-565): `points` is the default. */
export const RANKING_ORDERS = ['points', 'correct', 'wins', 'accuracy'] as const;
export type RankingOrder = (typeof RANKING_ORDERS)[number];

/**
 * The time periods of the ranking (spec 027 FR-575): `all` is the default and reads the same as no member. A period is a
 * rolling cut of the oldest side of the counted matches (the last 7 or 30 days), never a calendar unit. The wire member is
 * named `period`, never the browser global's name, which the purity scans of the protocol forbid (plan PD2).
 */
export const RANKING_PERIODS = ['all', 'last-7-days', 'last-30-days'] as const;
export type RankingPeriod = (typeof RANKING_PERIODS)[number];

/** Members of the ranking request body (spec 025, by FR-568 of 024 FR-573; spec 027 FR-575 adds the period): the community key, the order, the period, the asker's local player id, the page size and the cursor. */
export const RANKING_FIELDS = ['community', 'order', 'period', 'playerId', 'limit', 'cursor'] as const;

/**
 * One row of the community ranking (spec 025 FR-563): a namespaced player id, the shown name when 022 stored one, and the
 * statistics of FR-564 over the counted matches of the snapshot (points, correct, scored, played, won). `rank` carries
 * FR-565's competition rank of the row's order (shared on a tie of the ordering statistic); it is absent exactly for the
 * unranked tail of the accuracy order (FR-566), where the bot shows "—".
 */
export interface RankingRow {
  readonly playerId: string;
  readonly name?: string;
  readonly points: number;
  readonly correct: number;
  readonly scored: number;
  readonly played: number;
  readonly won: number;
  readonly rank?: number;
}

/**
 * The asker's own row (spec 025 FR-567): their statistics with their rank, absent exactly when they are not qualified in
 * the accuracy order, or the mark that they have no row at all (as the history asker).
 */
export type RankingAsker =
  | { readonly points: number; readonly correct: number; readonly scored: number; readonly played: number; readonly won: number; readonly rank?: number }
  | { readonly played: false };

/** One page of the ranking (FR-565): the rows, the snapshot `total`, `next` when present, and the asker when the request named a player. */
export interface RankingPage {
  readonly items: readonly RankingRow[];
  readonly total: number;
  readonly next?: string;
  readonly asker?: RankingAsker;
}

/** Wire key order of the ranking replies (spec 025): fixed, whatever the order of the input object. */
export const RANKING_ROW_KEYS = ['playerId', 'name', 'points', 'correct', 'scored', 'played', 'won', 'rank'] as const;
export const RANKING_ASKER_KEYS = ['points', 'correct', 'scored', 'played', 'won', 'rank'] as const;
export const RANKING_PAGE_KEYS = ['items', 'total', 'next', 'asker'] as const;

/** Wire key order of each reply (FR-257 (encoders)): fixed, whatever the order of the input object. */
export const CREATION_REPLY_KEYS = ['matchId', 'match', 'hostToken'] as const;
export const JOIN_REPLY_KEYS = ['playerId', 'name', 'playerToken', 'match'] as const;
export const PLAYER_LIST_ITEM_KEYS = ['playerId', 'name', 'joinedSeq', 'avatar'] as const;
export const ADVANCE_REPLY_KEYS = ['result', 'step', 'match'] as const;
export const STEP_INFO_KEYS = ['round', 'kind', 'instant', 'cause'] as const;
export const PREDICTION_REPLY_KEYS = ['kind', 'round', 'choice', 'version'] as const;
export const OWN_PREDICTION_KEYS = ['playerId', 'kind', 'round', 'choice', 'version'] as const;
export const MATCH_SUMMARY_KEYS = ['matchId', 'mapId', 'stage', 'appliedRounds', 'totalRounds', 'createdAt', 'clientOnly'] as const;
export const STATE_REPLY_KEYS = ['round', 'owners', 'stateDigest', 'reportedTime'] as const;
export const RECORD_REPLY_KEYS = ['round', 'eliminated', 'absorber', 'transferred'] as const;
export const PAGE_KEYS = ['items', 'next'] as const;
export const PHASE_RESULT_KEYS = ['playerId', 'choice', 'correct', 'points', 'name'] as const;
export const PHASE_RESULTS_PAGE_KEYS = ['round', 'phase', 'victim', 'record', 'items', 'next'] as const;
export const PLAYER_RESULT_KEYS = ['kind', 'round', 'choice', 'correct', 'points'] as const;
export const PLAYER_RESULTS_PAGE_KEYS = ['playerId', 'total', 'items', 'next', 'name'] as const;
export const LEADERBOARD_ROW_KEYS = ['rank', 'playerId', 'total', 'correctVictims', 'correctAbsorbers', 'correctWinner', 'name', 'avatar'] as const;
export const PHASE_WINNER_KEYS = ['playerId', 'name'] as const;
export const PHASE_WINNERS_PAGE_KEYS = ['round', 'phase', 'items', 'next'] as const;

/**
 * The public match config (spec 014, FR-413): the maps open to public creation in the operator's order, the timing bounds
 * in seconds, the player cap and whether public creation is on. `enabled` is derived: true exactly when `maps` is not empty.
 */
export interface PublicConfig {
  readonly maps: readonly string[];
  readonly minInterval: number;
  readonly maxInterval: number;
  readonly minPhase1: number;
  readonly minPhase2: number;
  readonly maxPlayers: number;
  readonly enabled: boolean;
  /** Spec 048 FR-818: whether sign-in with Discord is on (the web hides the sign-in control when it is not). */
  readonly signIn: boolean;
  /**
   * Spec 052 FR-954: present, and `true`, only when signed-in users may import private maps. Absent otherwise, so a server with the
   * switch off writes the same bytes as before the spec; a reader never sees `false`.
   */
  readonly userMaps?: true;
}

/** Wire key order of the public config (FR-416): flat, fixed. */
export const PUBLIC_CONFIG_KEYS = ['maps', 'minInterval', 'maxInterval', 'minPhase1', 'minPhase2', 'maxPlayers', 'enabled', 'signIn'] as const;

/** The members a config may carry: the flat list above, then the optional `userMaps` (spec 052 FR-954). */
export const PUBLIC_CONFIG_ALL_KEYS = [...PUBLIC_CONFIG_KEYS, 'userMaps'] as const;

/**
 * Who a request is (spec 048 FR-825): `signedIn: false` alone, or the account of the session cookie. `discordId` is the
 * Discord user id (17 to 20 digits), `avatar` the avatar hash or null.
 */
export type Me =
  | { readonly signedIn: false }
  | { readonly signedIn: true; readonly discordId: string; readonly name: string; readonly avatar: string | null; readonly admin: boolean };

export const ME_KEYS = ['signedIn', 'discordId', 'name', 'avatar', 'admin'] as const;
export const ME_SIGNED_OUT_KEYS = ['signedIn'] as const;

/** The most recent counted matches a profile lists (spec 049 FR-856). */
export const PROFILE_RECENT_MAX = 5;

/**
 * The aggregate statistics of a profile over the counted matches (spec 049 FR-855). `bestRank` is the lowest competition rank
 * reached and is present exactly when `matchesPlayed` is above 0 (FR-857).
 */
export interface ProfileStats {
  readonly matchesPlayed: number;
  readonly correctPredictions: number;
  readonly scoredPredictions: number;
  readonly bestRank?: number;
  readonly wins: number;
  readonly totalPoints: number;
}

/** One recent counted match of the profile owner (FR-856): `playerCount` counts every scored player of its final leaderboard. */
export interface ProfileRecentMatch {
  readonly matchId: string;
  readonly mapId: string;
  /** Only for a match on a private map (spec 052 DU4): the name of the map as it was played. */
  readonly mapName?: string;
  readonly finishedAt: number;
  readonly playerCount: number;
  readonly rank: number;
  readonly points: number;
  readonly correct: number;
  readonly scored: number;
}

/**
 * The reply of `GET /account/profile` (spec 049 FR-852): the identity of the signed-in account (`avatar` absent when the Discord
 * user has none), the instant the account was created, the statistics and at most 5 recent counted matches, newest first.
 */
export interface ProfileReply {
  readonly discordId: string;
  readonly name: string;
  readonly avatar?: string;
  readonly createdAt: number;
  readonly stats: ProfileStats;
  readonly recentMatches: readonly ProfileRecentMatch[];
}

/** The reply of `GET /matches/:id/map` (spec 052 FR-977): the name of the private map of the match. */
export interface MatchMap {
  readonly name: string;
}
export const MATCH_MAP_KEYS = ['name'] as const;

export const PROFILE_KEYS = ['discordId', 'name', 'avatar', 'createdAt', 'stats', 'recentMatches'] as const;
export const PROFILE_STATS_KEYS = ['matchesPlayed', 'correctPredictions', 'scoredPredictions', 'bestRank', 'wins', 'totalPoints'] as const;
export const PROFILE_RECENT_KEYS = ['matchId', 'mapId', 'mapName', 'finishedAt', 'playerCount', 'rank', 'points', 'correct', 'scored'] as const;

/** The closed codes of a failed sign-in, as the viewer receives them in `?signin=<code>` (spec 048 FR-821, FR-838). */
export const SIGN_IN_CODES = ['state', 'denied', 'discord', 'unavailable'] as const;
export type SignInCode = (typeof SIGN_IN_CODES)[number];

/** A Discord user id: 17 to 20 digits. */
export const isDiscordId = (value: unknown): value is string => typeof value === 'string' && /^[0-9]{17,20}$/.test(value);
/** A Discord avatar hash as the server stores it. */
export const isAvatarRef = (value: unknown): value is string => typeof value === 'string' && /^(?:a_)?[0-9a-f]{32}$/.test(value);

/**
 * One private map of the signed-in owner (spec 052 FR-975): its opaque id, display name, the active version number and
 * digest, the counts shown on the card, the stored bytes of that version, whether it has a flag atlas and when it last changed.
 */
export interface OwnMap {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly digest: string;
  readonly territories: number;
  readonly factions: number;
  readonly bytes: number;
  readonly flags: boolean;
  readonly updatedAt: number;
  /** Only while an edit waits (spec 052 FR-973): its version number and the matches that must finish before it applies. */
  readonly pending?: OwnMapPending;
}

export interface OwnMapPending {
  readonly version: number;
  readonly runningMatches: number;
}

export const OWN_MAP_KEYS = ['id', 'name', 'version', 'digest', 'territories', 'factions', 'bytes', 'flags', 'updatedAt', 'pending'] as const;
export const OWN_MAP_PENDING_KEYS = ['version', 'runningMatches'] as const;

/** The reply of `GET /account/maps`: the owner's maps, most recently changed first. */
export interface OwnMapList {
  readonly items: readonly OwnMap[];
}

export const OWN_MAP_LIST_KEYS = ['items'] as const;
