// The bot's client of the MBRG server (spec 012). Public reads carry no credential; the `discord` client credential goes only in
// the Authorization header of a prediction and of a creation (spec 018 FR-505: the match is created client-only), and a host token
// only in that of a start (NFR-89). Every reply is read by the
// protocol's strict readers; anything unreadable is "the server is down" (no value is ever echoed into a message or a log).
import { MAP_NAMES_FILE, readErrorReply, readHistoryPage, readLeaderboardPage, readPredictionReply, readPublicConfig, readPublicMatch, readRankingPage, readStateReply } from '@mbrg/protocol';
import type { CreationBody, ErrorReply, HistoryPage, LeaderboardRow, PredictionKind, PredictionReply, PublicConfig, PublicMatch, RankingOrder, RankingPage } from '@mbrg/protocol';
import { HISTORY_PAGE_SIZE } from '../core/history';
import { RANKING_PAGE_SIZE } from '../core/ranking';
import { livingCount, readCorrectPage, readCreated } from '../core/decode-results';
import type { Created } from '../core/decode-results';
import type { TimePeriod } from '../core/model';
import { pngSize } from '../core/capture';
import type { Size } from '../core/capture';
import { readTerritoryCount } from '../core/map-count';
import { readFactionNames, readMapSource, readPresentation } from '../core/names';
import type { PresentationRead } from '../core/names';
import type { MapSourceId } from '@mbrg/shared/map-sources';
import type { Named } from '../core/text';

export type Failure = { readonly type: 'refused'; readonly error: ErrorReply } | { readonly type: 'down' };
export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: Failure };

export interface ClientOptions {
  readonly baseUrl: string;
  readonly credential: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface Submission {
  readonly kind: PredictionKind;
  readonly round: number;
  readonly faction: number;
  /** The local player id: the member's Discord user id (the server builds `discord:<id>`). */
  readonly playerId: string;
  /** The member's display name, already cleaned to the server's name rule (spec 022 FR-537); absent when nothing valid remains. */
  readonly name?: string;
}

export interface ServerClient {
  config(): Promise<Result<PublicConfig>>;
  create(body: CreationBody): Promise<Result<Created>>;
  start(matchId: string, hostToken: string): Promise<Result<PublicMatch>>;
  match(matchId: string): Promise<Result<PublicMatch>>;
  /** The number of factions alive in the state at an applied round. */
  livingAt(matchId: string, round: number): Promise<Result<number>>;
  factions(mapId: string): Promise<Result<Named[]>>;
  /** The map's presentation data (factions, territories, whether it declares a flag atlas), from one read of `presentation.json`. */
  presentation(mapId: string): Promise<Result<PresentationRead>>;
  /** The English names file of a built-in map (`MAP_NAMES_FILE`), parsed JSON as it came; the caller checks it fits the map. */
  namesFile(mapId: string): Promise<Result<{ readonly file: unknown }>>;
  /** The source the map's presentation file names (spec 052 FR-988); none when it names no known one or cannot be read. */
  mapSource(mapId: string): Promise<MapSourceId | undefined>;
  /** The pixel size of a map, from the header of its public id image (spec 038 FR-723); none when it cannot be read. */
  mapSize(mapId: string): Promise<Size | undefined>;
  /** The number of territories of a map, from its public `map.json` (spec 044 FR-783); none when it cannot be read. */
  territories(mapId: string): Promise<number | undefined>;
  submit(matchId: string, submission: Submission): Promise<Result<PredictionReply>>;
  /** The ids of every player who guessed a scored phase right (all pages). */
  correctPlayers(matchId: string, round: number, phase: 1 | 2): Promise<Result<string[]>>;
  /** Every row of the leaderboard (all pages), as the server ranks it; the paging of the channel is the bot's own (spec 017 FR-477). */
  leaderboard(matchId: string): Promise<Result<LeaderboardRow[]>>;
  /**
   * One page of the history of a community (spec 024 FR-573): the key, the asker's local id, the page size and the cursor go in the BODY
   * with the credential, so no path, query or access log holds them. One request: a refusal or an outage is the caller's to report, never retried.
   */
  history(request: { readonly community: string; readonly playerId: string; readonly cursor?: string }): Promise<Result<HistoryPage>>;
  /**
   * One page of the ranking of a community under an order (spec 025, 024 FR-573): the same transport rules as `history`: the key, the order,
   * the asker's local id, the page size and the cursor go in the BODY with the credential; one request, never retried.
   */
  ranking(request: { readonly community: string; readonly order: RankingOrder; readonly period?: TimePeriod; readonly playerId: string; readonly cursor?: string }): Promise<Result<RankingPage>>;
}

const DOWN: Failure = { type: 'down' };
const down = <T>(): Result<T> => ({ ok: false, failure: DOWN });
const PAGE = 500;
const MAX_PAGES = 40;

export function createServerClient(options: ClientOptions): ServerClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 2500;

  async function call<T>(method: 'GET' | 'POST', path: string, read: (json: unknown) => T | undefined, bearer?: string, body?: unknown): Promise<Result<T>> {
    let response: Response;
    let json: unknown;
    try {
      response = await doFetch(`${options.baseUrl}${path}`, {
        method,
        headers: { ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      json = await response.json();
    } catch {
      return down();
    }
    if (response.status >= 200 && response.status < 300) {
      const value = read(json);
      return value === undefined ? down() : { ok: true, value };
    }
    const error = readErrorReply(json);
    return error.ok ? { ok: false, failure: { type: 'refused', error: error.value } } : down();
  }

  const decoded =
    <T>(reader: (input: unknown) => { ok: true; value: T } | { ok: false }) =>
    (json: unknown): T | undefined => {
      const r = reader(json);
      return r.ok ? r.value : undefined;
    };
  const enc = encodeURIComponent;

  return {
    config: () => call('GET', '/config', decoded(readPublicConfig)),
    // Spec 018 FR-505: the match is client-only (only this community's players can predict in it) and the `discord` credential says whose.
    create: (body) => call('POST', '/matches', readCreated, options.credential, { ...body, joinPolicy: 'client' }),
    start: (matchId, hostToken) => call('POST', `/matches/${enc(matchId)}/start`, decoded(readPublicMatch), hostToken, {}),
    match: (matchId) => call('GET', `/matches/${enc(matchId)}`, decoded(readPublicMatch)),
    async livingAt(matchId, round) {
      const state = await call('GET', `/matches/${enc(matchId)}/states/${round}`, decoded(readStateReply));
      return state.ok ? { ok: true, value: livingCount(state.value.owners) } : state;
    },
    async mapSize(mapId) {
      try {
        const response = await doFetch(`${options.baseUrl}/maps/${enc(mapId)}/ids.png`, { signal: AbortSignal.timeout(Math.max(timeoutMs, 10_000)) });
        return response.status === 200 ? pngSize(new Uint8Array(await response.arrayBuffer())) : undefined;
      } catch {
        return undefined;
      }
    },
    async territories(mapId) {
      try {
        const response = await doFetch(`${options.baseUrl}/maps/${enc(mapId)}/map.json`, { signal: AbortSignal.timeout(Math.max(timeoutMs, 10_000)) });
        return response.status === 200 ? readTerritoryCount(await response.json()) : undefined;
      } catch {
        return undefined;
      }
    },
    factions: (mapId) => call('GET', `/maps/${enc(mapId)}/presentation.json`, (json) => readFactionNames(json)),
    presentation: (mapId) => call('GET', `/maps/${enc(mapId)}/presentation.json`, (json) => readPresentation(json)),
    namesFile: (mapId) => call('GET', `/maps/${enc(mapId)}/${MAP_NAMES_FILE}`, (json) => ({ file: json })),
    async mapSource(mapId) {
      const read = await call('GET', `/maps/${enc(mapId)}/presentation.json`, (json) => ({ source: readMapSource(json) }));
      return read.ok ? read.value.source : undefined;
    },
    submit: (matchId, s) =>
      call('POST', `/matches/${enc(matchId)}/predictions`, decoded(readPredictionReply), options.credential, { kind: s.kind, round: s.round, faction: s.faction, playerId: s.playerId, ...(s.name === undefined ? {} : { name: s.name }) }),
    async correctPlayers(matchId, round, phase) {
      const ids: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = `?limit=${PAGE}${cursor === undefined ? '' : `&cursor=${enc(cursor)}`}`;
        const got = await call('GET', `/matches/${enc(matchId)}/results/${round}/${phase}${query}`, readCorrectPage);
        if (!got.ok) return got;
        ids.push(...got.value.correct);
        cursor = got.value.next;
        if (cursor === undefined) return { ok: true, value: ids };
      }
      return { ok: true, value: ids };
    },
    history: (r) =>
      call('POST', '/history', decoded(readHistoryPage), options.credential, {
        community: r.community,
        playerId: r.playerId,
        limit: HISTORY_PAGE_SIZE,
        ...(r.cursor === undefined ? {} : { cursor: r.cursor }),
      }),
    ranking: (r) =>
      call('POST', '/ranking', decoded(readRankingPage), options.credential, {
        community: r.community,
        order: r.order,
        // A time window (spec 027) is a member only when there is one: an all-time body is the 025 body, byte for byte (NFR-129).
        ...(r.period === undefined ? {} : { period: r.period }),
        playerId: r.playerId,
        limit: RANKING_PAGE_SIZE,
        ...(r.cursor === undefined ? {} : { cursor: r.cursor }),
      }),
    async leaderboard(matchId) {
      const rows: LeaderboardRow[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = `?limit=${PAGE}${cursor === undefined ? '' : `&cursor=${enc(cursor)}`}`;
        const got = await call('GET', `/matches/${enc(matchId)}/leaderboard${query}`, decoded(readLeaderboardPage));
        if (!got.ok) return got;
        rows.push(...got.value.items);
        cursor = got.value.next;
        if (cursor === undefined) break;
      }
      return { ok: true, value: rows };
    },
  };
}
