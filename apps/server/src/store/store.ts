// The storage interface (spec 008, FR-291, FR-293, plan 17.1). Everything the lifecycle service needs from storage
// goes through this interface, so a change in `node:sqlite` touches `sqlite.ts` only. Reads run anywhere; every
// write runs inside `transaction` (a write outside one throws). No operation takes or returns an absorber outside a
// record of an applied round, a pending state or a credential text (PD11, PD12).
import type { MatchEvent, MatchSummary, PredictionKind, PublicState } from '@mbrg/protocol';
import type { HistoryKey, HistoryMatch } from '../core/history';
import type { RankingNameRow, RankingSourceRow } from '../core/ranking';
import type { MemoScope } from '../core/memo';
import type { MatchTotal, ProfileMatchRow } from '../core/profile';
import type { StoredPrediction } from '../core/predictions';
import type { PlayerTotals, ResultRow, ScorablePrediction } from '../core/scoring';
import type { CoreMatch, StepRow } from '../core/view';

// The ranking source rows live with the pure core that folds them (spec 025), as the history keys do (spec 024).
export type { RankingNameRow, RankingSourceRow } from '../core/ranking';

/**
 * Why a store could not be opened or used. `store-failure` and `database-locked` are storage failures (the service replies
 * `unavailable` and retries a clock step, FR-292); `invalid-write` (a refused write, a constraint violation, a misuse or
 * a logic error of SQLite) and `unknown-schema-version` are not.
 */
export type StoreErrorCode = 'unknown-schema-version' | 'database-locked' | 'store-failure' | 'invalid-write';

/** What a StoreError keeps of the error it classifies (NFR-54: for the log of T9, never stored or sent). */
export interface StoreErrorDetails {
  /** The original error (a native SQLite error). Not an enumerable field: serialising the StoreError leaves it out. */
  readonly cause?: unknown;
  /** The SQLite result code (`errcode`, extended codes included), when the platform attaches it. */
  readonly sqliteCode?: number;
  /** The generic text of that result code (`errstr`, no value), when the platform attaches it. */
  readonly sqliteText?: string;
}

export class StoreError extends Error {
  readonly code: StoreErrorCode;
  readonly sqliteCode?: number;
  readonly sqliteText?: string;
  /**
   * The message never quotes the native message (it may hold values, NFR-54); the native error is the cause.
   */
  constructor(code: StoreErrorCode, message: string, details: StoreErrorDetails = {}) {
    super(message, 'cause' in details ? { cause: details.cause } : undefined);
    this.name = 'StoreError';
    this.code = code;
    if (details.sqliteCode !== undefined) this.sqliteCode = details.sqliteCode;
    if (details.sqliteText !== undefined) this.sqliteText = details.sqliteText;
  }
}

/**
 * A second player with a name key a match already holds (spec 011 FR-377, plan section 3). It is an `invalid-write` for the
 * classification of storage failures (a constraint violation is not a storage failure), and a type of its own so the service
 * can answer `name-taken` and nothing else. The message carries no name and no key.
 */
export class NameTakenError extends StoreError {
  constructor(details: StoreErrorDetails = {}) {
    super('invalid-write', 'the name key is already taken in this match', details);
    this.name = 'NameTakenError';
  }
}

/** The settings of the open database, read back from the connection (plan PD9). */
export interface StoreSettings {
  readonly journalMode: string;
  readonly synchronous: 'off' | 'normal' | 'full' | 'extra';
  readonly foreignKeys: boolean;
  readonly lockingMode: string;
  readonly userVersion: number;
}

/** A match as stored: the core view, the plain secret (D14, 32 bytes) and the digest of the host token (PD12). */
export interface StoredMatch {
  readonly match: CoreMatch;
  readonly secret: Uint8Array;
  readonly hostTokenDigest: string;
}

/** A step row (FR-293) with the sequence numbers of its events (D16). */
export interface StoredStep extends StepRow {
  readonly firstSeq: number;
  readonly lastSeq: number;
}

export interface StoredState {
  readonly state: PublicState;
  readonly stateDigest: string;
}

/** The record of an APPLIED round: the only place an absorber is stored (PD11). */
export interface StoredRecord {
  readonly round: number;
  readonly eliminated: number;
  readonly absorber: number;
  readonly transferred: readonly number[];
}

/** A stored prediction of a namespace's player, with the local part of its player id (FR-270, C3). */
export interface NamespacePrediction {
  readonly localId: string;
  readonly prediction: StoredPrediction;
}

/** The keyset of the match list (FR-279 (b)): creation instant, then match id. */
export type MatchListKey = readonly [createdAt: number, matchId: string];
/** The keyset of the own predictions (FR-279 (b)): local player id, round (0 for the winner), kind. */
export type PredictionKey = readonly [localId: string, round: number, kind: PredictionKind];

/** The keyset of a player's results (plan 20.7): round (0 for the winner), then kind in text order. */
export type PlayerResultKey = readonly [round: number, kind: PredictionKind];

/** One stored result of a phase as the phase results list it: the player id as stored, the choice, the correct bit and the points. */
export interface StoredPhaseResult {
  readonly playerId: string;
  readonly choice: number;
  readonly correct: boolean;
  readonly points: number;
}

/** One player who guessed a scored phase right, as the winners list it: the player id and the name it joined with. */
export interface StoredWinner {
  readonly playerId: string;
  readonly name: string;
}

/** One stored result of one player: the winner has round 0. */
export interface StoredPlayerResult {
  readonly kind: PredictionKind;
  readonly round: number;
  readonly choice: number;
  readonly correct: boolean;
  readonly points: number;
}

/** A memo entry: the digest of the canonical content, the reply as given and the first-use instant (FR-282, PD12). */
export interface StoredMemo {
  readonly contentDigest: string;
  readonly reply: unknown;
  readonly createdMs: number;
}

/** The lobby row of a match created through the public path (spec 011 plan section 3). */
export interface StoredLobby {
  readonly matchId: string;
  /** 1 in the table: a public lobby counts in the caps. */
  readonly public: boolean;
  /** The instant the lobby expires if it is not started (`created + the expiry setting`). */
  readonly expiresMs: number;
  readonly startedMs: number | null;
  readonly expiredMs: number | null;
}

/** A player as the store reads it back: no token digest and no name key leave the store (spec 011 FR-378, FR-382). */
export interface StoredPlayer {
  /** `player:<local id>`. */
  readonly playerId: string;
  /** The name as shown (trimmed, NFC). */
  readonly name: string;
  /** The sequence number of the `player-joined` event: the join order and the key of the players list. */
  readonly joinedSeq: number;
  readonly joinedMs: number;
}

/**
 * A player to store. There is no token here: the token is hashed by the service and only `tokenDigest` (64 lowercase
 * hexadecimal characters) is written. `nameKey` is the folded name of protocol `nameKey`, unique in the match.
 */
export interface NewPlayer {
  readonly matchId: string;
  readonly playerId: string;
  readonly name: string;
  readonly nameKey: string;
  readonly tokenDigest: string;
  readonly joinedSeq: number;
  readonly joinedMs: number;
}

/** What a Discord sign-in tells the server about a user, and nothing more (spec 048 definitions: Account). */
export interface AccountProfile {
  /** The Discord user id: 17 to 20 digits. */
  readonly discordId: string;
  /** The display name as shown (cleaned like a join name, 1 to 24 code points). */
  readonly name: string;
  /** The Discord avatar hash, or null. */
  readonly avatar: string | null;
}

export interface StoredAccount extends AccountProfile {
  readonly createdMs: number;
  /** The instant of the latest sign-in. */
  readonly lastMs: number;
}

/** A live session with the account it belongs to, as the session stage reads it. */
export interface StoredSession {
  /** The digest the row was found by (the service compares it again in constant time). */
  readonly tokenDigest: string;
  readonly discordId: string;
  readonly name: string;
  readonly avatar: string | null;
  readonly expiresMs: number;
}

/** A pending sign-in to store: the state and the browser are digests, the verifier is the PKCE secret of these 10 minutes. */
export interface NewPending {
  readonly stateDigest: string;
  readonly browserDigest: string;
  readonly verifier: string;
  readonly returnTo: string;
  readonly expiresMs: number;
}

export type StoredPending = Omit<NewPending, 'stateDigest'>;

/**
 * What the profile of a player is computed from (spec 049 FR-854): the player's aggregate over each counted match (finished, at
 * least one result row) in history order, and the final total of every scored player of those matches.
 */
export interface ProfileSource {
  readonly matches: readonly ProfileMatchRow[];
  readonly totals: readonly MatchTotal[];
}

/** A private map (spec 052 plan "Schema v8"): the owner is null once the account is deleted; a deleted map keeps `deletedMs`. */
export interface StoredUserMap {
  /** `u-` and 26 characters of a-z 0-9. */
  readonly id: string;
  readonly owner: string | null;
  readonly activeVersion: string | null;
  readonly pendingVersion: string | null;
  readonly createdMs: number;
  readonly updatedMs: number;
  readonly deletedMs: number | null;
}

/** One immutable committed version of a private map. `number` grows by one per map, from 1. */
export interface StoredMapVersion {
  /** `v-` and 26 characters of a-z 0-9. */
  readonly id: string;
  readonly mapId: string;
  readonly number: number;
  readonly name: string;
  /** The map digest (64 lowercase hexadecimal characters) of the three files. */
  readonly digest: string;
  /** Bytes the version holds on the volume. */
  readonly bytes: number;
  readonly territories: number;
  readonly factions: number;
  readonly flagsSha256: string | null;
  readonly provenanceJson: string | null;
  readonly createdMs: number;
}

/** An expired lobby is kept this long after its expiry, then purged with its match (FR-282 retention, 24 h). */
export const LOBBY_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface Store {
  /** The settings in force on this connection. */
  settings(): StoreSettings;
  /** The tables of the schema, as the database reports them. */
  tables(): string[];
  /**
   * Runs `fn` inside one write transaction (BEGIN IMMEDIATE ... COMMIT): a throw rolls everything back and is
   * rethrown. Transactions never nest. Plan PD10.
   */
  transaction<T>(fn: () => T): T;
  /**
   * Stores a new match (FR-293): its row and the state at N. The secret is 32 bytes; the host token arrives as a digest.
   * A match id that exists is refused (`invalid-write`).
   */
  insertMatch(row: StoredMatch): void;
  /**
   * Updates the mutable columns of a match (stage, N, anchors, last step instant, victim, winner, halt reason) and
   * stores the state at N when it is new. Timing, map, commitment, creation instant and T never change (FR-235); N
   * never decreases.
   */
  updateMatch(match: CoreMatch): void;
  /** The match with its secret, or undefined. `lastSeq` is the highest event number stored (0 with no event). */
  getMatch(matchId: string): StoredMatch | undefined;
  /** Matches in `phase-1`, `phase-2` or `locked` (FR-232): halted and finished ones do not count. */
  runningCount(): number;
  /** The ids of the running matches (the stages counted by `runningCount`), oldest first: what a tick walks. */
  runningMatchIds(): string[];
  /**
   * Stores the lobby row of a match that exists (insert the match first, in the same transaction). A second row for a
   * match, a missing match or an expiry that is not a non-negative whole number is refused (`invalid-write`).
   */
  insertLobby(lobby: { readonly matchId: string; readonly public: boolean; readonly expiresMs: number }): void;
  /**
   * Stores the owning namespace of a client-only match (spec 018 FR-491), in the creation transaction right after `insertMatch`.
   * A missing match, a second row for a match, an empty namespace or a call outside a transaction is refused (`invalid-write`).
   * There is no method that changes or removes it: the policy lives and dies with its match (`purgeExpired`, FR-494).
   */
  insertClientMatch(matchId: string, namespace: string): void;
  /**
   * Stores the community key of a match (spec 024 FR-545, FR-547): inside a transaction, after the match, once. A key that is not
   * 64 lowercase hexadecimal characters, a missing match or a second row is `invalid-write`. There is no read of it here (the
   * history read of a later task is the only one) and no method that changes or removes it: the row lives and dies with its
   * match (`purgeExpired`).
   */
  insertCommunity(matchId: string, community: string): void;
  /**
   * Creates the account of a Discord user at `nowMs`, or updates its name, avatar and last-sign-in instant (the creation instant
   * stays), inside a transaction (spec 048 FR-820). A malformed profile or instant, or a call outside a transaction, is `invalid-write`.
   */
  putAccount(profile: AccountProfile, nowMs: number): void;
  /** The account of a Discord id, or undefined; an id that is not 17 to 20 digits is a RangeError. */
  getAccount(discordId: string): StoredAccount | undefined;
  /**
   * The avatar hashes of the accounts among `discordIds` (17 to 20 digits each, else a RangeError) that exist and have one, by Discord
   * id (spec 049 FR-844..FR-846, NFR-239): ONE statement for up to 1,000 distinct ids, never one per id. An id with no account, or an
   * account without an avatar, is left out. Reads `accounts` only: nothing is cached, so an updated or deleted account shows at once.
   */
  accountAvatars(discordIds: readonly string[]): ReadonlyMap<string, string>;
  /**
   * The display names of the accounts among `discordIds` (17 to 20 digits each, else a RangeError) that exist, by Discord id: the
   * community ranking's fallback name for a web-signed-in player a bot match has no client name for. Same shape as `accountAvatars`: ONE
   * statement for up to 1,000 distinct ids, reads `accounts` only, nothing cached, so a renamed or deleted account shows at once.
   */
  accountNames(discordIds: readonly string[]): ReadonlyMap<string, string>;
  /**
   * The profile data of one player id (`discord:<snowflake>`, else a RangeError; spec 049 FR-854, NFR-238, NFR-239): TWO statements
   * through `results_by_player`, over matches whose stage is `finished` only. Reads match id, map id, finish instant and result rows,
   * never records, predictions, states, events or the secret.
   */
  playerProfileData(playerId: string): ProfileSource;
  /**
   * Deletes an account and, in the same statement, every one of its sessions (FR-827); says whether the account existed. No match
   * table refers to an account: the matches played as `discord:<id>` stay. A write: inside a transaction.
   */
  deleteAccount(discordId: string): boolean;
  /** Inserts a private map with no version yet. A write. An existing id, a bad id or a missing owner account is `invalid-write`. */
  insertUserMap(map: { readonly id: string; readonly owner: string; readonly createdMs: number }): void;
  /** The private map with this id (deleted ones too), or undefined. */
  userMap(mapId: string): StoredUserMap | undefined;
  /** The live (not deleted) maps of an owner, most recently changed first (then by id). One statement, through `user_maps_by_owner`. */
  userMapsOf(owner: string): StoredUserMap[];
  /** How many live maps an owner has. */
  userMapCount(owner: string): number;
  /**
   * Inserts a version of a map. Its number must be exactly one above the highest stored for that map (1 for the first): the
   * versions of a map are monotonic and never rewritten. A write.
   */
  insertMapVersion(version: StoredMapVersion): void;
  /** The version with this id, or undefined. */
  mapVersion(versionId: string): StoredMapVersion | undefined;
  /** The versions of a map, by number. */
  mapVersions(mapId: string): StoredMapVersion[];
  /** The highest version number stored for a map (0 with none). */
  lastVersionNumber(mapId: string): number;
  /** Sets the active and pending version pointers of a map (each null or a version of that map) and its change instant. A write. */
  setMapPointers(mapId: string, active: string | null, pending: string | null, updatedMs: number): void;
  /** How many matches in an open lobby or in progress are bound to a version of this map (FR-973). */
  userMapRunning(mapId: string): number;
  /** The live maps that hold a pending edit, in id order. */
  pendingUserMaps(): string[];
  /**
   * Promotes the pending edit of a live map when no match on it is in lobby or running (FR-973.6, .7); says whether it did.
   * Called inside the transaction of every write that ends a match, at start and nowhere else. A write.
   */
  settleUserMap(mapId: string, nowMs: number): boolean;
  /** Marks a map deleted (hidden from its owner, no new match) and clears its pointers' pending side. A write; false when unknown or already deleted. */
  markMapDeleted(mapId: string, nowMs: number): boolean;
  /**
   * Binds a match to the version of a private map it plays (FR-976), in the transaction that inserts the match. A match that
   * does not exist or is already bound, and a version that does not exist, are `invalid-write`. A write.
   */
  bindMatchVersion(matchId: string, versionId: string): void;
  /** The version a match is bound to, or undefined (a match on a predefined map). */
  matchVersion(matchId: string): StoredMapVersion | undefined;
  /** Deletes a version row nothing refers to (no match, no pointer). A write; a referenced version is `invalid-write`. */
  deleteMapVersion(versionId: string): boolean;
  /** Deletes a map row that has no version row left. A write; false when it still has versions or is unknown. */
  deleteUserMap(mapId: string): boolean;
  /** Version rows that no map pointer and no match refers to, oldest first: what the sweep may delete (their folders go with them). */
  unreferencedVersions(): StoredMapVersion[];
  /** Maps deleted by their owner that have no version row left: the sweep may delete them. */
  deletedMapsWithoutVersions(): string[];
  /** Live maps whose account was deleted (owner NULL): nobody can list or open them, so the sweep deletes them like a deleted map. */
  orphanUserMaps(): string[];
  /** Bytes of the active and pending versions of the live maps of an owner (what the account quota counts, FR-965). */
  ownerVersionBytes(owner: string): number;
  /** Bytes of every stored version row, referenced by a match or not (what the global cap counts, FR-965). */
  allVersionBytes(): number;
  /** Records an accepted upload of an owner (the daily quota counts it, FR-966). A write. */
  insertUpload(owner: string, acceptedMs: number): void;
  /** Accepted uploads of an owner at or after `sinceMs`. */
  uploadsSince(owner: string, sinceMs: number): number;
  /** Deletes the upload rows older than `beforeMs` and returns how many. A write. */
  purgeUploadsBefore(beforeMs: number): number;
  /**
   * Stores a session as the digest of its token (NFR-231) for an account that exists. A malformed digest, id or expiry, a missing
   * account, a digest already stored or a call outside a transaction is `invalid-write`.
   */
  insertSession(tokenDigest: string, discordId: string, expiresMs: number): void;
  /**
   * The session with this token digest and its account, only while it is live (`expiresMs > nowMs`): one read through the primary
   * key (NFR-232). A value that is not a digest is a RangeError. An expired, revoked or unknown session is undefined.
   */
  sessionByDigest(tokenDigest: string, nowMs: number): StoredSession | undefined;
  /** Removes one session (sign-out, FR-826, or the old session of FR-822) and says whether it existed. A write. */
  revokeSession(tokenDigest: string): boolean;
  /** Stores a pending sign-in (FR-819); a malformed field, a state already pending or a call outside a transaction is `invalid-write`. */
  insertPending(pending: NewPending): void;
  /**
   * Takes a pending sign-in: one statement removes the row and returns it, so a state is used once (FR-821); an expired one
   * (`expiresMs <= nowMs`) is removed and read as nothing. A value that is not a digest is a RangeError. A write.
   */
  takePending(stateDigest: string, nowMs: number): StoredPending | undefined;
  /** Deletes the sessions and pending sign-ins with `expiresMs <= nowMs` (NFR-233) and counts them; accounts are never purged by time. A write. */
  purgeAuth(nowMs: number): { readonly sessions: number; readonly pendings: number };
  /** The earliest expiry of a stored session or pending sign-in, or undefined with none: where the purge is armed. */
  authOldestExpiryMs(): number | undefined;
  /** The owning namespace of a client-only match, or undefined for an open match (also every match of a file written before version 3). */
  getClientNamespace(matchId: string): string | undefined;
  /**
   * Stores the display name of a client player of a match (spec 022 FR-531), in the transaction of the accepted prediction: a second
   * call for the same player replaces the name (the latest accepted name wins, FR-539). A missing match, a joined player id
   * (`player:`), a malformed id, an empty name, one of more than 24 code points or a call outside a transaction is refused
   * (`invalid-write`). There is no uniqueness of names (FR-532). The row is deleted only with its match (`purgeExpired`).
   */
  putClientName(matchId: string, playerId: string, name: string): void;
  /**
   * The display names of client players, by player id, only for those that have a result row in the match (spec 022 FR-535: the
   * name is visible only where the id already is, so a player who predicted and is not scored yet is never named). A name stored
   * in another match, or for an id that was not asked, is never returned.
   */
  clientNames(matchId: string, ids: readonly string[]): ReadonlyMap<string, string>;
  /** The lobby row of a match, or undefined (an operator match has none). */
  getLobby(matchId: string): StoredLobby | undefined;
  /**
   * Marks a lobby started at `nowMs`. A match with no lobby row, a lobby already started or already expired, or an instant
   * that is not a non-negative whole number is refused (`invalid-write`): a lobby is marked once. The caller changes the
   * match row and appends the event in the same transaction.
   */
  markStarted(matchId: string, nowMs: number): void;
  /** Marks a lobby expired at `nowMs`; refused exactly as `markStarted` is. */
  markExpired(matchId: string, nowMs: number): void;
  /** Public lobbies neither started nor expired: what the open-lobby cap counts. */
  openLobbyCount(): number;
  /** Public matches with a lobby row whose match is in `phase-1`, `phase-2` or `locked`. Operator matches are not counted. */
  publicRunningCount(): number;
  /** The ids of the lobbies (public or not) with `expires_ms <= now` that are neither started nor expired, in id order. */
  lobbiesExpiringBefore(now: number): string[];
  /** The ids of the lobbies neither started nor expired, in id order: what `start()` re-arms. */
  lobbyIds(): string[];
  /**
   * Deletes the lobbies expired for more than the retention at `now` (`now - expired_ms > LOBBY_RETENTION_MS`) with their
   * match, events, states, records, steps, predictions, results and players, and returns how many lobbies. Started and open
   * lobbies, operator matches and the memo are never touched.
   */
  purgeExpired(now: number): number;
  /** The expiry instant of the oldest expired lobby still stored (where its removal is armed), or undefined with none. */
  oldestExpiredMs(): number | undefined;
  /**
   * Stores a player of a match that exists (insert it first, in the same transaction as the `player-joined` event). Refused
   * as `invalid-write`: a digest that is not 64 lowercase hexadecimal characters, a player id outside the `player:` namespace,
   * an empty name or key, a join order that is not a whole number from 1 or an instant that is not a non-negative whole
   * number, a missing match, a player id or join order the match already holds. A name key the match already holds is a
   * `NameTakenError` (an `invalid-write`), raised by the unique index of the table.
   */
  insertPlayer(player: NewPlayer): void;
  /** The number of players of a match (0 with none or for an unknown match). */
  playerCount(matchId: string): number;
  /** Whether a player of the match already holds this name key (the service checks it before it draws; the unique index still decides a race). */
  nameKeyTaken(matchId: string, nameKey: string): boolean;
  /**
   * The player of a match whose token has this digest, or undefined: looked up by the index on the digest and always scoped
   * to the match. A value that is not a digest is a RangeError.
   */
  playerByTokenDigest(matchId: string, tokenDigest: string): StoredPlayer | undefined;
  /** The player of a match with this id, or undefined (the id is `player:<local id>` or `discord:<snowflake>`). */
  playerById(matchId: string, playerId: string): StoredPlayer | undefined;
  /**
   * Replaces the token digest of a player the match holds (spec 048 FR-830: the previous token stops working). A digest that is
   * not 64 lowercase hexadecimal characters, a player the match does not hold or a call outside a transaction is `invalid-write`.
   */
  setPlayerToken(matchId: string, playerId: string, tokenDigest: string): void;
  /**
   * The players of a match with a join order above `after` (exclusive; from the start when absent), at most `limit`, in
   * join order. A page asks `limit + 1` to know whether another follows.
   */
  playersAfter(matchId: string, after: number | undefined, limit: number): StoredPlayer[];
  /** The names of the joined players of a match among `ids` (an id that is not a player of this match is left out). */
  playerNames(matchId: string, ids: readonly string[]): ReadonlyMap<string, string>;
  /** The state at an applied round, or undefined. */
  getState(matchId: string, round: number): StoredState | undefined;
  /** Stores the record of an applied round (1 <= round <= N): any other round is refused (FR-255, FR-256). */
  putRecord(matchId: string, record: StoredRecord): void;
  /** The records 1..N in round order. */
  records(matchId: string): StoredRecord[];
  /**
   * The match list after `after` (exclusive; from the start when absent), at most `limit` summaries ordered by creation
   * instant then match id (code unit order). Selects the summary columns only: no secret, host-token digest or owners.
   */
  listMatches(after: MatchListKey | undefined, limit: number): MatchSummary[];
  /**
   * The history of a community (spec 024 FR-549): the matches whose stored community is `community` (64 lowercase hexadecimal
   * characters), whose client namespace is `namespace` and whose stage is `finished` (any other stage never) and whose finish instant is below `settledBefore` (spec 024 FR-549: the service passes the clock minus `TOLERANCE_MS`, so a match that finishes after a read never sorts behind a head taken by it), in history order
   * (finish instant descending, then match id ascending by code unit), strictly after `after` when given and no newer than
   * `head` when given, at most `limit` (1 to 501: a page of at most 500 plus one look-ahead row). The finish instant is the match's `last_step_ms`: no step follows the last
   * application. Selects the match id, the map id, that instant and the winner only. The one read of the community storage.
   */
  historyAfter(community: string, namespace: string, settledBefore: number, head: HistoryKey | undefined, after: HistoryKey | undefined, limit: number): HistoryMatch[];
  /** How many matches `historyAfter` would list with no `after` and no limit: the snapshot total of a walk (FR-549). */
  historyCount(community: string, namespace: string, settledBefore: number, head: HistoryKey | undefined): number;
  /**
   * The ranking source rows of a community (spec 025 FR-564): one aggregate per (match, player) of the same matches
   * `historyAfter` reads (finished, of the key and the namespace, no newer than `head`), with the match id, the finish
   * instant, the player id, the summed points, the correct rows and the scored rows, in history order. ONE statement,
   * no page limit: the whole snapshot of the community, whatever the stored matches (NFR-125). The optional `floor` (spec 027,
   * the lower instant of a ranking period, any whole number) keeps only the matches finished at or after it: one at the floor
   * is in, one 1 ms before is out; none reads every counted match, as before. It adds no statement and no scan (NFR-130).
   */
  rankingResults(community: string, namespace: string, head: HistoryKey | undefined, floor?: number): RankingSourceRow[];
  /**
   * Every name the counted matches of the same scope stored (spec 025 FR-563, the shown-name rule's source): the match
   * id, the finish instant, the player id and the name, in history order. Names of matches in any other stage are never
   * read (NFR-123). ONE statement, no page limit (NFR-125). The optional `floor` is the one of `rankingResults`: a name stored
   * only in a match before it is never read.
   */
  rankingNames(community: string, namespace: string, head: HistoryKey | undefined, floor?: number): RankingNameRow[];
  /** The records of the rounds above `round`, in round order, at most `limit` (FR-279). */
  recordsAfter(matchId: string, round: number, limit: number): StoredRecord[];
  /**
   * The stored predictions of every player id `<namespace>:<local id>` of a match (only `localId` when given), after
   * `after` (exclusive), at most `limit`, ordered by local id, round (0 for the winner), kind (FR-270, FR-279, C3). The
   * namespace is matched exactly, never as a pattern; a namespace or local id outside its character set is a RangeError.
   */
  predictionsInNamespace(matchId: string, namespace: string, after: PredictionKey | undefined, limit: number, localId?: string): NamespacePrediction[];
  /** The stored digest of a match's host token, or undefined for an unknown match (FR-300, PD16). */
  hostTokenDigest(matchId: string): string | undefined;
  /** Stores a step row (FR-240, FR-293); two rows of one transaction keep their insertion order. */
  putStep(matchId: string, step: StoredStep): void;
  /** The step rows in the order they were stored. */
  steps(matchId: string): StoredStep[];
  /** Upserts the prediction of (match, player, kind, round) with the given version (FR-267); round 0 is the winner. */
  putPrediction(matchId: string, playerId: string, prediction: StoredPrediction): void;
  /** The stored predictions of one player id in one match, by kind then round (FR-270). */
  predictionsOf(matchId: string, playerId: string): StoredPrediction[];
  /**
   * Every stored prediction of one phase of a match, ordered by player id (code unit order): the victim or absorber
   * predictions of `round`, or the winner predictions (`round` 0), each with its stored candidate count (FR-267, M4 scoring).
   * Read inside the decision's transaction, so the set is the one stored before the cutoff and the closing step (FR-295).
   */
  predictionsOfPhase(matchId: string, kind: PredictionKind, round: number): ScorablePrediction[];
  /**
   * Stores the result rows of one scored phase (FR-271 to FR-273; plan 20.5). Read in the same transaction after
   * `updateMatch`, so the refusals (`invalid-write`) judge the match as the decision leaves it: an absorber row of a round
   * above N, a victim row of a round above N + 1 (or of N + 1 while the match row holds no victim), a winner row unless the
   * stage is `finished` (and then round 0 only), a row whose points do not fit its `correct` bit, and a second row with the
   * same (round, kind, player): a phase is scored once. Defence in depth for FR-256 and FR-270: a premature `correct` bit
   * would reveal an outcome.
   */
  putResults(matchId: string, rows: readonly ResultRow[]): void;
  /**
   * The result rows of one scored phase (`victim` for phase 1, `absorber` for phase 2) of `round`, after the player id
   * `after` (exclusive; from the start when absent), at most `limit`, ordered by player id (code unit order; M4' reads,
   * phase results). Rows exist only for scored phases (the refusals of `putResults`), so nothing unscored can be listed.
   */
  phaseResultsAfter(matchId: string, kind: 'victim' | 'absorber', round: number, after: string | undefined, limit: number): StoredPhaseResult[];
  /**
   * The players who guessed right in one scored phase (spec 011 FR-386): rows with `correct = 1` of `kind` (`victim` for
   * phase 1, `absorber` for phase 2) of `round`, joined to `players` by (match, player id), so only players who joined by name
   * appear, after the player id `after` (exclusive), at most `limit`, ordered by player id. Selects nothing else of a row: no
   * choice, no points, no wrong guess.
   */
  winnersAfter(matchId: string, kind: 'victim' | 'absorber', round: number, after: string | undefined, limit: number): StoredWinner[];
  /**
   * The result rows of one player id (as stored, namespace included) after the key `after` (exclusive), at most `limit`,
   * ordered by round (0 for the winner) then kind.
   */
  playerResultsAfter(matchId: string, playerId: string, after: PlayerResultKey | undefined, limit: number): StoredPlayerResult[];
  /** The sum of every stored result of one player id in a match (0 with none): the `total` of the player results. */
  playerTotal(matchId: string, playerId: string): number;
  /** One aggregate per player id with at least one result row: total and correct counts per kind, in no promised order. */
  leaderboardTotals(matchId: string): PlayerTotals[];
  /** Appends events: the first number is the stored last number + 1 and the rest follow without a gap (FR-289). */
  appendEvents(matchId: string, events: readonly MatchEvent[]): void;
  /** The events with a number above `seq`, in order. */
  eventsAfter(matchId: string, seq: number): MatchEvent[];
  /** The memo entry of a scope and request id, or undefined. The scope holds a credential digest only (FR-300). */
  memoGet(scope: MemoScope, requestId: string): StoredMemo | undefined;
  /** Stores or replaces a memo entry. */
  memoPut(scope: MemoScope, requestId: string, entry: StoredMemo): void;
  /** Deletes the entries older than the 24 h retention at `now` (FR-282 (e)) and returns how many. */
  memoPurge(now: number): number;
  /** The first-use instant of the oldest memo entry, or undefined with none: where the purge timer is armed (FR-238). */
  memoOldest(): number | undefined;
  /**
   * Copies the database to the new file `destination` while the server goes on reading and writing it (the online backup of
   * SQLite on this very connection, in steps off the main thread). What is committed while it runs is in the copy or comes
   * after its end; nothing half-written is in it. `aborted` is read between steps. Rejects with a `StoreError` when it is
   * stopped, when the storage fails, when the store is closed or while another copy runs.
   */
  snapshot(destination: string, aborted?: () => boolean): Promise<void>;
  /**
   * Releases the connection and the exclusive lock. While a copy runs, the copy is stopped and the release happens as soon as
   * its current step ends (closing under a running step is not safe in Node).
   */
  close(): void;
}
