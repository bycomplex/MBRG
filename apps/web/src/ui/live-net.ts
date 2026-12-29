// The network of the live viewer (D30): the ONLY module besides `ui/load.ts` that calls `fetch`. It reads the public data,
// states, records and the map files, and the event stream (FR-307 transport, FR-289 (d) transport, FR-308). Every request is a
// credential-free GET (`credentials: 'omit'`, no Authorization): a cross-origin read is a simple request answered `*`. The
// stream reconnection adds only `Last-Event-ID`. Failures are classified for the retry policy of `core/live-retry.ts`.
// The player interface calls (`createPlayNet`, spec 013) are the commands (create, join, start, predict) and the reads of the player screens.
// Only the account calls and the signed-in join (spec 048) send credentials (`credentials: 'include'`, the session cookie); the page and the server share one origin.
import {
  MAP_FILE_NAMES,
  MAP_NAMES_FILE,
  encodeUpload,
  isLocalId,
  isPlayerId,
  isUserMapId,
  mapDigestBytes,
  readErrorReply,
  readJoinReply,
  readMe,
  isCredentialText,
  readLeaderboardPage,
  readMatchMap,
  readOwnMap,
  readOwnMapList,
  readOwnPredictionsPage,
  readPhaseWinnersPage,
  readPlayerResultsPage,
  readPlayersPage,
  readPredictionReply,
  readProfile,
  readPublicConfig,
  readPublicMatch,
  readRecordReply,
  readStateReply,
  type CreationBody,
  type CreationReply,
  type Decoded,
  type JoinBody,
  type JoinReply,
  type LeaderboardRow,
  type Me,
  type MapFileName,
  type OwnMap,
  type OwnPrediction,
  type Page,
  type PhaseWinner,
  type PhaseWinnersPage,
  type PlayerListItem,
  type PlayerResult,
  type PlayerResultsPage,
  type PredictionReply,
  type ProfileReply,
  type PublicConfig,
  type PublicMatch,
  type RecordReply,
  type StateReply,
  type SubmissionBody,
  type UploadFile,
} from '@mbrg/protocol';
import { FLAG_ATLAS_MAX_BYTES, MAP_SOURCES, checkFlagAtlasHeader, mapSourceIdOf, type FlagsDescriptor } from '@mbrg/shared';
import { parseMapCounts, type MapCounts } from '../core/map-catalog';
import devNamesEnUrl from '../../../../maps/dev/names-en.json?url';
import { readCreation, type OwnCreationBody } from '../core/play-forms';
import type { MapSource } from '../core/map-source';
import { classifyReply, retryAfterMs } from '../core/live-retry';
import { createSseParser } from '../core/live-sse';
import { digestAvailable, sha256Hex } from './web-crypto';

/** The part of `fetch` the transport uses. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The digest functions; the platform ones by default. */
export interface DigestApi {
  available(): boolean;
  sha256Hex(bytes: Uint8Array): Promise<string>;
}

export interface LiveNetDeps {
  /** The server origin, for example `http://127.0.0.1:8787` (a trailing slash is dropped). */
  readonly base: string;
  readonly fetch: FetchLike;
  readonly digest?: DigestApi;
}

/** A request that failed: retry by the schedule (with the server's `Retry-After` when it sent one) or the match does not exist. */
export interface NetFailure {
  readonly ok: false;
  readonly outcome: 'retry' | 'unknown-match';
  readonly retryAfterMs?: number;
}

/** The scene cannot go on: no digest function (insecure origin) or the map files are not the ones the match announced. */
export interface NetFatal {
  readonly ok: false;
  readonly outcome: 'fatal';
  readonly fatal: 'insecure-origin' | 'digest-mismatch';
}

export type NetRead<T> = { readonly ok: true; readonly value: T } | NetFailure;
export type MapFiles = Readonly<Record<MapFileName, Uint8Array>>;

/** What the caller gets for one stream: it never opened, it ended or failed after opening, or the caller aborted it. */
export type StreamEnd = { readonly type: 'failed'; readonly failure: NetFailure } | { readonly type: 'dropped' } | { readonly type: 'aborted' };

export interface StreamHandlers {
  /** The reply was 200: the stream is open. */
  opened(): void;
  /** A chunk of bytes arrived (a heartbeat counts). */
  bytes(): void;
  /** One frame arrived: its data parsed as JSON (null when it is not JSON, which the model treats as a refused event). */
  frame(data: unknown): void;
}

export interface LiveNet {
  readPublic(matchId: string): Promise<NetRead<PublicMatch> | NetFatal>;
  readState(matchId: string, round: number): Promise<NetRead<StateReply>>;
  readRecord(matchId: string, round: number): Promise<NetRead<RecordReply>>;
  /** The three files as bytes, checked against the announced digest; nothing is returned on a mismatch. */
  readMapFiles(source: MapSource, mapDigest: string): Promise<NetRead<MapFiles> | NetFatal>;
  /**
   * Spec 050 FR-915..FR-917: the flag atlas of a map, one `GET <map path>/<file>?v=<sha256>`, checked against the descriptor (size, header,
   * dimensions and SHA-256). `undefined` on any failure, never an error: the viewer shows colour swatches. No request without a digest function.
   */
  readFlagAtlas(source: MapSource, descriptor: FlagsDescriptor): Promise<Uint8Array | undefined>;
  /**
   * Optional English names file of a built-in map (`GET /maps/:mapId/names-en.json`). Never requested for private matches.
   * Returns `undefined` on any missing, broken or failed reply without throwing. Callers bound waiting with `awaitEnglishNames`
   * after the map is ready so slow map decoding never drops a reply that already arrived.
   */
  readMapNames?(source: MapSource): Promise<unknown>;
  /** First connection: the `lastEventId` parameter; later ones: the `Last-Event-ID` header (FR-289 (d)). */
  openStream(matchId: string, start: { readonly after: number; readonly via: 'parameter' | 'header' }, handlers: StreamHandlers, signal: AbortSignal): Promise<StreamEnd>;
}

/** The address the files of a map are read from; a match id comes from the address bar, a map id from the server. */
const mapPath = (source: MapSource): string => ('matchId' in source ? `/matches/${source.matchId}/map` : `/maps/${source.mapId}`);
const encodedMapPath = (source: MapSource): string =>
  'matchId' in source ? `/matches/${encodeURIComponent(source.matchId)}/map` : `/maps/${encodeURIComponent(source.mapId)}`;

const platformDigest: DigestApi = { available: () => digestAvailable(), sha256Hex: (bytes) => sha256Hex(bytes) };

const failure = (outcome: NetFailure['outcome'], wait?: number): NetFailure => (wait === undefined ? { ok: false, outcome } : { ok: false, outcome, retryAfterMs: wait });

export function createLiveNet(deps: LiveNetDeps): LiveNet {
  const base = deps.base.endsWith('/') ? deps.base.slice(0, -1) : deps.base;
  const digest = deps.digest ?? platformDigest;
  const get = (path: string, init: RequestInit = {}): Promise<Response> => deps.fetch(`${base}${path}`, { ...init, credentials: 'omit' });

  /** A reply that is not 200, as the failure the policy needs: `unknown-match` is fatal, everything else is retried. */
  async function refused(response: Response): Promise<NetFailure> {
    let kind: string | undefined;
    try {
      const read = readErrorReply(JSON.parse(await response.text()));
      kind = read.ok ? read.value.kind : undefined;
    } catch {
      kind = undefined;
    }
    return failure(classifyReply(response.status, kind) === 'unknown-match' ? 'unknown-match' : 'retry', retryAfterMs(response.headers.get('retry-after')));
  }

  async function readJson<T>(path: string, read: (input: unknown) => Decoded<T>): Promise<NetRead<T>> {
    try {
      const response = await get(path);
      if (response.status !== 200) return await refused(response);
      const decoded = read(JSON.parse(await response.text()));
      return decoded.ok ? { ok: true, value: decoded.value } : failure('retry');
    } catch {
      return failure('retry');
    }
  }

  async function readFile(source: MapSource, name: MapFileName): Promise<NetRead<Uint8Array>> {
    try {
      const response = await get(`${mapPath(source)}/${name}`);
      if (response.status !== 200) return await refused(response);
      return { ok: true, value: new Uint8Array(await response.arrayBuffer()) };
    } catch {
      return failure('retry');
    }
  }

  return {
    async readPublic(matchId) {
      // Fail closed: with no digest function nothing can be verified, so no request is sent at all.
      if (!digest.available()) return { ok: false, outcome: 'fatal', fatal: 'insecure-origin' };
      return readJson(`/matches/${matchId}`, readPublicMatch);
    },
    readState: (matchId, round) => readJson(`/matches/${matchId}/states/${round}`, readStateReply),
    readRecord: (matchId, round) => readJson(`/matches/${matchId}/records/${round}`, readRecordReply),

    async readMapFiles(source, mapDigest) {
      if (!digest.available()) return { ok: false, outcome: 'fatal', fatal: 'insecure-origin' };
      const files: Partial<Record<MapFileName, Uint8Array>> = {};
      for (const name of MAP_FILE_NAMES) {
        const file = await readFile(source, name);
        if (!file.ok) return file;
        files[name] = file.value;
      }
      const all = files as MapFiles;
      // The digest is over the raw bytes of the three files, never over decoded text.
      if ((await digest.sha256Hex(mapDigestBytes(all))) !== mapDigest) return { ok: false, outcome: 'fatal', fatal: 'digest-mismatch' };
      return { ok: true, value: all };
    },

    async readFlagAtlas(source, descriptor) {
      if (!digest.available()) return undefined;
      try {
        const response = await get(`${mapPath(source)}/${descriptor.file}?v=${descriptor.sha256}`);
        if (response.status !== 200) return undefined;
        const declared = Number(response.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > FLAG_ATLAS_MAX_BYTES) return undefined;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!checkFlagAtlasHeader(bytes, descriptor).ok) return undefined;
        return (await digest.sha256Hex(bytes)) === descriptor.sha256 ? bytes : undefined;
      } catch {
        return undefined;
      }
    },

    async readMapNames(source) {
      if ('matchId' in source) return undefined;
      try {
        const response = await get(`${mapPath(source)}/${MAP_NAMES_FILE}`);
        if (response.status !== 200) return undefined;
        return JSON.parse(await response.text()) as unknown;
      } catch {
        return undefined;
      }
    },

    async openStream(matchId, start, handlers, signal) {
      const path = `/matches/${matchId}/events${start.via === 'parameter' ? `?lastEventId=${start.after}` : ''}`;
      let response: Response;
      try {
        response = await get(path, start.via === 'header' ? { headers: { 'Last-Event-ID': String(start.after) }, signal } : { signal });
      } catch {
        return signal.aborted ? { type: 'aborted' } : { type: 'failed', failure: failure('retry') };
      }
      if (response.status !== 200) return { type: 'failed', failure: await refused(response) };
      if (response.body === null) return { type: 'failed', failure: failure('retry') };
      handlers.opened();
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const parser = createSseParser();
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) return signal.aborted ? { type: 'aborted' } : { type: 'dropped' };
          handlers.bytes();
          for (const frame of parser.push(decoder.decode(chunk.value, { stream: true }))) {
            let data: unknown = null;
            try {
              data = JSON.parse(frame.data);
            } catch {
              data = null;
            }
            handlers.frame(data);
          }
        }
      } catch {
        return signal.aborted ? { type: 'aborted' } : { type: 'dropped' };
      }
    },
  };
}

/** A read of the web test client: the value, or the reason it failed (an English identifier shown inside a Spanish template). */
export type ClientRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly outcome: string; readonly status: number | undefined };

export interface PredictionNetDeps {
  readonly base: string;
  readonly fetch: FetchLike;
  /** The development credential (H9); absent: the credentialed calls send nothing. */
  readonly credential: string | undefined;
}

/**
 * The calls of the web test client (FR-310, development only). The submission and the own-predictions read are the only
 * requests with `Authorization: Bearer` and `Content-Type`; the player results and the leaderboard are credential-free GETs.
 * A player id outside the id rules is refused before any request, and is never percent-encoded (the server does not decode).
 */
export interface PredictionNet {
  submit(matchId: string, body: SubmissionBody): Promise<ClientRead<PredictionReply>>;
  ownPredictions(matchId: string, local: string): Promise<ClientRead<Page<OwnPrediction>>>;
  playerResults(matchId: string, playerId: string): Promise<ClientRead<PlayerResultsPage>>;
  leaderboard(matchId: string): Promise<ClientRead<Page<LeaderboardRow>>>;
}

export function createPredictionNet(deps: PredictionNetDeps): PredictionNet {
  const base = deps.base.endsWith('/') ? deps.base.slice(0, -1) : deps.base;
  const failed = (outcome: string, status?: number): ClientRead<never> => ({ ok: false, outcome, status });
  const credentialed = (): HeadersInit => ({ Authorization: `Bearer ${deps.credential}`, 'Content-Type': 'application/json' });

  async function call<T>(path: string, init: RequestInit, read: (input: unknown) => Decoded<T>): Promise<ClientRead<T>> {
    try {
      const response = await deps.fetch(`${base}${path}`, { ...init, credentials: 'omit' });
      let json: unknown;
      try {
        json = JSON.parse(await response.text());
      } catch {
        json = undefined;
      }
      if (response.status < 200 || response.status > 299) {
        const error = readErrorReply(json);
        const named = error.ok ? error.value.kind : undefined;
        return failed(named ?? 'unreadable', response.status);
      }
      const decoded = read(json);
      return decoded.ok ? { ok: true, value: decoded.value } : failed('unreadable', response.status);
    } catch {
      return failed('network');
    }
  }

  return {
    async submit(matchId, body) {
      if (deps.credential === undefined || deps.credential === '') return failed('missing-credential');
      return call(`/matches/${matchId}/predictions`, { method: 'POST', headers: credentialed(), body: JSON.stringify(body) }, readPredictionReply);
    },
    async ownPredictions(matchId, local) {
      if (deps.credential === undefined || deps.credential === '') return failed('missing-credential');
      if (!isLocalId(local)) return failed('invalid-player-id');
      return call(`/matches/${matchId}/predictions?playerId=${local}`, { headers: credentialed() }, readOwnPredictionsPage);
    },
    async playerResults(matchId, playerId) {
      if (!isPlayerId(playerId)) return failed('invalid-player-id');
      return call(`/matches/${matchId}/players/${playerId}/results`, {}, readPlayerResultsPage);
    },
    leaderboard: (matchId) => call(`/matches/${matchId}/leaderboard`, {}, readLeaderboardPage),
  };
}

/** A read or command of the player interface: the value, or the error code the server named (or `network`, `unreadable`, `invalid-match`). */
export type PlayRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly outcome: string; readonly status: number | undefined; readonly retryAfter?: number; readonly items?: readonly string[] };

export interface PlayNetDeps {
  readonly base: string;
  readonly fetch: FetchLike;
}

/** The scored rows of one player (all pages): the total and the items, and the name when the server gave one. */
export interface PlayerScores {
  readonly total: number;
  readonly items: PlayerResult[];
  readonly name: string | undefined;
}

/**
 * The calls of the player interface (spec 013): the public config, creation, join, start and the players list. Creation and join
 * carry no credential (the server decides by its own limits); start carries the host token as `Authorization: Bearer` and nothing
 * else does. No token is ever put in a path or a query, and none is logged.
 */
export interface PlayNet {
  config(): Promise<PlayRead<PublicConfig>>;
  create(body: CreationBody): Promise<PlayRead<CreationReply>>;
  join(matchId: string, body: JoinBody): Promise<PlayRead<JoinReply>>;
  start(matchId: string, hostToken: string, requestId: string): Promise<PlayRead<PublicMatch>>;
  /** Spec 048 FR-837: the join of a signed-in visitor. The account is the credential (cookie), the name is the account's: none is sent. */
  joinAsAccount(matchId: string, requestId: string): Promise<PlayRead<JoinReply>>;
  /** Spec 048 FR-825: who the cookie is (signed out is an answer). An outcome `sign-in-disabled` means the server has sign-in off. */
  me(): Promise<PlayRead<Me>>;
  /** Spec 049 FR-852: the signed-in user's own profile (stats + recent counted matches). */
  profile(): Promise<PlayRead<ProfileReply>>;
  /** Spec 048 FR-826: sign out (idempotent). */
  signOut(): Promise<PlayRead<undefined>>;
  /** Spec 048 FR-827: delete the account of the cookie; the body carries the confirmation. */
  deleteAccount(): Promise<PlayRead<undefined>>;
  /** Every player of the match, all pages. */
  players(matchId: string): Promise<PlayRead<PlayerListItem[]>>;
  /** FR-401: a prediction; the player token is the only credential and travels as `Authorization: Bearer`. */
  submit(matchId: string, playerToken: string, body: SubmissionBody): Promise<PlayRead<PredictionReply>>;
  /** FR-401: the player's own predictions (all pages); `local` is the local part of the player id. */
  ownPredictions(matchId: string, playerToken: string, local: string): Promise<PlayRead<OwnPrediction[]>>;
  /** FR-406: the scored predictions of a player (all pages, credential-free). */
  playerResults(matchId: string, playerId: string): Promise<PlayRead<PlayerScores>>;
  /** Spec 019 FR-508: one page of the leaderboard (limit 500), from the first page when `cursor` is undefined; credential-free. A cursor the server no longer knows is the outcome `stale-cursor`. */
  leaderboardPage(matchId: string, cursor: string | undefined): Promise<PlayRead<Page<LeaderboardRow>>>;
  /** Spec 019 FR-509: one page of the players list (limit 500), credential-free. */
  playersPage(matchId: string, cursor: string | undefined): Promise<PlayRead<Page<PlayerListItem>>>;
  /** FR-407: the names of the players who guessed a scored phase right (all pages, credential-free). */
  winners(matchId: string, round: number, phase: 1 | 2): Promise<PlayRead<PhaseWinner[]>>;
  /** Spec 046 FR-796: optional public map.json counts for the create screen (undefined on any error). */
  mapCounts?(source: MapSource): Promise<MapCounts | undefined>;
  /** Optional public map package files (map.json + ids.png) for rendering a map preview on the create screen. */
  mapPreviewData?(source: MapSource): Promise<{ readonly mapJson: unknown; readonly idsBlob: Blob } | undefined>;
  /** Spec 052 FR-977: the name of the private map a match plays, read by the match link (undefined on any error). */
  matchMap?(matchId: string): Promise<string | undefined>;
  /** Spec 052 FR-952, FR-975: the signed-in owner's private maps, most recently changed first (credentials). */
  ownMaps(): Promise<PlayRead<OwnMap[]>>;
  /** Spec 052 FR-975: map.json and ids.png of the owner's active version (credentials), for a thumbnail (undefined on any error). */
  ownMapPreviewData(mapId: string): Promise<{ readonly mapJson: unknown; readonly idsBlob: Blob } | undefined>;
  /** Spec 052 FR-963: uploads a finished package as a new private map (201, the map; credentials). */
  uploadOwnMap(name: string, files: readonly UploadFile[]): Promise<PlayRead<OwnMap>>;
  /** Spec 052 FR-972, FR-973: uploads a new version of one of the owner's maps (201, the map; credentials). */
  uploadOwnMapVersion(mapId: string, name: string, files: readonly UploadFile[]): Promise<PlayRead<OwnMap>>;
  /** Spec 052 FR-973: discards the pending edit of one of the owner's maps (credentials). */
  discardOwnMapEdit(mapId: string): Promise<PlayRead<OwnMap>>;
  /** Spec 052 FR-952: deletes one of the owner's maps (credentials). */
  deleteOwnMap(mapId: string): Promise<PlayRead<undefined>>;
  /** Spec 052 FR-952, FR-976: creates a lobby on the active version of one of the owner's maps (201, the creation reply; credentials). */
  createOnOwnMap(mapId: string, body: OwnCreationBody): Promise<PlayRead<CreationReply>>;
}

/** The same files with the presentation data `strip` gives, or undefined when it has nothing to drop. */
function rewritePresentation(files: readonly UploadFile[], strip: (data: unknown) => unknown): UploadFile[] | undefined {
  const file = files.find((f) => f.name === 'presentation.json');
  if (file === undefined) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(file.bytes));
  } catch {
    return undefined;
  }
  const rest = strip(data);
  if (rest === undefined) return undefined;
  // The text form of the importer: two spaces and one final newline, so the bytes are those of a map without the field.
  const bytes = new TextEncoder().encode(`${JSON.stringify(rest, null, 2)}\n`);
  return files.map((f) => (f === file ? { name: f.name, bytes } : f));
}

/** The presentation data without its English names (`nameEn`, `shortNameEn`), or undefined when it has none. */
function withoutEnglishNames(data: unknown): unknown {
  const { factions, territories } = (data ?? {}) as { factions?: unknown; territories?: unknown };
  if (!Array.isArray(factions) || !Array.isArray(territories)) return undefined;
  const has = (e: unknown): boolean => typeof e === 'object' && e !== null && (Object.hasOwn(e, 'nameEn') || Object.hasOwn(e, 'shortNameEn'));
  if (![...factions, ...territories].some(has)) return undefined;
  const plain = (list: unknown[]): unknown[] => (list as Record<string, unknown>[]).map(({ nameEn: _, shortNameEn: __, ...rest }) => rest);
  return { ...(data as object), factions: plain(factions), territories: plain(territories) };
}

/** The presentation data without its short names (FR-989), or undefined when it has none. */
function withoutShortNames(data: unknown): unknown {
  const factions = (data as { factions?: unknown } | null)?.factions;
  if (!Array.isArray(factions) || !factions.some((f) => typeof f === 'object' && f !== null && Object.hasOwn(f, 'shortName'))) return undefined;
  return { ...(data as object), factions: (factions as Record<string, unknown>[]).map(({ shortName: _, ...rest }) => rest) };
}

/** The presentation data without a public-domain `source` (FR-987), or undefined: a licence that asks for credit stays. */
function withoutFreeSource(data: unknown): unknown {
  const id = mapSourceIdOf(data);
  if (id === undefined || MAP_SOURCES[id].licence !== 'public-domain') return undefined;
  const { source: _, ...rest } = data as Record<string, unknown>;
  return rest;
}

/** A reply that is exactly `{<name>: <value>}`. */
const isFlag = (body: unknown, name: string, value: boolean): boolean =>
  typeof body === 'object' && body !== null && Object.keys(body).length === 1 && (body as Record<string, unknown>)[name] === value;

const MATCH_ID_TEXT = /^[A-Za-z0-9_-]{16}$/;

export function createPlayNet(deps: PlayNetDeps): PlayNet {
  const base = deps.base.endsWith('/') ? deps.base.slice(0, -1) : deps.base;
  const failed = (outcome: string, status?: number, retryAfter?: number, items?: readonly string[]): PlayRead<never> => ({
    ok: false,
    outcome,
    status,
    ...(retryAfter === undefined ? {} : { retryAfter }),
    ...(items === undefined ? {} : { items }),
  });
  const json = (extra: HeadersInit = {}): HeadersInit => ({ 'Content-Type': 'application/json', ...extra });

  /** Every call is credential-free unless it is an account call or the signed-in join (spec 048): those pass `'include'`. */
  async function call<T>(path: string, init: RequestInit, read: (input: unknown) => { readonly ok: boolean; readonly value?: T }, credentials: RequestCredentials = 'omit'): Promise<PlayRead<T>> {
    try {
      const response = await deps.fetch(`${base}${path}`, { ...init, credentials });
      let body: unknown;
      try {
        body = JSON.parse(await response.text());
      } catch {
        body = undefined;
      }
      if (response.status < 200 || response.status > 299) {
        const error = readErrorReply(body);
        return error.ok ? failed(error.value.kind, response.status, error.value.retryAfter, error.value.items) : failed('unreadable', response.status);
      }
      const decoded = read(body);
      return decoded.ok ? { ok: true, value: decoded.value as T } : failed('unreadable', response.status);
    } catch {
      return failed('network');
    }
  }

  /** The binary upload frame of a finished package (FR-963); an invalid name or file set is refused before any request. */
  const send = async (path: string, name: string, files: readonly UploadFile[]): Promise<PlayRead<OwnMap>> => {
    let frame: Uint8Array;
    try {
      frame = encodeUpload(name, files);
    } catch {
      return failed('invalid-request');
    }
    return call(path, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: frame as unknown as BodyInit }, readOwnMap, 'include');
  };
  /**
   * A server that predates an optional field refuses it as unknown, and stores nothing, so the upload is sent again without
   * it, newest field first so that an older server still gets what it knows: the English names, then the short names
   * (FR-989), then a source no licence asks to name (FR-987).
   */
  const upload = async (path: string, name: string, files: readonly UploadFile[]): Promise<PlayRead<OwnMap>> => {
    let reply = await send(path, name, files);
    let sent = files;
    for (const strip of [withoutEnglishNames, withoutShortNames, withoutFreeSource]) {
      if (reply.ok || reply.outcome !== 'invalid-package' || reply.items?.join() !== 'presentation-unknown-field') break;
      const plain = rewritePresentation(sent, strip);
      if (plain === undefined) continue;
      sent = plain;
      reply = await send(path, name, plain);
    }
    return reply;
  };
  const ownMapPath = (mapId: string, rest: string): string | undefined => (isUserMapId(mapId) ? `/account/maps/${encodeURIComponent(mapId)}${rest}` : undefined);

  const post = (body: unknown, headers: HeadersInit = {}): RequestInit => ({ method: 'POST', headers: json(headers), body: JSON.stringify(body) });

  /** Every page of a list read: `path` plus the paging query (and `extra`, a query already written as `name=value`). */
  async function allPages<P extends { readonly items: readonly I[]; readonly next?: string }, I>(
    path: string,
    extra: string,
    init: RequestInit,
    read: (input: unknown) => { readonly ok: boolean; readonly value?: P },
  ): Promise<PlayRead<{ readonly first: P; readonly items: I[] }>> {
    const items: I[] = [];
    let first: P | undefined;
    let cursor: string | undefined;
    for (;;) {
      const parts = ['limit=500', ...(extra === '' ? [] : [extra]), ...(cursor === undefined ? [] : [`cursor=${encodeURIComponent(cursor)}`])];
      const page = await call<P>(`${path}?${parts.join('&')}`, init, read);
      if (!page.ok) return page;
      first ??= page.value;
      items.push(...page.value.items);
      if (page.value.next === undefined) return { ok: true, value: { first, items } };
      cursor = page.value.next;
    }
  }

  const pageQuery = (cursor: string | undefined): string => `limit=500${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;

  async function pages(matchId: string): Promise<PlayRead<PlayerListItem[]>> {
    const all = await allPages<Page<PlayerListItem>, PlayerListItem>(`/matches/${matchId}/players`, '', {}, readPlayersPage);
    return all.ok ? { ok: true, value: all.value.items } : all;
  }

  const bearer = (token: string): HeadersInit => ({ Authorization: `Bearer ${token}` });

  return {
    config: () => call('/config', {}, readPublicConfig),
    create: (body) => call('/matches', post(body), readCreation),
    async join(matchId, body) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      return call(`/matches/${matchId}/players`, post(body), readJoinReply);
    },
    async joinAsAccount(matchId, requestId) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      return call(`/matches/${matchId}/players`, post({ requestId }), readJoinReply, 'include');
    },
    me: () => call('/me', {}, readMe, 'include'),
    profile: () => call('/account/profile', {}, readProfile, 'include'),
    signOut: () => call('/auth/signout', { method: 'POST' }, (body) => (isFlag(body, 'signedIn', false) ? { ok: true, value: undefined } : { ok: false }), 'include'),
    deleteAccount: () => call('/account/delete', post({ confirm: true }), (body) => (isFlag(body, 'deleted', true) ? { ok: true, value: undefined } : { ok: false }), 'include'),
    async start(matchId, hostToken, requestId) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      return call(`/matches/${matchId}/start`, post({ requestId }, { Authorization: `Bearer ${hostToken}` }), readPublicMatch);
    },
    async players(matchId) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      return pages(matchId);
    },
    async submit(matchId, playerToken, body) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      if (!isCredentialText(playerToken)) return failed('missing-credential');
      return call(`/matches/${matchId}/predictions`, post(body, bearer(playerToken)), readPredictionReply);
    },
    async ownPredictions(matchId, playerToken, local) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      if (!isCredentialText(playerToken)) return failed('missing-credential');
      if (!isLocalId(local)) return failed('invalid-player-id');
      const all = await allPages<Page<OwnPrediction>, OwnPrediction>(`/matches/${matchId}/predictions`, `playerId=${local}`, { headers: bearer(playerToken) }, readOwnPredictionsPage);
      return all.ok ? { ok: true, value: all.value.items } : all;
    },
    async playerResults(matchId, playerId) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      if (!isPlayerId(playerId)) return failed('invalid-player-id');
      const all = await allPages<PlayerResultsPage, PlayerResult>(`/matches/${matchId}/players/${playerId}/results`, '', {}, readPlayerResultsPage);
      return all.ok ? { ok: true, value: { total: all.value.first.total, items: all.value.items, name: all.value.first.name } } : all;
    },
    async leaderboardPage(matchId, cursor) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      return call(`/matches/${matchId}/leaderboard?${pageQuery(cursor)}`, {}, readLeaderboardPage);
    },
    async playersPage(matchId, cursor) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      return call(`/matches/${matchId}/players?${pageQuery(cursor)}`, {}, readPlayersPage);
    },
    async winners(matchId, round, phase) {
      if (!MATCH_ID_TEXT.test(matchId)) return failed('invalid-match');
      if (!Number.isInteger(round) || round < 1) return failed('bad-round');
      const all = await allPages<PhaseWinnersPage, PhaseWinner>(`/matches/${matchId}/results/${round}/${phase}/winners`, '', {}, readPhaseWinnersPage);
      return all.ok ? { ok: true, value: all.value.items } : all;
    },
    async mapCounts(source) {
      try {
        const response = await deps.fetch(`${base}${encodedMapPath(source)}/map.json`, { credentials: 'omit' });
        if (!response.ok) return undefined;
        return parseMapCounts(JSON.parse(await response.text()));
      } catch {
        return undefined;
      }
    },
    async matchMap(matchId) {
      if (!MATCH_ID_TEXT.test(matchId)) return undefined;
      const read = await call(`/matches/${matchId}/map`, {}, readMatchMap);
      return read.ok ? read.value.name : undefined;
    },
    async mapPreviewData(source) {
      try {
        const path = encodedMapPath(source);
        const [mapRes, idsRes] = await Promise.all([
          deps.fetch(`${base}${path}/map.json`, { credentials: 'omit' }),
          deps.fetch(`${base}${path}/ids.png`, { credentials: 'omit' }),
        ]);
        if (!mapRes.ok || !idsRes.ok) return undefined;
        const [mapText, idsBlob] = await Promise.all([mapRes.text(), idsRes.blob()]);
        return { mapJson: JSON.parse(mapText) as unknown, idsBlob };
      } catch {
        return undefined;
      }
    },
    async ownMaps() {
      const read = await call('/account/maps', {}, readOwnMapList, 'include');
      return read.ok ? { ok: true, value: [...read.value.items] } : read;
    },
    async ownMapPreviewData(mapId) {
      const path = ownMapPath(mapId, '/files');
      if (path === undefined) return undefined;
      try {
        const [mapRes, idsRes] = await Promise.all([
          deps.fetch(`${base}${path}/map.json`, { credentials: 'include' }),
          deps.fetch(`${base}${path}/ids.png`, { credentials: 'include' }),
        ]);
        if (!mapRes.ok || !idsRes.ok) return undefined;
        const [mapText, idsBlob] = await Promise.all([mapRes.text(), idsRes.blob()]);
        return { mapJson: JSON.parse(mapText) as unknown, idsBlob };
      } catch {
        return undefined;
      }
    },
    uploadOwnMap: (name, files) => upload('/account/maps', name, files),
    async uploadOwnMapVersion(mapId, name, files) {
      const path = ownMapPath(mapId, '/versions');
      if (path === undefined) return failed('unknown-map');
      return upload(path, name, files);
    },
    async discardOwnMapEdit(mapId) {
      const path = ownMapPath(mapId, '/discard');
      if (path === undefined) return failed('unknown-map');
      return call(path, { method: 'POST' }, readOwnMap, 'include');
    },
    async deleteOwnMap(mapId) {
      const path = ownMapPath(mapId, '/delete');
      if (path === undefined) return failed('unknown-map');
      return call(path, { method: 'POST' }, (body) => (isFlag(body, 'deleted', true) ? { ok: true, value: undefined } : { ok: false }), 'include');
    },
    async createOnOwnMap(mapId, body) {
      const path = ownMapPath(mapId, '/matches');
      if (path === undefined) return failed('unknown-map');
      return call(path, post(body), readCreation, 'include');
    },
  };
}

/** Fetches the optional English names file of the committed dev map without a timer (callers bound via `awaitEnglishNames`). */
export async function readDevEnglishNames(
  fetchImpl: (url: string) => Promise<{ ok: boolean; text(): Promise<string> }> = (url) => fetch(url),
): Promise<unknown> {
  try {
    const response = await fetchImpl(devNamesEnUrl);
    if (!response.ok) return undefined;
    return JSON.parse(await response.text()) as unknown;
  } catch {
    return undefined;
  }
}

/** Fetches static library bytes from the viewer's own origin; returns null on HTTP or network error. */
export async function loadLibraryBytes(
  url: string,
  fetchImpl: (target: string) => Promise<Pick<Response, 'ok' | 'arrayBuffer'>> = (target) => fetch(target),
): Promise<Uint8Array | null> {
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}
