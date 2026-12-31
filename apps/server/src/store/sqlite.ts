// The SQLite adapter (spec 008 FR-291, FR-292; plan PD9, PD10): the only module that imports `node:sqlite`.
// It does not depend on the ExperimentalWarning being printed: warnings.ts only hides it where Node prints it.
import { existsSync, renameSync, rmSync } from 'node:fs';
import { backup, DatabaseSync } from 'node:sqlite';
import { isCommunityKey, isDiscordPlayerId, isJoinedPlayerId, isLocalId, isPlayerId, isNamespace, isTokenPlayerId, NAMESPACE_SEPARATOR, PREDICTION_KINDS } from '@mbrg/protocol';
import type { MatchEvent, MatchSummary, PredictionKind, PublicState, PublicVictim, Timing } from '@mbrg/protocol';
import { MEMO_RETENTION_MS, type MemoScope } from '../core/memo';
import type { StoredPrediction } from '../core/predictions';
import type { PlayerTotals, ResultRow, ScorablePrediction } from '../core/scoring';
import type { HistoryKey, HistoryMatch } from '../core/history';
import type { Anchors } from '../core/time';
import type { CoreMatch } from '../core/view';
import { SCHEMA_V1, SCHEMA_V2_ADDITIONS, SCHEMA_V3_ADDITIONS, SCHEMA_V4_ADDITIONS, SCHEMA_V5_ADDITIONS, SCHEMA_V6_ADDITIONS, SCHEMA_V7_ADDITIONS, SCHEMA_V8_ADDITIONS, SCHEMA_VERSION, TABLES } from './schema';
import {
  LOBBY_RETENTION_MS,
  NameTakenError,
  StoreError,
  type AccountProfile,
  type MatchListKey,
  type NamespacePrediction,
  type NewPending,
  type NewPlayer,
  type PlayerResultKey,
  type PredictionKey,
  type ProfileSource,
  type RankingNameRow,
  type RankingSourceRow,
  type Store,
  type StoredAccount,
  type StoredLobby,
  type StoredMapVersion,
  type StoredUserMap,
  type StoredMatch,
  type StoredMemo,
  type StoredPending,
  type StoredPhaseResult,
  type StoredPlayer,
  type StoredPlayerResult,
  type StoredRecord,
  type StoredSession,
  type StoredState,
  type StoredStep,
  type StoredWinner,
  type StoreErrorCode,
  type StoreErrorDetails,
  type StoreSettings,
} from './store';

const SYNCHRONOUS = ['off', 'normal', 'full', 'extra'] as const;

const isLockedError = (error: unknown): boolean => error instanceof Error && /\b(locked|busy)\b/i.test(error.message);

/** Primary result codes (the low byte of `errcode`) that are storage failures (FR-292, plan 18.1). */
const LOCKED_CODES: ReadonlySet<number> = new Set([5, 6]); // BUSY, LOCKED
// NOMEM, READONLY, INTERRUPT, IOERR, CORRUPT, FULL, CANTOPEN, PROTOCOL, NOLFS, NOTADB: transient or environmental.
const FAILURE_CODES: ReadonlySet<number> = new Set([7, 8, 9, 10, 11, 13, 14, 15, 22, 26]);

/**
 * The texts SQLite gives those codes (sqlite3_errstr) and its constraint, logic and misuse messages: the class of a native
 * error that carries no `errcode` (a platform that does not attach it). An unrecognised text keeps the earlier rule (a
 * storage failure).
 */
const LOCKED_TEXT = /\b(locked|busy)\b/i;
const FAILURE_TEXT = /disk I\/O error|database or disk is full|readonly database|unable to open database|malformed|not a database|out of memory|interrupted|locking protocol|large file support/i;
const PROGRAMMING_TEXT = /constraint failed|syntax error|no such (table|column|index)|within a transaction|out of range|misuse|datatype mismatch|has no column|values for \d+ columns/i;

type Classified = Exclude<StoreErrorCode, 'unknown-schema-version'>;

const classOfCode = (errcode: number): Classified => {
  const primary = errcode & 0xff;
  if (LOCKED_CODES.has(primary)) return 'database-locked';
  if (FAILURE_CODES.has(primary)) return 'store-failure';
  return 'invalid-write';
};

const classOfText = (message: string): Classified => {
  if (LOCKED_TEXT.test(message)) return 'database-locked';
  if (FAILURE_TEXT.test(message)) return 'store-failure';
  if (PROGRAMMING_TEXT.test(message)) return 'invalid-write';
  return 'store-failure';
};

const MESSAGES: Readonly<Record<Classified, string>> = {
  'database-locked': 'another connection holds the database',
  'store-failure': 'storage failure',
  'invalid-write': 'the database refused the statement',
};

/**
 * FR-292 (error classification), NFR-54. A native SQLite error (`ERR_SQLITE_ERROR`) is classified by its primary result
 * code when the platform attaches `errcode`, otherwise by its message: busy and locked are `database-locked`; I/O, full,
 * read-only, cannot-open, corrupt, not-a-database, out-of-memory, interrupted, locking-protocol and no-large-file
 * support are `store-failure` (storage failures: `unavailable`, retried); a
 * constraint violation, a misuse, a range or a logic error is `invalid-write` (a programming error, rethrown). A use of the
 * closed connection (`ERR_INVALID_STATE`) is `store-failure`. The StoreError keeps the native error as `cause` and the
 * result code and its generic text; its message never quotes the native message. Anything else is returned unchanged.
 */
export const classifyStoreError = (error: unknown): unknown => {
  if (error instanceof StoreError || !(error instanceof Error)) return error;
  const native = error as Error & { code?: unknown; errcode?: unknown; errstr?: unknown };
  if (native.code === 'ERR_INVALID_STATE') return new StoreError('store-failure', 'the database connection is not open', { cause: error });
  if (native.code !== 'ERR_SQLITE_ERROR') return error;
  const errcode = typeof native.errcode === 'number' && Number.isSafeInteger(native.errcode) ? native.errcode : undefined;
  const code = errcode === undefined ? classOfText(native.message) : classOfCode(errcode);
  const details: StoreErrorDetails = {
    cause: error,
    ...(errcode === undefined ? {} : { sqliteCode: errcode }),
    ...(errcode !== undefined && typeof native.errstr === 'string' ? { sqliteText: native.errstr } : {}),
  };
  return new StoreError(code, errcode === undefined ? MESSAGES[code] : `${MESSAGES[code]} (result code ${errcode})`, details);
};

/** An error of the open step: a locked file is `database-locked` (with its cause); any other error is kept as it is. */
const asStoreError = (error: unknown, path: string): Error => {
  if (error instanceof StoreError) return error;
  const classified = classifyStoreError(error);
  if (classified instanceof StoreError && classified.code === 'database-locked') return classified;
  if (isLockedError(error)) return new StoreError('database-locked', `the database ${path} is locked by another connection or process`, { cause: error });
  return error instanceof Error ? error : new Error(String(error));
};

const guard = <T>(action: () => T): T => {
  try {
    return action();
  } catch (error) {
    throw classifyStoreError(error);
  }
};

/** Pages of one step of an online copy (400 KiB with 4 KiB pages): a statement of the server waits for at most one step. */
const SNAPSHOT_PAGES = 100;
/** How often a copy whose first step met an open write transaction is started again. */
const SNAPSHOT_ATTEMPTS = 20;

/**
 * Whether a copy was refused because its first step met an open write transaction of this connection: Node reports that as an
 * error of the destination with result code 0 ("not an error"), or as busy or locked.
 */
const metWriter = (error: unknown): boolean => {
  const code = (error as { errcode?: unknown }).errcode;
  return typeof code === 'number' && (code === 0 || LOCKED_CODES.has(code & 0xff));
};

const closeQuietly = (db: DatabaseSync): void => {
  try {
    db.close();
  } catch {
    // Already closed or unusable: nothing more to release.
  }
};

const userVersionOf = (db: DatabaseSync): number => {
  const value = db.prepare('PRAGMA user_version').get()?.user_version;
  if (typeof value !== 'number') throw new StoreError('store-failure', 'the database did not report its schema version');
  return value;
};

type Row = Record<string, unknown>;
type Param = string | number | null | Uint8Array;

const DIGEST = /^[0-9a-f]{64}$/;
const SECRET_BYTES = 32;
const SNOWFLAKE = /^[0-9]{17,20}$/;
const USER_MAP_ID = /^u-[a-z0-9]{26}$/;
const USER_MAP_VERSION_ID = /^v-[a-z0-9]{26}$/;
const AVATAR_REF = /^(?:a_)?[0-9a-f]{32}$/;
const isWholeMs = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
/** A pending sign-in keeps a PKCE verifier (RFC 7636: 43 to 128 characters) and the path it returns to (at most 512). */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const RETURN_TO = /^\/[\x21-\x7e]{0,511}$/;

const invalid = (message: string): StoreError => new StoreError('invalid-write', message);
const corrupt = (message: string): StoreError => new StoreError('store-failure', `the stored data is inconsistent: ${message}`);

const num = (row: Row, key: string): number => {
  const v = row[key];
  if (typeof v !== 'number') throw corrupt(`column ${key} is not a number`);
  return v;
};
const str = (row: Row, key: string): string => {
  const v = row[key];
  if (typeof v !== 'string') throw corrupt(`column ${key} is not text`);
  return v;
};
const optNum = (row: Row, key: string): number | null => (row[key] === null ? null : num(row, key));

/** A memo scope is encoded as JSON text that holds a credential digest, never a credential (FR-300, PD12). */
const scopeText = (scope: MemoScope): string => {
  if (!DIGEST.test(scope.credentialDigest)) throw new RangeError('the memo scope holds a credential digest (64 lowercase hexadecimal characters)');
  return JSON.stringify([scope.credentialDigest, scope.match]);
};

const timingText = (timing: Timing): string => JSON.stringify(timing);

/** The matches in an open lobby or in progress on any version of a map: what a pending edit waits for. */
const RUNNING_ON_MAP = `SELECT COUNT(*) AS n FROM user_map_versions v INDEXED BY user_map_versions_by_map
  JOIN match_map_versions b INDEXED BY match_map_versions_by_version ON b.version_id = v.id
  JOIN matches m ON m.id = b.match_id
  WHERE v.map_id = ? AND m.stage IN ('lobby', 'phase-1', 'phase-2', 'locked')`;

/**
 * The statements of the keyset reads (FR-279, FR-270, FR-300), exported so a test can scan their text. Keysets compare
 * row values strictly (`>`), in the order of the ORDER BY; texts compare by SQLite's BINARY order (byte order, equal to
 * the code unit order of protocol page.ts for the ASCII ids these lists hold). The match list selects the summary
 * columns only.
 */
export const READ_SQL = {
  listMatches:
    'SELECT m.id, m.map_id, m.stage, m.n, m.t, m.created_ms, c.match_id IS NOT NULL AS client_only FROM matches m LEFT JOIN client_matches c ON c.match_id = m.id WHERE (m.created_ms, m.id) > (?, ?) AND NOT EXISTS (SELECT 1 FROM match_map_versions b WHERE b.match_id = m.id) ORDER BY m.created_ms, m.id LIMIT ?',
  recordsAfter: 'SELECT round, eliminated, absorber, transferred_json FROM records WHERE match_id = ? AND round > ? ORDER BY round LIMIT ?',
  // The namespace is a range of player ids [`<ns>:`, `<ns>;`) (';' follows ':'), never a LIKE pattern; one local id is an
  // equality. The winner has round 0, so (player id, round, kind) is the order key of protocol page.ts.
  predictionsInNamespace: `SELECT player_id, kind, round, choice, version, stored_ms, winner_candidates FROM predictions
    WHERE match_id = ? AND player_id >= ? AND player_id < ? AND (? IS NULL OR player_id = ?) AND (player_id, round, kind) > (?, ?, ?)
    ORDER BY player_id, round, kind LIMIT ?`,
  hostTokenDigest: 'SELECT host_token_digest FROM matches WHERE id = ?',
  // The profile reads (spec 049 FR-854, NFR-238, NFR-239): TWO statements, through `results_by_player`, over finished matches only.
  // The first is the owner's aggregate per counted match (a match is counted with at least one result row) in history order; the second
  // the total of every scored player in the same matches, reached by the primary key of `results` (its match comes first). Nothing but
  // `matches` (id, map, stage, finish instant), `results` and, for a match on a private map, the name of its bound version (spec
  // 052 DU4) is named: no record, prediction, state, event or secret.
  profileMatches: `SELECT m.id AS match_id, m.map_id AS map_id, m.last_step_ms AS finished_ms,
    (SELECT v.name FROM match_map_versions b JOIN user_map_versions v ON v.id = b.version_id WHERE b.match_id = m.id) AS map_name,
    SUM(r.points) AS points, SUM(r.correct) AS correct, COUNT(*) AS scored
    FROM results r INDEXED BY results_by_player
    JOIN matches m ON m.id = r.match_id
    WHERE r.player_id = ? AND m.stage = 'finished'
    GROUP BY m.id
    ORDER BY m.last_step_ms DESC, m.id ASC`,
  profileTotals: `SELECT r.match_id AS match_id, SUM(r.points) AS total
    FROM results r
    WHERE r.match_id IN (
      SELECT o.match_id FROM results o INDEXED BY results_by_player
      JOIN matches m ON m.id = o.match_id
      WHERE o.player_id = ? AND m.stage = 'finished')
    GROUP BY r.match_id, r.player_id`,
  // A live session by the digest of its token (spec 048 NFR-232): the primary key of `sessions`, then the account by its primary key.
  sessionByDigest:
    'SELECT s.token_digest AS token_digest, s.discord_id AS discord_id, a.name AS name, a.avatar AS avatar, s.expires_ms AS expires_ms FROM sessions s JOIN accounts a ON a.discord_id = s.discord_id WHERE s.token_digest = ? AND s.expires_ms > ?',
  // A player by the digest of its token: always inside one match, through the index on the digest.
  playerByTokenDigest: 'SELECT player_id, name, joined_seq, joined_ms FROM players INDEXED BY players_by_token WHERE match_id = ? AND token_digest = ?',
  // The players list: a keyset on the join order (unique in a match). No digest and no name key is selected.
  playersAfter: 'SELECT player_id, name, joined_seq, joined_ms FROM players WHERE match_id = ? AND joined_seq > ? ORDER BY joined_seq LIMIT ?',
  // The scorer's input: one phase of one match, by player id (BINARY order, the code unit order of the ASCII ids).
  predictionsOfPhase: 'SELECT player_id, choice, winner_candidates FROM predictions WHERE match_id = ? AND kind = ? AND round = ? ORDER BY player_id',
  // The results reads (M4'): a keyset on the primary key (match, round, kind, player id) for a phase; a player's rows and the
  // leaderboard scan the rows of one match (no index: the schema is unchanged).
  phaseResultsAfter: 'SELECT player_id, choice, correct, points FROM results WHERE match_id = ? AND round = ? AND kind = ? AND player_id > ? ORDER BY player_id LIMIT ?',
  // Who guessed right (spec 011 FR-386): only the player id and the name; an id with neither a `players` row nor a client name is left out
  // (spec 022 FR-533: a client player is named by `client_names`, and only a player with a result row is listed at all).
  winnersAfter: `SELECT r.player_id AS player_id, COALESCE(p.name, c.name) AS name FROM results r
    LEFT JOIN players p ON p.match_id = r.match_id AND p.player_id = r.player_id
    LEFT JOIN client_names c ON c.match_id = r.match_id AND c.player_id = r.player_id
    WHERE r.match_id = ? AND r.round = ? AND r.kind = ? AND r.correct = 1 AND r.player_id > ? AND COALESCE(p.name, c.name) IS NOT NULL ORDER BY r.player_id LIMIT ?`,
  playerResultsAfter: 'SELECT kind, round, choice, correct, points FROM results WHERE match_id = ? AND player_id = ? AND (round, kind) > (?, ?) ORDER BY round, kind LIMIT ?',
  playerTotal: 'SELECT COALESCE(SUM(points), 0) AS total FROM results WHERE match_id = ? AND player_id = ?',
  leaderboardTotals: `SELECT player_id, SUM(points) AS total,
    SUM(CASE WHEN kind = 'victim' AND correct = 1 THEN 1 ELSE 0 END) AS correct_victims,
    SUM(CASE WHEN kind = 'absorber' AND correct = 1 THEN 1 ELSE 0 END) AS correct_absorbers,
    SUM(CASE WHEN kind = 'winner' AND correct = 1 THEN 1 ELSE 0 END) AS correct_winner
    FROM results WHERE match_id = ? GROUP BY player_id ORDER BY player_id`,
  // A match bound to a private map (spec 052 FR-976) is in none of the list, history and ranking reads; its own link and the
  // profile of each of its players are the only ways to it.
  // The history reads (spec 024 FR-549, FR-561): the only statements that read `communities`. The key reaches its rows through
  // `communities_by_key`, each match by its primary key, the namespace by the primary key of `client_matches`; only a finished
  // match counts, and only once it is SETTLED: its finish instant is below `settledBefore` (the service passes now - TOLERANCE_MS: a step
  // run on time keeps its scheduled instant, up to TOLERANCE_MS before the instant it is committed at, so a match that finishes after a
  // read could otherwise sort behind a head already taken). The head ("at or after") and the keyset ("strictly after") are optional (a NULL first parameter turns the
  // condition off); history order is the finish instant (`last_step_ms`) descending, then the match id ascending.
  historyAfter: `SELECT m.id AS id, m.map_id AS map_id, m.last_step_ms AS finished_ms, m.winner AS winner
    FROM communities c INDEXED BY communities_by_key
    JOIN matches m ON m.id = c.match_id
    JOIN client_matches cm ON cm.match_id = c.match_id
    WHERE c.community = ? AND cm.namespace = ? AND m.stage = 'finished' AND m.last_step_ms < ?
      AND NOT EXISTS (SELECT 1 FROM match_map_versions b WHERE b.match_id = m.id)
      AND (? IS NULL OR m.last_step_ms < ? OR (m.last_step_ms = ? AND m.id >= ?))
      AND (? IS NULL OR m.last_step_ms < ? OR (m.last_step_ms = ? AND m.id > ?))
    ORDER BY m.last_step_ms DESC, m.id ASC LIMIT ?`,
  historyCount: `SELECT COUNT(*) AS n
    FROM communities c INDEXED BY communities_by_key
    JOIN matches m ON m.id = c.match_id
    JOIN client_matches cm ON cm.match_id = c.match_id
    WHERE c.community = ? AND cm.namespace = ? AND m.stage = 'finished' AND m.last_step_ms < ?
      AND NOT EXISTS (SELECT 1 FROM match_map_versions b WHERE b.match_id = m.id)
      AND (? IS NULL OR m.last_step_ms < ? OR (m.last_step_ms = ? AND m.id >= ?))`,
  // The ranking reads (spec 025 FR-564, NFR-125): ONE statement each, the whole snapshot of the community, no page limit.
  // The same path as the history reads (key through `communities_by_key`, each match by its primary key, the namespace by the
  // primary key of `client_matches`, only a finished match counts, the head bound optional); the results are reached through
  // their per-match key and aggregated per (match, player), so the statement count never grows with the stored matches.
  // The floor (spec 027, the lower instant of a ranking period) is the LAST two parameters and one more optional condition: a NULL
  // floor turns it off, so the all-time call reads the rows it read before; a match finished at the floor is in, one 1 ms before is out.
  rankingResults: `SELECT m.id AS match_id, m.last_step_ms AS finished_ms, r.player_id AS player_id,
    SUM(r.points) AS points, SUM(r.correct) AS correct, COUNT(*) AS scored
    FROM communities k INDEXED BY communities_by_key
    JOIN matches m ON m.id = k.match_id
    JOIN client_matches cm ON cm.match_id = k.match_id
    JOIN results r ON r.match_id = k.match_id
    WHERE k.community = ? AND cm.namespace = ? AND m.stage = 'finished'
      AND NOT EXISTS (SELECT 1 FROM match_map_versions b WHERE b.match_id = m.id)
      AND (? IS NULL OR m.last_step_ms < ? OR (m.last_step_ms = ? AND m.id >= ?))
      AND (? IS NULL OR m.last_step_ms >= ?)
    GROUP BY m.id, r.player_id
    ORDER BY m.last_step_ms DESC, m.id ASC, r.player_id ASC`,
  rankingNames: `SELECT m.id AS match_id, m.last_step_ms AS finished_ms, n.player_id AS player_id, n.name AS name
    FROM communities k INDEXED BY communities_by_key
    JOIN matches m ON m.id = k.match_id
    JOIN client_matches cm ON cm.match_id = k.match_id
    JOIN client_names n ON n.match_id = k.match_id
    WHERE k.community = ? AND cm.namespace = ? AND m.stage = 'finished'
      AND NOT EXISTS (SELECT 1 FROM match_map_versions b WHERE b.match_id = m.id)
      AND (? IS NULL OR m.last_step_ms < ? OR (m.last_step_ms = ? AND m.id >= ?))
      AND (? IS NULL OR m.last_step_ms >= ?)
    ORDER BY m.last_step_ms DESC, m.id ASC`,
} as const;

const checkLimit = (limit: number): void => {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('a read limit is a whole number of at least 1');
};

const HISTORY_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A history position (finish instant, match id) of a read: a whole instant and a match id text. */
const checkHistoryKey = (key: HistoryKey | undefined, what: string): readonly [number | null, string] => {
  if (key === undefined) return [null, ''];
  if (typeof key !== 'object' || key === null || !Number.isSafeInteger(key.finishedAt) || key.finishedAt < 0 || typeof key.matchId !== 'string' || !HISTORY_ID.test(key.matchId)) {
    throw new RangeError(`${what} is a finish instant and a match id`);
  }
  return [key.finishedAt, key.matchId];
};
/** The settled bound of a history read: a whole instant (it may be negative on a young clock; it only has to be a safe integer). */
const checkSettled = (settledBefore: number): void => {
  if (!Number.isSafeInteger(settledBefore)) throw new RangeError('a settled bound is a whole instant');
};
/** The floor of a ranking read (spec 027): none, or a whole instant (any sign: a test clock may sit near 0); anything else is a RangeError. */
const checkFloor = (floor: number | undefined): number | null => {
  if (floor === undefined) return null;
  if (typeof floor !== 'number' || !Number.isSafeInteger(floor)) throw new RangeError('a ranking floor is a whole instant');
  return floor;
};
const checkHistoryScope = (community: string, namespace: string): void => {
  if (!isCommunityKey(community)) throw new RangeError('a community key is 64 lowercase hexadecimal characters');
  if (!isNamespace(namespace)) throw new RangeError('a history namespace is 1 to 16 characters of a-z and 0-9');
};

const recordOf = (r: Row): StoredRecord => ({
  round: num(r, 'round'),
  eliminated: num(r, 'eliminated'),
  absorber: num(r, 'absorber'),
  transferred: JSON.parse(str(r, 'transferred_json')) as number[],
});

const VERSION_COLUMNS = 'id, map_id, number, name, digest, bytes, territories, factions, flags_sha256, provenance_json, created_ms';

const userMapOf = (r: Row): StoredUserMap => ({
  id: str(r, 'id'),
  owner: r.owner === null ? null : str(r, 'owner'),
  activeVersion: r.active_version === null ? null : str(r, 'active_version'),
  pendingVersion: r.pending_version === null ? null : str(r, 'pending_version'),
  createdMs: num(r, 'created_ms'),
  updatedMs: num(r, 'updated_ms'),
  deletedMs: optNum(r, 'deleted_ms'),
});

const mapVersionOf = (r: Row): StoredMapVersion => ({
  id: str(r, 'id'),
  mapId: str(r, 'map_id'),
  number: num(r, 'number'),
  name: str(r, 'name'),
  digest: str(r, 'digest'),
  bytes: num(r, 'bytes'),
  territories: num(r, 'territories'),
  factions: num(r, 'factions'),
  flagsSha256: r.flags_sha256 === null ? null : str(r, 'flags_sha256'),
  provenanceJson: r.provenance_json === null ? null : str(r, 'provenance_json'),
  createdMs: num(r, 'created_ms'),
});

const playerOf = (r: Row): StoredPlayer => ({ playerId: str(r, 'player_id'), name: str(r, 'name'), joinedSeq: num(r, 'joined_seq'), joinedMs: num(r, 'joined_ms') });

/** The ids of `playerNames` go to SQLite in groups of this many (one `?` each). */
const NAME_IDS_PER_QUERY = 400;
/** The Discord ids of `accountAvatars` go to SQLite in groups of this many: a page of at most 500 players is one statement (spec 049 NFR-239). */
const AVATAR_IDS_PER_QUERY = 1000;
/** The statement of one group of `accountAvatars`: `count` marks, one per id; only an account with an avatar answers. Exported for the plan test. */
export const accountAvatarsSql = (count: number): string =>
  `SELECT discord_id, avatar FROM accounts WHERE discord_id IN (${Array.from({ length: count }, () => '?').join(', ')}) AND avatar IS NOT NULL`;
/** The statement of one group of `accountNames`: `count` marks, one per id. Exported for the plan test. */
export const accountNamesSql = (count: number): string =>
  `SELECT discord_id, name FROM accounts WHERE discord_id IN (${Array.from({ length: count }, () => '?').join(', ')})`;
/** The message SQLite gives when the unique index on (match, name key) refuses a row. */
const NAME_KEY_CONFLICT = /UNIQUE constraint failed: players\.match_id, players\.name_key/;

const STAGES: readonly string[] = ['lobby', 'expired', 'phase-1', 'phase-2', 'locked', 'halted', 'finished'];

const predictionOf = (r: Row): StoredPrediction => {
  const kind = str(r, 'kind') as StoredPrediction['kind'];
  const base = { kind, round: num(r, 'round'), choice: num(r, 'choice'), version: num(r, 'version'), storedMs: num(r, 'stored_ms') };
  return kind === 'winner' ? { ...base, winnerCandidates: num(r, 'winner_candidates') } : base;
};

/** The fields that never change after creation (FR-235). */
const sameFixedFields = (a: CoreMatch, b: CoreMatch): boolean =>
  a.mapId === b.mapId && a.mapDigest === b.mapDigest && a.commitment === b.commitment && a.createdAt === b.createdAt && a.totalRounds === b.totalRounds && timingText(a.timing) === timingText(b.timing);

/**
 * Spec 052 plan "Schema v8 and rollback": before a file of version 1 to 7 is migrated, `<db>.pre-v8` is written with
 * `VACUUM INTO` (once: an existing copy is kept, never overwritten; the copy is written under a temporary name and renamed, so a
 * half-written copy never has the final name). Nobody can be relied on to take it by hand, because a merge deploys by itself. If
 * the copy cannot be written the file is not migrated and the store does not start. Not run for `:memory:`.
 */
const copyBeforeV8 = (db: DatabaseSync, path: string): void => {
  if (path === ':memory:') return;
  const version = userVersionOf(db);
  if (version < 1 || version >= SCHEMA_VERSION) return;
  const copy = `${path}.pre-v8`;
  if (existsSync(copy)) return;
  const temporary = `${copy}.tmp`;
  try {
    rmSync(temporary, { force: true });
    db.prepare('VACUUM INTO ?').run(temporary);
    renameSync(temporary, copy);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // A leftover temporary file is replaced by the next attempt.
    }
    throw new StoreError('store-failure', 'the copy before the schema migration could not be written', { cause: error });
  }
};

/**
 * Opens (and, for a new file, creates) the store. `path` is a file path or `:memory:`.
 * PRAGMAs (PD9): exclusive locking, write-ahead log on a file, synchronous FULL, foreign keys ON. An immediate
 * write transaction at open takes the lock, so a second connection or process fails here with `database-locked`.
 * `user_version` 0 is a new file (schemas 1, 2 and 3 created in that same transaction); 1 is a file written by the 008 code and
 * 2 one written by the 011 code (the tables of the later versions are added and the version set in that same transaction,
 * no existing table or row is touched, FR-391, FR-506); 3 opens as it is; any other value is refused.
 */
export const openStore = (path: string): Store => {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(path, { timeout: 0 });
  } catch (error) {
    throw asStoreError(error, path);
  }
  let inTransaction = false;
  let closed = false;
  let copying = false;
  try {
    db.exec('PRAGMA locking_mode = EXCLUSIVE');
    if (path !== ':memory:') {
      const mode = db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode;
      if (mode !== 'wal') throw new StoreError('store-failure', `the write-ahead log could not be enabled (journal mode ${String(mode)})`);
    }
    db.exec('PRAGMA synchronous = FULL');
    db.exec('PRAGMA foreign_keys = ON');
    copyBeforeV8(db, path);
    db.exec('BEGIN IMMEDIATE');
    try {
      const version = userVersionOf(db);
      if (version === 0) {
        for (const statement of SCHEMA_V1) db.exec(statement);
        for (const statement of SCHEMA_V2_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V3_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V4_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V5_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V6_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V7_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V8_ADDITIONS) db.exec(statement);
        db.prepare('INSERT INTO meta (schema_version) VALUES (?)').run(SCHEMA_VERSION);
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      } else if (version >= 1 && version <= 7) {
        // Storage is only added (FR-506, FR-560, specs 048, 049 and 052): no row of an existing table is written, `meta` included (nothing reads it).
        if (version === 1) for (const statement of SCHEMA_V2_ADDITIONS) db.exec(statement);
        if (version <= 2) for (const statement of SCHEMA_V3_ADDITIONS) db.exec(statement);
        if (version <= 3) for (const statement of SCHEMA_V4_ADDITIONS) db.exec(statement);
        if (version <= 4) for (const statement of SCHEMA_V5_ADDITIONS) db.exec(statement);
        if (version <= 5) for (const statement of SCHEMA_V6_ADDITIONS) db.exec(statement);
        if (version <= 6) for (const statement of SCHEMA_V7_ADDITIONS) db.exec(statement);
        for (const statement of SCHEMA_V8_ADDITIONS) db.exec(statement);
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      } else if (version !== SCHEMA_VERSION) {
        throw new StoreError('unknown-schema-version', `the database has schema version ${version}; this server supports version ${SCHEMA_VERSION}`);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    closeQuietly(db);
    throw asStoreError(error, path);
  }

  const requireTransaction = (): void => {
    if (!inTransaction) throw invalid('a store write runs inside a transaction');
  };
  const one = (sql: string, ...params: Param[]): Row | undefined => guard(() => db.prepare(sql).get(...params));
  const all = (sql: string, ...params: Param[]): Row[] => guard(() => db.prepare(sql).all(...params));
  const run = (sql: string, ...params: Param[]): void => {
    guard(() => db.prepare(sql).run(...params));
  };

  const checkMatch = (match: CoreMatch): void => {
    if (match.state.round !== match.appliedRounds) throw invalid('the state round differs from the applied rounds');
    if (match.state.mode !== 'classic') throw invalid('only the classic mode is stored');
  };

  /** The state at N is stored once; a different state for the same round is refused. */
  const putStateOf = (match: CoreMatch): void => {
    const text = JSON.stringify(match.state.owners);
    const existing = one('SELECT owners_json, state_digest FROM states WHERE match_id = ? AND round = ?', match.matchId, match.appliedRounds);
    if (existing === undefined) {
      run('INSERT INTO states (match_id, round, owners_json, state_digest) VALUES (?, ?, ?, ?)', match.matchId, match.appliedRounds, text, match.stateDigest);
    } else if (str(existing, 'owners_json') !== text || str(existing, 'state_digest') !== match.stateDigest) {
      throw invalid(`the state of round ${match.appliedRounds} is already stored and differs`);
    }
  };

  const lastSeqOf = (matchId: string): number => {
    const row = one('SELECT COALESCE(MAX(seq), 0) AS last FROM events WHERE match_id = ?', matchId);
    return row === undefined ? 0 : num(row, 'last');
  };

  const eventOf = (row: Row): MatchEvent => JSON.parse(str(row, 'payload_json')) as MatchEvent;

  /** The revealed victim of round N + 1: the victim and its instant from the match row, the rest from the public event. */
  const victimOf = (matchId: string, round: number, victim: number, revealMs: number | null): PublicVictim => {
    const rows = all("SELECT payload_json FROM events WHERE match_id = ? AND type = 'victim-revealed' ORDER BY seq DESC", matchId);
    for (const row of rows) {
      const e = eventOf(row);
      if (e.type !== 'victim-revealed' || e.round !== round) continue;
      if (e.victim !== victim || e.revealedAt !== revealMs) throw corrupt('the victim columns differ from the victim-revealed event');
      return { round: e.round, victim: e.victim, candidates: e.candidates, living: e.living, revealedAt: e.revealedAt, c2: e.c2, a: e.a, ...(e.forced === true ? { forced: true as const } : {}), seq: e.seq };
    }
    throw corrupt(`no victim-revealed event for round ${round}`);
  };

  const readMatch = (matchId: string): StoredMatch | undefined => {
    const row = one('SELECT * FROM matches WHERE id = ?', matchId);
    if (row === undefined) return undefined;
    const n = num(row, 'n');
    const stored = one('SELECT owners_json, state_digest FROM states WHERE match_id = ? AND round = ?', matchId, n);
    if (stored === undefined) throw corrupt(`no state at round ${n}`);
    const state: PublicState = { mode: 'classic', round: n, owners: JSON.parse(str(stored, 'owners_json')) as [number, number][] };
    const c1 = optNum(row, 'c1_ms');
    const c2 = optNum(row, 'c2_ms');
    const a = optNum(row, 'a_ms');
    const anchors: Anchors | null = c1 === null || c2 === null || a === null ? null : { t0: num(row, 't0_ms'), c1, c2, a };
    const victim = optNum(row, 'victim');
    const winner = optNum(row, 'winner');
    const halt = row.halt_reason;
    const match: { -readonly [K in keyof CoreMatch]: CoreMatch[K] } = {
      matchId: str(row, 'id'),
      mapId: str(row, 'map_id'),
      mapDigest: str(row, 'map_digest'),
      totalRounds: num(row, 't'),
      timing: JSON.parse(str(row, 'timing')) as Timing,
      commitment: str(row, 'commitment'),
      stage: str(row, 'stage') as CoreMatch['stage'],
      appliedRounds: n,
      state,
      stateDigest: str(stored, 'state_digest'),
      lastSeq: lastSeqOf(matchId),
      createdAt: num(row, 'created_ms'),
      lastStepMs: num(row, 'last_step_ms'),
      anchors,
    };
    if (victim !== null) match.victim = victimOf(matchId, n + 1, victim, optNum(row, 'reveal_ms'));
    if (winner !== null) match.winner = winner;
    if (typeof halt === 'string') match.haltReason = halt as CoreMatch['haltReason'];
    const secret = row.secret;
    if (!(secret instanceof Uint8Array)) throw corrupt('the secret is not a blob');
    return { match, secret: Uint8Array.from(secret), hostTokenDigest: str(row, 'host_token_digest') };
  };

  const lobbyOf = (r: Row): StoredLobby => ({
    matchId: str(r, 'match_id'),
    public: num(r, 'public') === 1,
    expiresMs: num(r, 'expires_ms'),
    startedMs: optNum(r, 'started_ms'),
    expiredMs: optNum(r, 'expired_ms'),
  });

  const checkInstant = (value: number, what: string): void => {
    if (!Number.isSafeInteger(value) || value < 0) throw invalid(`${what} is a non-negative whole number of milliseconds`);
  };

  /** A lobby is marked once: started and expired exclude each other and themselves. */
  const markLobby = (sql: string, matchId: string, nowMs: number): void => {
    requireTransaction();
    checkInstant(nowMs, 'a lobby mark instant');
    const row = one('SELECT started_ms, expired_ms FROM lobbies WHERE match_id = ?', matchId);
    if (row === undefined) throw invalid(`the match ${matchId} has no lobby row`);
    if (row.started_ms !== null || row.expired_ms !== null) throw invalid(`the lobby of ${matchId} is already started or expired`);
    run(sql, nowMs, matchId);
  };

  const countOf = (sql: string, ...params: string[]): number => {
    const row = one(sql, ...params);
    return row === undefined ? 0 : num(row, 'n');
  };

  const pragma = (name: string): unknown => Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0];

  return {
    settings(): StoreSettings {
      return {
        journalMode: String(pragma('journal_mode')),
        synchronous: SYNCHRONOUS[Number(pragma('synchronous'))] ?? 'off',
        foreignKeys: Number(pragma('foreign_keys')) === 1,
        lockingMode: String(pragma('locking_mode')),
        userVersion: Number(pragma('user_version')),
      };
    },
    tables(): string[] {
      const own = new Set<string>(TABLES);
      return db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String(row.name))
        .filter((name) => own.has(name));
    },
    transaction<T>(fn: () => T): T {
      if (inTransaction) throw new Error('store transactions do not nest');
      guard(() => db.exec('BEGIN IMMEDIATE'));
      inTransaction = true;
      try {
        const value = fn();
        guard(() => db.exec('COMMIT'));
        return value;
      } catch (error) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // The failed COMMIT may already have ended the transaction.
        }
        throw error;
      } finally {
        inTransaction = false;
      }
    },
    insertMatch(row: StoredMatch): void {
      requireTransaction();
      const m = row.match;
      checkMatch(m);
      if (row.secret.length !== SECRET_BYTES) throw invalid(`the secret is ${SECRET_BYTES} bytes`);
      if (!DIGEST.test(row.hostTokenDigest)) throw invalid('the host token is stored as a digest (64 lowercase hexadecimal characters)');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', m.matchId) !== undefined) throw invalid(`the match ${m.matchId} already exists`);
      run(
        `INSERT INTO matches (id, map_id, map_digest, secret, commitment, timing, created_ms, stage, n, t, t0_ms, c1_ms, c2_ms, a_ms,
           last_step_ms, victim, reveal_ms, halt_reason, winner, host_token_digest)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.matchId, m.mapId, m.mapDigest, row.secret, m.commitment, timingText(m.timing), m.createdAt, m.stage, m.appliedRounds, m.totalRounds,
        m.anchors?.t0 ?? m.createdAt, m.anchors?.c1 ?? null, m.anchors?.c2 ?? null, m.anchors?.a ?? null, m.lastStepMs,
        m.victim?.victim ?? null, m.victim?.revealedAt ?? null, m.haltReason ?? null, m.winner ?? null, row.hostTokenDigest,
      );
      putStateOf(m);
    },
    updateMatch(match: CoreMatch): void {
      requireTransaction();
      checkMatch(match);
      const stored = readMatch(match.matchId);
      if (stored === undefined) throw invalid(`the match ${match.matchId} does not exist`);
      if (!sameFixedFields(stored.match, match)) throw invalid('timing, map, commitment, creation instant and rounds never change');
      if (match.appliedRounds < stored.match.appliedRounds) throw invalid('the applied rounds never decrease');
      putStateOf(match);
      run(
        `UPDATE matches SET stage = ?, n = ?, t0_ms = ?, c1_ms = ?, c2_ms = ?, a_ms = ?, last_step_ms = ?, victim = ?, reveal_ms = ?,
           halt_reason = ?, winner = ? WHERE id = ?`,
        match.stage, match.appliedRounds, match.anchors?.t0 ?? match.createdAt, match.anchors?.c1 ?? null, match.anchors?.c2 ?? null,
        match.anchors?.a ?? null, match.lastStepMs, match.victim?.victim ?? null, match.victim?.revealedAt ?? null,
        match.haltReason ?? null, match.winner ?? null, match.matchId,
      );
    },
    getMatch: readMatch,
    runningCount(): number {
      const row = one("SELECT COUNT(*) AS n FROM matches WHERE stage IN ('phase-1', 'phase-2', 'locked')");
      return row === undefined ? 0 : num(row, 'n');
    },
    runningMatchIds(): string[] {
      return all("SELECT id FROM matches WHERE stage IN ('phase-1', 'phase-2', 'locked') ORDER BY rowid").map((row) => str(row, 'id'));
    },
    insertLobby(lobby: { readonly matchId: string; readonly public: boolean; readonly expiresMs: number }): void {
      requireTransaction();
      checkInstant(lobby.expiresMs, 'a lobby expiry');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', lobby.matchId) === undefined) throw invalid(`the match ${lobby.matchId} does not exist`);
      if (one('SELECT 1 AS found FROM lobbies WHERE match_id = ?', lobby.matchId) !== undefined) throw invalid(`the match ${lobby.matchId} already has a lobby row`);
      run('INSERT INTO lobbies (match_id, public, expires_ms, started_ms, expired_ms) VALUES (?, ?, ?, NULL, NULL)', lobby.matchId, lobby.public ? 1 : 0, lobby.expiresMs);
    },
    insertClientMatch(matchId: string, namespace: string): void {
      requireTransaction();
      if (typeof namespace !== 'string' || namespace.length === 0) throw invalid('the namespace of a client match is a non-empty text');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', matchId) === undefined) throw invalid(`the match ${matchId} does not exist`);
      if (one('SELECT 1 AS found FROM client_matches WHERE match_id = ?', matchId) !== undefined) throw invalid(`the match ${matchId} already has a client row`);
      run('INSERT INTO client_matches (match_id, namespace) VALUES (?, ?)', matchId, namespace);
    },
    insertCommunity(matchId: string, community: string): void {
      requireTransaction();
      if (!isCommunityKey(community)) throw invalid('a community key is 64 lowercase hexadecimal characters');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', matchId) === undefined) throw invalid(`the match ${matchId} does not exist`);
      if (one('SELECT 1 AS found FROM communities WHERE match_id = ?', matchId) !== undefined) throw invalid(`the match ${matchId} already has a community row`);
      run('INSERT INTO communities (match_id, community) VALUES (?, ?)', matchId, community);
    },
    putAccount(profile: AccountProfile, nowMs: number): void {
      requireTransaction();
      if (typeof profile.discordId !== 'string' || !SNOWFLAKE.test(profile.discordId)) throw invalid('a Discord id is 17 to 20 digits');
      if (typeof profile.name !== 'string' || profile.name.length === 0 || [...profile.name].length > 24) throw invalid('an account name is 1 to 24 code points');
      if (profile.avatar !== null && (typeof profile.avatar !== 'string' || !AVATAR_REF.test(profile.avatar))) throw invalid('an avatar reference is a Discord hash or none');
      if (!isWholeMs(nowMs)) throw invalid('an instant is a non-negative whole number of milliseconds');
      run(
        `INSERT INTO accounts (discord_id, name, avatar, created_ms, last_ms) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (discord_id) DO UPDATE SET name = excluded.name, avatar = excluded.avatar, last_ms = excluded.last_ms`,
        profile.discordId, profile.name, profile.avatar, nowMs, nowMs,
      );
    },
    getAccount(discordId: string): StoredAccount | undefined {
      if (typeof discordId !== 'string' || !SNOWFLAKE.test(discordId)) throw new RangeError('a Discord id is 17 to 20 digits');
      const row = one('SELECT discord_id, name, avatar, created_ms, last_ms FROM accounts WHERE discord_id = ?', discordId);
      if (row === undefined) return undefined;
      return { discordId: str(row, 'discord_id'), name: str(row, 'name'), avatar: row.avatar === null ? null : str(row, 'avatar'), createdMs: num(row, 'created_ms'), lastMs: num(row, 'last_ms') };
    },
    accountAvatars(discordIds: readonly string[]): ReadonlyMap<string, string> {
      for (const discordId of discordIds) if (typeof discordId !== 'string' || !SNOWFLAKE.test(discordId)) throw new RangeError('a Discord id is 17 to 20 digits');
      const avatars = new Map<string, string>();
      const wanted = [...new Set(discordIds)];
      for (let from = 0; from < wanted.length; from += AVATAR_IDS_PER_QUERY) {
        const group = wanted.slice(from, from + AVATAR_IDS_PER_QUERY);
        for (const row of all(accountAvatarsSql(group.length), ...group)) avatars.set(str(row, 'discord_id'), str(row, 'avatar'));
      }
      return avatars;
    },
    accountNames(discordIds: readonly string[]): ReadonlyMap<string, string> {
      for (const discordId of discordIds) if (typeof discordId !== 'string' || !SNOWFLAKE.test(discordId)) throw new RangeError('a Discord id is 17 to 20 digits');
      const names = new Map<string, string>();
      const wanted = [...new Set(discordIds)];
      for (let from = 0; from < wanted.length; from += AVATAR_IDS_PER_QUERY) {
        const group = wanted.slice(from, from + AVATAR_IDS_PER_QUERY);
        for (const row of all(accountNamesSql(group.length), ...group)) names.set(str(row, 'discord_id'), str(row, 'name'));
      }
      return names;
    },
    playerProfileData(playerId: string): ProfileSource {
      if (!isDiscordPlayerId(playerId)) throw new RangeError('a profile belongs to a Discord player id (discord:<17 to 20 digits>)');
      const matches = all(READ_SQL.profileMatches, playerId).map((r) => ({
        matchId: str(r, 'match_id'),
        mapId: str(r, 'map_id'),
        ...(r.map_name === null ? {} : { mapName: str(r, 'map_name') }),
        finishedAt: num(r, 'finished_ms'),
        points: num(r, 'points'),
        correct: num(r, 'correct'),
        scored: num(r, 'scored'),
      }));
      // No counted match: nothing to rank, and the second statement is not run.
      if (matches.length === 0) return { matches, totals: [] };
      const totals = all(READ_SQL.profileTotals, playerId).map((r) => ({ matchId: str(r, 'match_id'), total: num(r, 'total') }));
      return { matches, totals };
    },
    deleteAccount(discordId: string): boolean {
      requireTransaction();
      if (typeof discordId !== 'string' || !SNOWFLAKE.test(discordId)) throw invalid('a Discord id is 17 to 20 digits');
      // The sessions go with the account in this same statement (ON DELETE CASCADE, FR-827); no match table refers to an account.
      const result = guard(() => db.prepare('DELETE FROM accounts WHERE discord_id = ?').run(discordId));
      return Number(result.changes) > 0;
    },
    insertUserMap(map: { readonly id: string; readonly owner: string; readonly createdMs: number }): void {
      requireTransaction();
      if (!USER_MAP_ID.test(map.id)) throw invalid('a user map id is u- and 26 characters of a-z and 0-9');
      if (typeof map.owner !== 'string' || !SNOWFLAKE.test(map.owner)) throw invalid('a map owner is a Discord id (17 to 20 digits)');
      checkInstant(map.createdMs, 'a map creation instant');
      if (one('SELECT 1 AS found FROM accounts WHERE discord_id = ?', map.owner) === undefined) throw invalid('a map belongs to an existing account');
      if (one('SELECT 1 AS found FROM user_maps WHERE id = ?', map.id) !== undefined) throw invalid('the map id is already stored');
      run('INSERT INTO user_maps (id, owner, active_version, pending_version, created_ms, updated_ms, deleted_ms) VALUES (?, ?, NULL, NULL, ?, ?, NULL)', map.id, map.owner, map.createdMs, map.createdMs);
    },
    userMap(mapId: string): StoredUserMap | undefined {
      if (typeof mapId !== 'string' || !USER_MAP_ID.test(mapId)) throw new RangeError('a user map id is u- and 26 characters of a-z and 0-9');
      const row = one('SELECT id, owner, active_version, pending_version, created_ms, updated_ms, deleted_ms FROM user_maps WHERE id = ?', mapId);
      return row === undefined ? undefined : userMapOf(row);
    },
    userMapsOf(owner: string): StoredUserMap[] {
      if (typeof owner !== 'string' || !SNOWFLAKE.test(owner)) throw new RangeError('a map owner is a Discord id (17 to 20 digits)');
      return all('SELECT id, owner, active_version, pending_version, created_ms, updated_ms, deleted_ms FROM user_maps INDEXED BY user_maps_by_owner WHERE owner = ? AND deleted_ms IS NULL ORDER BY updated_ms DESC, id ASC', owner).map(userMapOf);
    },
    userMapCount(owner: string): number {
      if (typeof owner !== 'string' || !SNOWFLAKE.test(owner)) throw new RangeError('a map owner is a Discord id (17 to 20 digits)');
      const row = one('SELECT COUNT(*) AS n FROM user_maps INDEXED BY user_maps_by_owner WHERE owner = ? AND deleted_ms IS NULL', owner);
      return row === undefined ? 0 : num(row, 'n');
    },
    insertMapVersion(version: StoredMapVersion): void {
      requireTransaction();
      if (!USER_MAP_VERSION_ID.test(version.id) || !USER_MAP_ID.test(version.mapId)) throw invalid('a version id is v- and 26 characters, its map id u- and 26');
      if (one('SELECT 1 AS found FROM user_maps WHERE id = ?', version.mapId) === undefined) throw invalid('a version belongs to an existing map');
      const last = one('SELECT COALESCE(MAX(number), 0) AS last FROM user_map_versions WHERE map_id = ?', version.mapId);
      if (version.number !== (last === undefined ? 0 : num(last, 'last')) + 1) throw invalid('a version number is one above the highest of its map');
      if (typeof version.name !== 'string' || version.name.length === 0) throw invalid('a version has a name');
      if (!DIGEST.test(version.digest)) throw invalid('a version digest is 64 lowercase hexadecimal characters');
      for (const [what, value, min] of [['bytes', version.bytes, 1], ['territories', version.territories, 1], ['factions', version.factions, 2]] as const) {
        if (!Number.isSafeInteger(value) || value < min) throw invalid(`a version has at least ${min} ${what}`);
      }
      if (version.flagsSha256 !== null && !DIGEST.test(version.flagsSha256)) throw invalid('a flag atlas digest is 64 lowercase hexadecimal characters');
      if (version.provenanceJson !== null && typeof version.provenanceJson !== 'string') throw invalid('a provenance manifest is text');
      checkInstant(version.createdMs, 'a version creation instant');
      run(
        'INSERT INTO user_map_versions (id, map_id, number, name, digest, bytes, territories, factions, flags_sha256, provenance_json, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        version.id, version.mapId, version.number, version.name, version.digest, version.bytes, version.territories, version.factions, version.flagsSha256, version.provenanceJson, version.createdMs,
      );
    },
    mapVersion(versionId: string): StoredMapVersion | undefined {
      if (typeof versionId !== 'string' || !USER_MAP_VERSION_ID.test(versionId)) throw new RangeError('a version id is v- and 26 characters of a-z and 0-9');
      const row = one(`SELECT ${VERSION_COLUMNS} FROM user_map_versions WHERE id = ?`, versionId);
      return row === undefined ? undefined : mapVersionOf(row);
    },
    mapVersions(mapId: string): StoredMapVersion[] {
      if (typeof mapId !== 'string' || !USER_MAP_ID.test(mapId)) throw new RangeError('a user map id is u- and 26 characters of a-z and 0-9');
      return all(`SELECT ${VERSION_COLUMNS} FROM user_map_versions INDEXED BY user_map_versions_by_map WHERE map_id = ? ORDER BY number`, mapId).map(mapVersionOf);
    },
    lastVersionNumber(mapId: string): number {
      if (typeof mapId !== 'string' || !USER_MAP_ID.test(mapId)) throw new RangeError('a user map id is u- and 26 characters of a-z and 0-9');
      const row = one('SELECT COALESCE(MAX(number), 0) AS last FROM user_map_versions WHERE map_id = ?', mapId);
      return row === undefined ? 0 : num(row, 'last');
    },
    setMapPointers(mapId: string, active: string | null, pending: string | null, updatedMs: number): void {
      requireTransaction();
      if (!USER_MAP_ID.test(mapId)) throw invalid('a user map id is u- and 26 characters of a-z and 0-9');
      if (one('SELECT 1 AS found FROM user_maps WHERE id = ?', mapId) === undefined) throw invalid('the map does not exist');
      for (const pointer of [active, pending]) {
        if (pointer === null) continue;
        if (!USER_MAP_VERSION_ID.test(pointer)) throw invalid('a version pointer is a version id');
        if (one('SELECT 1 AS found FROM user_map_versions WHERE id = ? AND map_id = ?', pointer, mapId) === undefined) throw invalid('a pointer names a version of the same map');
      }
      checkInstant(updatedMs, 'a map change instant');
      run('UPDATE user_maps SET active_version = ?, pending_version = ?, updated_ms = ? WHERE id = ?', active, pending, updatedMs, mapId);
    },
    userMapRunning(mapId: string): number {
      if (typeof mapId !== 'string' || !USER_MAP_ID.test(mapId)) throw new RangeError('a user map id is u- and 26 characters of a-z and 0-9');
      return countOf(RUNNING_ON_MAP, mapId);
    },
    pendingUserMaps(): string[] {
      return all('SELECT id FROM user_maps WHERE pending_version IS NOT NULL AND deleted_ms IS NULL ORDER BY id').map((r) => str(r, 'id'));
    },
    settleUserMap(mapId: string, nowMs: number): boolean {
      requireTransaction();
      if (!USER_MAP_ID.test(mapId)) throw invalid('a user map id is u- and 26 characters of a-z and 0-9');
      checkInstant(nowMs, 'a promotion instant');
      if (one('SELECT 1 AS found FROM user_maps WHERE id = ? AND pending_version IS NOT NULL AND deleted_ms IS NULL AND owner IS NOT NULL', mapId) === undefined) return false;
      if (countOf(RUNNING_ON_MAP, mapId) > 0) return false;
      run('UPDATE user_maps SET active_version = pending_version, pending_version = NULL, updated_ms = ? WHERE id = ?', nowMs, mapId);
      return true;
    },
    markMapDeleted(mapId: string, nowMs: number): boolean {
      requireTransaction();
      if (!USER_MAP_ID.test(mapId)) throw invalid('a user map id is u- and 26 characters of a-z and 0-9');
      checkInstant(nowMs, 'a map deletion instant');
      const result = guard(() => db.prepare('UPDATE user_maps SET deleted_ms = ?, pending_version = NULL, updated_ms = ? WHERE id = ? AND deleted_ms IS NULL').run(nowMs, nowMs, mapId));
      return Number(result.changes) > 0;
    },
    bindMatchVersion(matchId: string, versionId: string): void {
      requireTransaction();
      if (!USER_MAP_VERSION_ID.test(versionId)) throw invalid('a version id is v- and 26 characters of a-z and 0-9');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', matchId) === undefined) throw invalid(`the match ${matchId} does not exist`);
      if (one('SELECT 1 AS found FROM user_map_versions WHERE id = ?', versionId) === undefined) throw invalid('the version does not exist');
      if (one('SELECT 1 AS found FROM match_map_versions WHERE match_id = ?', matchId) !== undefined) throw invalid('the match is already bound to a version');
      run('INSERT INTO match_map_versions (match_id, version_id) VALUES (?, ?)', matchId, versionId);
    },
    matchVersion(matchId: string): StoredMapVersion | undefined {
      const row = one(`SELECT ${VERSION_COLUMNS} FROM user_map_versions WHERE id = (SELECT version_id FROM match_map_versions WHERE match_id = ?)`, matchId);
      return row === undefined ? undefined : mapVersionOf(row);
    },
    deleteMapVersion(versionId: string): boolean {
      requireTransaction();
      if (!USER_MAP_VERSION_ID.test(versionId)) throw invalid('a version id is v- and 26 characters of a-z and 0-9');
      if (one('SELECT 1 AS found FROM user_maps WHERE active_version = ? OR pending_version = ?', versionId, versionId) !== undefined) throw invalid('the version is still a pointer of its map');
      if (one('SELECT 1 AS found FROM match_map_versions INDEXED BY match_map_versions_by_version WHERE version_id = ?', versionId) !== undefined) throw invalid('the version is still bound to a match');
      const result = guard(() => db.prepare('DELETE FROM user_map_versions WHERE id = ?').run(versionId));
      return Number(result.changes) > 0;
    },
    deleteUserMap(mapId: string): boolean {
      requireTransaction();
      if (!USER_MAP_ID.test(mapId)) throw invalid('a user map id is u- and 26 characters of a-z and 0-9');
      if (one('SELECT 1 AS found FROM user_map_versions WHERE map_id = ?', mapId) !== undefined) return false;
      const result = guard(() => db.prepare('DELETE FROM user_maps WHERE id = ?').run(mapId));
      return Number(result.changes) > 0;
    },
    unreferencedVersions(): StoredMapVersion[] {
      return all(
        `SELECT ${VERSION_COLUMNS} FROM user_map_versions v
         WHERE NOT EXISTS (SELECT 1 FROM user_maps m WHERE m.active_version = v.id OR m.pending_version = v.id)
           AND NOT EXISTS (SELECT 1 FROM match_map_versions b WHERE b.version_id = v.id)
         ORDER BY v.created_ms, v.id`,
      ).map(mapVersionOf);
    },
    deletedMapsWithoutVersions(): string[] {
      return all('SELECT m.id AS id FROM user_maps m WHERE m.deleted_ms IS NOT NULL AND NOT EXISTS (SELECT 1 FROM user_map_versions v WHERE v.map_id = m.id) ORDER BY m.id').map((r) => str(r, 'id'));
    },
    orphanUserMaps(): string[] {
      return all('SELECT id FROM user_maps WHERE owner IS NULL AND deleted_ms IS NULL ORDER BY id').map((r) => str(r, 'id'));
    },
    ownerVersionBytes(owner: string): number {
      if (typeof owner !== 'string' || !SNOWFLAKE.test(owner)) throw new RangeError('a map owner is a Discord id (17 to 20 digits)');
      const row = one(
        `SELECT COALESCE(SUM(v.bytes), 0) AS total FROM user_maps m JOIN user_map_versions v ON v.id = m.active_version OR v.id = m.pending_version
         WHERE m.owner = ? AND m.deleted_ms IS NULL`,
        owner,
      );
      return row === undefined ? 0 : num(row, 'total');
    },
    allVersionBytes(): number {
      const row = one('SELECT COALESCE(SUM(bytes), 0) AS total FROM user_map_versions');
      return row === undefined ? 0 : num(row, 'total');
    },
    insertUpload(owner: string, acceptedMs: number): void {
      requireTransaction();
      if (typeof owner !== 'string' || !SNOWFLAKE.test(owner)) throw invalid('an upload owner is a Discord id (17 to 20 digits)');
      checkInstant(acceptedMs, 'an upload instant');
      if (one('SELECT 1 AS found FROM accounts WHERE discord_id = ?', owner) === undefined) throw invalid('an upload belongs to an existing account');
      run('INSERT INTO user_map_uploads (owner, accepted_ms) VALUES (?, ?)', owner, acceptedMs);
    },
    uploadsSince(owner: string, sinceMs: number): number {
      if (typeof owner !== 'string' || !SNOWFLAKE.test(owner)) throw new RangeError('an upload owner is a Discord id (17 to 20 digits)');
      const row = one('SELECT COUNT(*) AS n FROM user_map_uploads INDEXED BY user_map_uploads_by_owner WHERE owner = ? AND accepted_ms >= ?', owner, sinceMs);
      return row === undefined ? 0 : num(row, 'n');
    },
    purgeUploadsBefore(beforeMs: number): number {
      requireTransaction();
      checkInstant(beforeMs, 'an upload purge bound');
      const result = guard(() => db.prepare('DELETE FROM user_map_uploads WHERE accepted_ms < ?').run(beforeMs));
      return Number(result.changes);
    },
    insertSession(tokenDigest: string, discordId: string, expiresMs: number): void {
      requireTransaction();
      if (typeof tokenDigest !== 'string' || !DIGEST.test(tokenDigest)) throw invalid('a session is stored as a digest (64 lowercase hexadecimal characters)');
      if (typeof discordId !== 'string' || !SNOWFLAKE.test(discordId)) throw invalid('a Discord id is 17 to 20 digits');
      if (!isWholeMs(expiresMs)) throw invalid('an expiry is a non-negative whole number of milliseconds');
      if (one('SELECT 1 AS found FROM accounts WHERE discord_id = ?', discordId) === undefined) throw invalid('a session belongs to an existing account');
      if (one('SELECT 1 AS found FROM sessions WHERE token_digest = ?', tokenDigest) !== undefined) throw invalid('the session digest is already stored');
      run('INSERT INTO sessions (token_digest, discord_id, expires_ms) VALUES (?, ?, ?)', tokenDigest, discordId, expiresMs);
    },
    sessionByDigest(tokenDigest: string, nowMs: number): StoredSession | undefined {
      if (typeof tokenDigest !== 'string' || !DIGEST.test(tokenDigest)) throw new RangeError('a session digest is 64 lowercase hexadecimal characters');
      const row = one(READ_SQL.sessionByDigest, tokenDigest, nowMs);
      if (row === undefined) return undefined;
      return { tokenDigest: str(row, 'token_digest'), discordId: str(row, 'discord_id'), name: str(row, 'name'), avatar: row.avatar === null ? null : str(row, 'avatar'), expiresMs: num(row, 'expires_ms') };
    },
    revokeSession(tokenDigest: string): boolean {
      requireTransaction();
      if (typeof tokenDigest !== 'string' || !DIGEST.test(tokenDigest)) throw new RangeError('a session digest is 64 lowercase hexadecimal characters');
      const result = guard(() => db.prepare('DELETE FROM sessions WHERE token_digest = ?').run(tokenDigest));
      return Number(result.changes) > 0;
    },
    insertPending(pending: NewPending): void {
      requireTransaction();
      if (typeof pending.stateDigest !== 'string' || !DIGEST.test(pending.stateDigest) || typeof pending.browserDigest !== 'string' || !DIGEST.test(pending.browserDigest)) {
        throw invalid('a pending sign-in is stored with digests (64 lowercase hexadecimal characters)');
      }
      if (typeof pending.verifier !== 'string' || !VERIFIER.test(pending.verifier)) throw invalid('a verifier is 43 to 128 URL-safe characters');
      if (typeof pending.returnTo !== 'string' || !RETURN_TO.test(pending.returnTo)) throw invalid('a return path starts with / and is at most 512 printable characters');
      if (!isWholeMs(pending.expiresMs)) throw invalid('an expiry is a non-negative whole number of milliseconds');
      if (one('SELECT 1 AS found FROM pending_signins WHERE state_digest = ?', pending.stateDigest) !== undefined) throw invalid('the state is already pending');
      run('INSERT INTO pending_signins (state_digest, browser_digest, verifier, return_to, expires_ms) VALUES (?, ?, ?, ?, ?)', pending.stateDigest, pending.browserDigest, pending.verifier, pending.returnTo, pending.expiresMs);
    },
    takePending(stateDigest: string, nowMs: number): StoredPending | undefined {
      requireTransaction();
      if (typeof stateDigest !== 'string' || !DIGEST.test(stateDigest)) throw new RangeError('a state digest is 64 lowercase hexadecimal characters');
      // One statement removes the row and returns it: a state is used once, whatever follows (and an expired one is gone too).
      const row = guard(() => db.prepare('DELETE FROM pending_signins WHERE state_digest = ? RETURNING browser_digest, verifier, return_to, expires_ms').get(stateDigest));
      if (row === undefined) return undefined;
      const expiresMs = num(row, 'expires_ms');
      if (!(nowMs < expiresMs)) return undefined;
      return { browserDigest: str(row, 'browser_digest'), verifier: str(row, 'verifier'), returnTo: str(row, 'return_to'), expiresMs };
    },
    purgeAuth(nowMs: number): { readonly sessions: number; readonly pendings: number } {
      requireTransaction();
      if (!isWholeMs(nowMs)) throw invalid('an instant is a non-negative whole number of milliseconds');
      const sessions = guard(() => db.prepare('DELETE FROM sessions WHERE expires_ms <= ?').run(nowMs));
      const pendings = guard(() => db.prepare('DELETE FROM pending_signins WHERE expires_ms <= ?').run(nowMs));
      return { sessions: Number(sessions.changes), pendings: Number(pendings.changes) };
    },
    authOldestExpiryMs(): number | undefined {
      const row = one('SELECT MIN(e) AS oldest FROM (SELECT MIN(expires_ms) AS e FROM sessions UNION ALL SELECT MIN(expires_ms) AS e FROM pending_signins)');
      return row === undefined || row.oldest === null ? undefined : num(row, 'oldest');
    },
    getClientNamespace(matchId: string): string | undefined {
      const row = one('SELECT namespace FROM client_matches WHERE match_id = ?', matchId);
      return row === undefined ? undefined : str(row, 'namespace');
    },
    putClientName(matchId: string, playerId: string, name: string): void {
      requireTransaction();
      if (!isPlayerId(playerId) || isJoinedPlayerId(playerId)) throw invalid('a client player id is <namespace>:<local id>, never player:<local id>');
      if (typeof name !== 'string' || name.length === 0 || [...name].length > 24) throw invalid('a client name is 1 to 24 code points');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', matchId) === undefined) throw invalid(`the match ${matchId} does not exist`);
      run('INSERT INTO client_names (match_id, player_id, name) VALUES (?, ?, ?) ON CONFLICT (match_id, player_id) DO UPDATE SET name = excluded.name', matchId, playerId, name);
    },
    clientNames(matchId: string, ids: readonly string[]): ReadonlyMap<string, string> {
      for (const id of ids) if (typeof id !== 'string') throw new RangeError('a player id is a text');
      const names = new Map<string, string>();
      const wanted = [...new Set(ids)];
      for (let from = 0; from < wanted.length; from += NAME_IDS_PER_QUERY) {
        const group = wanted.slice(from, from + NAME_IDS_PER_QUERY);
        const marks = group.map(() => '?').join(', ');
        // Only a player with a result row in this match (scored) is named: the name is visible where the id already is (FR-535).
        const sql = `SELECT c.player_id, c.name FROM client_names c WHERE c.match_id = ? AND c.player_id IN (${marks})
          AND EXISTS (SELECT 1 FROM results r WHERE r.match_id = c.match_id AND r.player_id = c.player_id)`;
        for (const row of all(sql, matchId, ...group)) names.set(str(row, 'player_id'), str(row, 'name'));
      }
      return names;
    },
    getLobby(matchId: string): StoredLobby | undefined {
      const row = one('SELECT match_id, public, expires_ms, started_ms, expired_ms FROM lobbies WHERE match_id = ?', matchId);
      return row === undefined ? undefined : lobbyOf(row);
    },
    markStarted(matchId: string, nowMs: number): void {
      markLobby('UPDATE lobbies SET started_ms = ? WHERE match_id = ?', matchId, nowMs);
    },
    markExpired(matchId: string, nowMs: number): void {
      markLobby('UPDATE lobbies SET expired_ms = ? WHERE match_id = ?', matchId, nowMs);
    },
    openLobbyCount(): number {
      return countOf('SELECT COUNT(*) AS n FROM lobbies WHERE public = 1 AND started_ms IS NULL AND expired_ms IS NULL');
    },
    publicRunningCount(): number {
      return countOf("SELECT COUNT(*) AS n FROM lobbies l JOIN matches m ON m.id = l.match_id WHERE l.public = 1 AND m.stage IN ('phase-1', 'phase-2', 'locked')");
    },
    lobbiesExpiringBefore(now: number): string[] {
      return all('SELECT match_id FROM lobbies WHERE expires_ms <= ? AND started_ms IS NULL AND expired_ms IS NULL ORDER BY match_id', now).map((r) => str(r, 'match_id'));
    },
    lobbyIds(): string[] {
      return all('SELECT match_id FROM lobbies WHERE started_ms IS NULL AND expired_ms IS NULL ORDER BY match_id').map((r) => str(r, 'match_id'));
    },
    purgeExpired(now: number): number {
      requireTransaction();
      const ids = all('SELECT match_id FROM lobbies WHERE expired_ms IS NOT NULL AND started_ms IS NULL AND ? - expired_ms > ? ORDER BY match_id', now, LOBBY_RETENTION_MS).map((r) => str(r, 'match_id'));
      for (const matchId of ids) {
        // Children first: every table that refers to the match, then the lobby row, then the match.
        for (const table of ['results', 'predictions', 'steps', 'records', 'events', 'states', 'players', 'lobbies', 'communities', 'client_matches', 'client_names']) {
          run(`DELETE FROM ${table} WHERE match_id = ?`, matchId);
        }
        run('DELETE FROM matches WHERE id = ?', matchId);
      }
      return ids.length;
    },
    oldestExpiredMs(): number | undefined {
      const row = one('SELECT MIN(expired_ms) AS oldest FROM lobbies WHERE expired_ms IS NOT NULL AND started_ms IS NULL');
      return row === undefined || row.oldest === null ? undefined : num(row, 'oldest');
    },
    insertPlayer(player: NewPlayer): void {
      requireTransaction();
      if (!DIGEST.test(player.tokenDigest)) throw invalid('a player token is stored as a digest (64 lowercase hexadecimal characters)');
      if (!isTokenPlayerId(player.playerId)) throw invalid('a joined player id is player:<local id> or discord:<snowflake>');
      if (typeof player.name !== 'string' || player.name.length === 0 || typeof player.nameKey !== 'string' || player.nameKey.length === 0) throw invalid('a player has a name and a name key');
      if (!Number.isSafeInteger(player.joinedSeq) || player.joinedSeq < 1) throw invalid('a join order is a whole number from 1');
      checkInstant(player.joinedMs, 'a join instant');
      if (one('SELECT 1 AS found FROM matches WHERE id = ?', player.matchId) === undefined) throw invalid(`the match ${player.matchId} does not exist`);
      if (one('SELECT 1 AS found FROM players WHERE match_id = ? AND player_id = ?', player.matchId, player.playerId) !== undefined) throw invalid('the match already holds this player id');
      if (one('SELECT 1 AS found FROM players WHERE match_id = ? AND joined_seq = ?', player.matchId, player.joinedSeq) !== undefined) throw invalid('the match already holds this join order');
      // The name key is left to the unique index of the table: the statement fails and the failure is named below.
      try {
        db.prepare('INSERT INTO players (match_id, player_id, name, name_key, token_digest, joined_seq, joined_ms) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
          player.matchId, player.playerId, player.name, player.nameKey, player.tokenDigest, player.joinedSeq, player.joinedMs,
        );
      } catch (error) {
        if (error instanceof Error && NAME_KEY_CONFLICT.test(error.message)) throw new NameTakenError({ cause: error });
        throw classifyStoreError(error);
      }
    },
    playerCount(matchId: string): number {
      const row = one('SELECT COUNT(*) AS n FROM players WHERE match_id = ?', matchId);
      return row === undefined ? 0 : num(row, 'n');
    },
    nameKeyTaken(matchId: string, nameKey: string): boolean {
      return one('SELECT 1 AS found FROM players WHERE match_id = ? AND name_key = ?', matchId, nameKey) !== undefined;
    },
    playerByTokenDigest(matchId: string, tokenDigest: string): StoredPlayer | undefined {
      if (typeof tokenDigest !== 'string' || !DIGEST.test(tokenDigest)) throw new RangeError('a token digest is 64 lowercase hexadecimal characters');
      const row = one(READ_SQL.playerByTokenDigest, matchId, tokenDigest);
      return row === undefined ? undefined : playerOf(row);
    },
    playerById(matchId: string, playerId: string): StoredPlayer | undefined {
      const row = one('SELECT player_id, name, joined_seq, joined_ms FROM players WHERE match_id = ? AND player_id = ?', matchId, playerId);
      return row === undefined ? undefined : playerOf(row);
    },
    setPlayerToken(matchId: string, playerId: string, tokenDigest: string): void {
      requireTransaction();
      if (typeof tokenDigest !== 'string' || !DIGEST.test(tokenDigest)) throw invalid('a player token is stored as a digest (64 lowercase hexadecimal characters)');
      if (one('SELECT 1 AS found FROM players WHERE match_id = ? AND player_id = ?', matchId, playerId) === undefined) throw invalid('the match does not hold this player');
      guard(() => db.prepare('UPDATE players SET token_digest = ? WHERE match_id = ? AND player_id = ?').run(tokenDigest, matchId, playerId));
    },
    playersAfter(matchId: string, after: number | undefined, limit: number): StoredPlayer[] {
      if (after !== undefined && (!Number.isSafeInteger(after) || after < 0)) throw new RangeError('a players keyset is a join order of at least 0');
      checkLimit(limit);
      return all(READ_SQL.playersAfter, matchId, after ?? 0, limit).map(playerOf);
    },
    playerNames(matchId: string, ids: readonly string[]): ReadonlyMap<string, string> {
      for (const id of ids) if (typeof id !== 'string') throw new RangeError('a player id is a text');
      const names = new Map<string, string>();
      const wanted = [...new Set(ids)];
      for (let from = 0; from < wanted.length; from += NAME_IDS_PER_QUERY) {
        const group = wanted.slice(from, from + NAME_IDS_PER_QUERY);
        const marks = group.map(() => '?').join(', ');
        for (const row of all(`SELECT player_id, name FROM players WHERE match_id = ? AND player_id IN (${marks})`, matchId, ...group)) names.set(str(row, 'player_id'), str(row, 'name'));
      }
      return names;
    },
    getState(matchId: string, round: number): StoredState | undefined {
      const row = one('SELECT owners_json, state_digest FROM states WHERE match_id = ? AND round = ?', matchId, round);
      if (row === undefined) return undefined;
      return { state: { mode: 'classic', round, owners: JSON.parse(str(row, 'owners_json')) as [number, number][] }, stateDigest: str(row, 'state_digest') };
    },
    putRecord(matchId: string, record: StoredRecord): void {
      requireTransaction();
      const match = one('SELECT n FROM matches WHERE id = ?', matchId);
      if (match === undefined) throw invalid(`the match ${matchId} does not exist`);
      if (!Number.isInteger(record.round) || record.round < 1 || record.round > num(match, 'n')) throw invalid('a record exists only for an applied round');
      if (one('SELECT 1 AS found FROM records WHERE match_id = ? AND round = ?', matchId, record.round) !== undefined) throw invalid('the record of an applied round is never replaced');
      run('INSERT INTO records (match_id, round, eliminated, absorber, transferred_json) VALUES (?, ?, ?, ?, ?)', matchId, record.round, record.eliminated, record.absorber, JSON.stringify(record.transferred));
    },
    records(matchId: string): StoredRecord[] {
      return all('SELECT round, eliminated, absorber, transferred_json FROM records WHERE match_id = ? ORDER BY round', matchId).map(recordOf);
    },
    putStep(matchId: string, step: StoredStep): void {
      requireTransaction();
      run('INSERT INTO steps (match_id, round, kind, instant_ms, cause, first_seq, last_seq) VALUES (?, ?, ?, ?, ?, ?, ?)', matchId, step.round, step.kind, step.instant, step.cause, step.firstSeq, step.lastSeq);
    },
    steps(matchId: string): StoredStep[] {
      return all('SELECT round, kind, instant_ms, cause, first_seq, last_seq FROM steps WHERE match_id = ? ORDER BY rowid', matchId).map((r) => ({
        round: num(r, 'round'),
        kind: str(r, 'kind') as StoredStep['kind'],
        instant: num(r, 'instant_ms'),
        cause: str(r, 'cause') as StoredStep['cause'],
        firstSeq: num(r, 'first_seq'),
        lastSeq: num(r, 'last_seq'),
      }));
    },
    putPrediction(matchId: string, playerId: string, p: StoredPrediction): void {
      requireTransaction();
      if (p.kind === 'winner' && (p.winnerCandidates === undefined || p.round !== 0)) throw invalid('a winner prediction has round 0 and its candidate count');
      run(
        `INSERT INTO predictions (match_id, player_id, kind, round, choice, version, stored_ms, winner_candidates) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (match_id, player_id, kind, round) DO UPDATE SET choice = excluded.choice, version = excluded.version,
           stored_ms = excluded.stored_ms, winner_candidates = excluded.winner_candidates`,
        matchId, playerId, p.kind, p.round, p.choice, p.version, p.storedMs, p.kind === 'winner' ? (p.winnerCandidates ?? 0) : 0,
      );
    },
    predictionsOf(matchId: string, playerId: string): StoredPrediction[] {
      return all('SELECT kind, round, choice, version, stored_ms, winner_candidates FROM predictions WHERE match_id = ? AND player_id = ? ORDER BY kind, round', matchId, playerId).map(predictionOf);
    },
    predictionsInNamespace(matchId: string, namespace: string, after: PredictionKey | undefined, limit: number, localId?: string): NamespacePrediction[] {
      if (!isNamespace(namespace)) throw new RangeError('a namespace is 1 to 16 characters of a-z 0-9');
      if (localId !== undefined && !isLocalId(localId)) throw new RangeError('a local player id is 1 to 64 characters of A-Z a-z 0-9 _ - .');
      if (after !== undefined && (!isLocalId(after[0]) || !Number.isSafeInteger(after[1]) || typeof after[2] !== 'string')) throw new RangeError('not a key of the predictions list');
      checkLimit(limit);
      const prefix = `${namespace}${NAMESPACE_SEPARATOR}`;
      const end = `${namespace}${String.fromCharCode(NAMESPACE_SEPARATOR.charCodeAt(0) + 1)}`;
      const only = localId === undefined ? null : prefix + localId;
      const [afterPlayer, afterRound, afterKind] = after === undefined ? [prefix, -1, ''] : [prefix + after[0], after[1], after[2]];
      return all(READ_SQL.predictionsInNamespace, matchId, prefix, end, only, only, afterPlayer, afterRound, afterKind, limit).map((r) => {
        const playerId = str(r, 'player_id');
        if (!playerId.startsWith(prefix)) throw corrupt('a player id outside the namespace range');
        return { localId: playerId.slice(prefix.length), prediction: predictionOf(r) };
      });
    },
    listMatches(after: MatchListKey | undefined, limit: number): MatchSummary[] {
      checkLimit(limit);
      const [afterMs, afterId] = after === undefined ? [-1, ''] : after;
      return all(READ_SQL.listMatches, afterMs, afterId, limit).map((r) => {
        const stage = str(r, 'stage');
        if (!STAGES.includes(stage)) throw corrupt(`unknown stage ${stage}`);
        const summary = { matchId: str(r, 'id'), mapId: str(r, 'map_id'), stage: stage as MatchSummary['stage'], appliedRounds: num(r, 'n'), totalRounds: num(r, 't'), createdAt: num(r, 'created_ms') };
        return num(r, 'client_only') === 1 ? { ...summary, clientOnly: true as const } : summary;
      });
    },
    historyAfter(community: string, namespace: string, settledBefore: number, head: HistoryKey | undefined, after: HistoryKey | undefined, limit: number): HistoryMatch[] {
      checkHistoryScope(community, namespace);
      checkSettled(settledBefore);
      const [headAt, headId] = checkHistoryKey(head, 'a history head');
      const [afterAt, afterId] = checkHistoryKey(after, 'a history cursor key');
      checkLimit(limit);
      // A page of up to 500 plus the one row that tells whether more follow.
      if (limit > 501) throw new RangeError('a history read holds at most 501 matches');
      return all(READ_SQL.historyAfter, community, namespace, settledBefore, headAt, headAt, headAt, headId, afterAt, afterAt, afterAt, afterId, limit).map((r) => {
        const winner = optNum(r, 'winner');
        if (winner === null) throw corrupt('a finished match has no winner');
        return { matchId: str(r, 'id'), mapId: str(r, 'map_id'), finishedAt: num(r, 'finished_ms'), winner };
      });
    },
    historyCount(community: string, namespace: string, settledBefore: number, head: HistoryKey | undefined): number {
      checkHistoryScope(community, namespace);
      checkSettled(settledBefore);
      const [headAt, headId] = checkHistoryKey(head, 'a history head');
      const row = one(READ_SQL.historyCount, community, namespace, settledBefore, headAt, headAt, headAt, headId);
      return row === undefined ? 0 : num(row, 'n');
    },
    rankingResults(community: string, namespace: string, head: HistoryKey | undefined, floor?: number): RankingSourceRow[] {
      checkHistoryScope(community, namespace);
      const [headAt, headId] = checkHistoryKey(head, 'a ranking head');
      const lower = checkFloor(floor);
      return all(READ_SQL.rankingResults, community, namespace, headAt, headAt, headAt, headId, lower, lower).map((r) => ({
        matchId: str(r, 'match_id'),
        finishedAt: num(r, 'finished_ms'),
        playerId: str(r, 'player_id'),
        points: num(r, 'points'),
        correct: num(r, 'correct'),
        scored: num(r, 'scored'),
      }));
    },
    rankingNames(community: string, namespace: string, head: HistoryKey | undefined, floor?: number): RankingNameRow[] {
      checkHistoryScope(community, namespace);
      const [headAt, headId] = checkHistoryKey(head, 'a ranking head');
      const lower = checkFloor(floor);
      return all(READ_SQL.rankingNames, community, namespace, headAt, headAt, headAt, headId, lower, lower).map((r) => ({
        matchId: str(r, 'match_id'),
        finishedAt: num(r, 'finished_ms'),
        playerId: str(r, 'player_id'),
        name: str(r, 'name'),
      }));
    },
    recordsAfter(matchId: string, round: number, limit: number): StoredRecord[] {
      if (!Number.isSafeInteger(round) || round < 0) throw new RangeError('a record keyset is a round of at least 0');
      checkLimit(limit);
      return all(READ_SQL.recordsAfter, matchId, round, limit).map(recordOf);
    },
    hostTokenDigest(matchId: string): string | undefined {
      const row = one(READ_SQL.hostTokenDigest, matchId);
      return row === undefined ? undefined : str(row, 'host_token_digest');
    },
    predictionsOfPhase(matchId: string, kind: PredictionKind, round: number): ScorablePrediction[] {
      if (!PREDICTION_KINDS.includes(kind)) throw new RangeError('not a prediction kind');
      if (!Number.isSafeInteger(round) || round < 0 || (kind === 'winner') !== (round === 0)) throw new RangeError('a winner phase is round 0, any other phase a round of at least 1');
      return all(READ_SQL.predictionsOfPhase, matchId, kind, round).map((r) =>
        kind === 'winner' ? { playerId: str(r, 'player_id'), choice: num(r, 'choice'), winnerCandidates: num(r, 'winner_candidates') } : { playerId: str(r, 'player_id'), choice: num(r, 'choice') },
      );
    },
    putResults(matchId: string, rows: readonly ResultRow[]): void {
      requireTransaction();
      const match = one('SELECT stage, n, victim FROM matches WHERE id = ?', matchId);
      if (match === undefined) throw invalid(`the match ${matchId} does not exist`);
      const n = num(match, 'n');
      const revealed = match.victim !== null;
      const finished = str(match, 'stage') === 'finished';
      for (const r of rows) {
        if (!PREDICTION_KINDS.includes(r.kind)) throw invalid('a result row has a prediction kind');
        if (!Number.isSafeInteger(r.choice) || typeof r.correct !== 'boolean' || !Number.isSafeInteger(r.points) || r.points < 0 || (!r.correct && r.points !== 0)) {
          throw invalid('a result row has a choice, a correct bit and points that are 0 when wrong and never negative');
        }
        if (r.kind === 'winner') {
          if (r.round !== 0) throw invalid('the winner row has round 0');
          if (!finished) throw invalid('the winner is scored only when the match is finished');
        } else {
          if (!Number.isSafeInteger(r.round) || r.round < 1) throw invalid('a result row names a round of at least 1');
          if (r.kind === 'absorber' && r.round > n) throw invalid('an absorber is scored only for an applied round');
          if (r.kind === 'victim' && (r.round > n + 1 || (r.round === n + 1 && !revealed))) throw invalid('a victim is scored only once it is revealed');
        }
        if (one('SELECT 1 AS found FROM results WHERE match_id = ? AND round = ? AND kind = ? AND player_id = ?', matchId, r.round, r.kind, r.playerId) !== undefined) {
          throw invalid('a phase is scored once: the result row already exists');
        }
        run('INSERT INTO results (match_id, round, kind, player_id, choice, correct, points) VALUES (?, ?, ?, ?, ?, ?, ?)', matchId, r.round, r.kind, r.playerId, r.choice, r.correct ? 1 : 0, r.points);
      }
    },
    phaseResultsAfter(matchId: string, kind: 'victim' | 'absorber', round: number, after: string | undefined, limit: number): StoredPhaseResult[] {
      if (kind !== 'victim' && kind !== 'absorber') throw new RangeError('a phase result list is the victim or the absorber phase');
      if (!Number.isSafeInteger(round) || round < 1) throw new RangeError('a phase result list is a round of at least 1');
      if (after !== undefined && typeof after !== 'string') throw new RangeError('not a key of the phase results list');
      checkLimit(limit);
      return all(READ_SQL.phaseResultsAfter, matchId, round, kind, after ?? '', limit).map((r) => ({
        playerId: str(r, 'player_id'),
        choice: num(r, 'choice'),
        correct: num(r, 'correct') === 1,
        points: num(r, 'points'),
      }));
    },
    winnersAfter(matchId: string, kind: 'victim' | 'absorber', round: number, after: string | undefined, limit: number): StoredWinner[] {
      if (kind !== 'victim' && kind !== 'absorber') throw new RangeError('a winners list is the victim or the absorber phase');
      if (!Number.isSafeInteger(round) || round < 1) throw new RangeError('a winners list is a round of at least 1');
      if (after !== undefined && typeof after !== 'string') throw new RangeError('not a key of the winners list');
      checkLimit(limit);
      return all(READ_SQL.winnersAfter, matchId, round, kind, after ?? '', limit).map((r) => ({ playerId: str(r, 'player_id'), name: str(r, 'name') }));
    },
    playerResultsAfter(matchId: string, playerId: string, after: PlayerResultKey | undefined, limit: number): StoredPlayerResult[] {
      if (after !== undefined && (!Number.isSafeInteger(after[0]) || after[0] < 0 || !PREDICTION_KINDS.includes(after[1]))) throw new RangeError('not a key of the player results list');
      checkLimit(limit);
      const [afterRound, afterKind] = after === undefined ? [-1, ''] : after;
      return all(READ_SQL.playerResultsAfter, matchId, playerId, afterRound, afterKind, limit).map((r) => ({
        kind: str(r, 'kind') as PredictionKind,
        round: num(r, 'round'),
        choice: num(r, 'choice'),
        correct: num(r, 'correct') === 1,
        points: num(r, 'points'),
      }));
    },
    playerTotal(matchId: string, playerId: string): number {
      const row = one(READ_SQL.playerTotal, matchId, playerId);
      return row === undefined ? 0 : num(row, 'total');
    },
    leaderboardTotals(matchId: string): PlayerTotals[] {
      return all(READ_SQL.leaderboardTotals, matchId).map((r) => {
        const winner = num(r, 'correct_winner');
        if (winner !== 0 && winner !== 1) throw corrupt('a player has more than one winner result');
        return {
          playerId: str(r, 'player_id'),
          total: num(r, 'total'),
          correctVictims: num(r, 'correct_victims'),
          correctAbsorbers: num(r, 'correct_absorbers'),
          correctWinner: winner,
        };
      });
    },
    appendEvents(matchId: string, events: readonly MatchEvent[]): void {
      requireTransaction();
      let expected = lastSeqOf(matchId) + 1;
      for (const event of events) {
        if (event.seq !== expected) throw invalid(`event number ${event.seq} where ${expected} is next`);
        run('INSERT INTO events (match_id, seq, type, payload_json) VALUES (?, ?, ?, ?)', matchId, event.seq, event.type, JSON.stringify(event));
        expected += 1;
      }
    },
    eventsAfter(matchId: string, seq: number): MatchEvent[] {
      return all('SELECT payload_json FROM events WHERE match_id = ? AND seq > ? ORDER BY seq', matchId, seq).map(eventOf);
    },
    memoGet(scope: MemoScope, requestId: string): StoredMemo | undefined {
      const row = one('SELECT content_digest, reply_json, created_ms FROM memo WHERE scope = ? AND request_id = ?', scopeText(scope), requestId);
      if (row === undefined) return undefined;
      return { contentDigest: str(row, 'content_digest'), reply: JSON.parse(str(row, 'reply_json')) as unknown, createdMs: num(row, 'created_ms') };
    },
    memoPut(scope: MemoScope, requestId: string, entry: StoredMemo): void {
      requireTransaction();
      run(
        `INSERT INTO memo (scope, request_id, content_digest, reply_json, created_ms) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (scope, request_id) DO UPDATE SET content_digest = excluded.content_digest, reply_json = excluded.reply_json, created_ms = excluded.created_ms`,
        scopeText(scope), requestId, entry.contentDigest, JSON.stringify(entry.reply), entry.createdMs,
      );
    },
    memoPurge(now: number): number {
      requireTransaction();
      const result = guard(() => db.prepare('DELETE FROM memo WHERE ? - created_ms > ?').run(now, MEMO_RETENTION_MS));
      return Number(result.changes);
    },
    memoOldest(): number | undefined {
      const row = one('SELECT MIN(created_ms) AS oldest FROM memo');
      return row === undefined || row.oldest === null ? undefined : num(row, 'oldest');
    },
    async snapshot(destination: string, aborted: () => boolean = () => false): Promise<void> {
      if (closed || copying) throw new StoreError('store-failure', 'the database cannot be copied now');
      copying = true;
      const stop = (): boolean => closed || aborted();
      try {
        for (let attempt = 1; ; attempt++) {
          if (stop()) throw new StoreError('store-failure', 'the copy was stopped');
          try {
            await backup(db, destination, {
              rate: SNAPSHOT_PAGES,
              // The only place a running copy can be stopped: a throw here rejects it.
              progress: () => {
                if (stop()) throw new StoreError('store-failure', 'the copy was stopped');
              },
            });
            return;
          } catch (error) {
            // Transactions are synchronous, so none is open when this runs: the next attempt starts outside one.
            if (attempt >= SNAPSHOT_ATTEMPTS || !metWriter(error)) throw classifyStoreError(error);
          }
        }
      } finally {
        copying = false;
        // Closed while copying: the connection was kept until no step could still use it.
        if (closed) closeQuietly(db);
      }
    },
    close(): void {
      if (closed) return;
      closed = true;
      if (!copying) closeQuietly(db);
    },
  };
};
