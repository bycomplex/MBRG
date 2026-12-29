// The HTTP listener and the request pipeline (spec 008 FR-280, FR-298, FR-299, FR-301; plan 18.2, PD14, PD21).
// Every request runs these stages in order and the first that fails answers, so the reply kind is the first applicable one of
// the FR-301 order:
//   1 admit        identity (Bearer from the list of header values; a route that lists a match token kind asks the match for
//                  the host token, then the player token), limiter (credential or address key)         -> rate-limited
//   2 route        the router                                                                      -> unknown-path, method-not-allowed
//   3 body         Content-Length above 4,096 (nothing read), chunked counting, JSON object, query     -> too-large, invalid-request
//   4 shape        the route's protocol reader                                              -> invalid-request, invalid-player-id
//   5 authorize    the route's credential rule                                                         -> forbidden
//   6 player limit `ticket.extend`: a refusal cancels the ticket of stage 1, so it is counted nowhere   -> rate-limited
//   7 decide       the route calls the service; the outcome is mapped by `status.ts`
//   (an event-stream route also takes a place in the open-stream gauge at stage 1 and hands it to the hub at stage 7)
//   8 unexpected   any exception: ONE `request-failed` event (name and stage only), then 500 `{"kind":"unavailable"}`
// The command and read routes are tables of `Route` (router.ts): `productionRoutes` holds the three command routes and the
// read routes (list, match, states, records, own predictions, map files, and the public config of spec 014) and the history and
// ranking reads of specs 024 and 025 (POSTs); `routes` is the injection point of the pipeline tests
// (it cannot carry a seed source: PD18). A route's `decide` may be asynchronous (a map file is read once per request).
// Connection hardening is the platform's own (PD21): the four server options below; no custom socket timers.

import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import {
  encodeAdvance,
  encodeCreation,
  encodeHistoryPage,
  encodeJoinReply,
  encodeMe,
  encodeProfile,
  encodeLeaderboardRow,
  encodeMatchMap,
  encodeMatchSummary,
  encodeOwnPrediction,
  encodePage,
  encodePhaseResults,
  encodePhaseWinners,
  encodePlayerListItem,
  encodePlayerResults,
  encodePrediction,
  encodePublicConfig,
  encodeOwnMap,
  encodeOwnMapList,
  encodePublicMatch,
  encodeRankingPage,
  encodeRecord,
  encodeState,
  MAP_NAMES_FILE,
  errorReply,
  isLocalId,
  isPlayerId,
  rateLimited,
  readCreation, readOwnCreation,
  readHistoryRequest,
  readJoin,
  readPageQuery,
  readRankingRequest,
  readSubmission,
} from '@mbrg/protocol';
import type { ErrorReply } from '@mbrg/protocol';
import type { Clock } from '../clock';
import { SESSION_COOKIE, joinBodyOf } from '../core/auth';
import { DISABLED_ACCOUNTS } from '../service/accounts';
import type { AccountService } from '../service/accounts';
import type { UserMapService } from '../service/user-maps';
import { CREATION_PATH } from '../service/matches';
import type { MatchService } from '../service/matches';
import { isFlagFileName } from '../service/maps';
import type { FlagAtlas, MapFile } from '../service/maps';
import { BODY_TIMEOUT_MS, CONNECTION_OPTIONS, UPLOAD_TIMEOUT_MS } from '../service/settings';
import type { ServerSettings } from '../service/settings';
import { answerClientError } from './client-error';
import { carriesSession, isWrite, originAllowed, singleOrigin } from './cookies';
import { declaredLength, discardBody, readBody, readUpload, tooLargeByLength, unreadLargeBody } from './body';
import type { UploadSink } from './body';
import { credentialTable, hostIdentity, identify, playerIdentity, readBearer, requireClient, submitterOf } from './identity';
import type { Identity } from './identity';
import { accountDeleteKeys, createGauge, createKeys, createLimiter, joinKeys, limitKeys, mapDeleteKeys, playerKey, signInKeys, streamKeys, uploadKeys } from './limits';
import type { RequestClass, StreamLease } from './limits';
import { requestFailed } from './log';
import type { FailureStage, LogSink } from './log';
import { corsRequestOf, sendError, sendFile, sendPreflight, sendRedirect, sendSuccess, sendUnexpected, streamHeaders } from './respond';
import type { ReplyTarget } from './respond';
import { createRouter, holdersOf, parseRoundSegment } from './router';
import type { Reply, Route, RouteContext } from './router';
import { sourceOf } from './source';
import { STREAM_RETRY_SECONDS, readStreamStart } from './sse';
import type { StreamHub } from './streams';

export interface ServerOptions {
  /** The built lifecycle service (PD18: no seed source can be passed through here). */
  readonly service: MatchService;
  readonly settings: ServerSettings;
  readonly clock: Clock;
  readonly log: LogSink;
  /** The event stream hub (plan 19.1, PD27): built by the entry point, which also closes it at shutdown. */
  readonly streams: StreamHub;
  /** The route table; omitted: the production table. The pipeline tests inject their own. */
  readonly routes?: readonly Route[];
  /** Spec 048: the account service (sessions, sign-in flow). Omitted: sign-in is off and no cookie is read. */
  readonly accounts?: AccountService;
  /** Spec 052: the private-map service; omitted (or the switch off): the routes of private maps do not exist. */
  readonly userMaps?: UserMapService;
  /** Spec 052: how long a normal body and an upload may take. Omitted: 30 s and 60 s. The tests of the timers shorten them. */
  readonly timeouts?: { readonly body?: number; readonly upload?: number };
}

/** The option keys of `createServer`, pinned by a test: nothing here can name a seed or a seed source (FR-260). */
export const SERVER_OPTION_KEYS = ['accounts', 'clock', 'log', 'routes', 'service', 'settings', 'streams', 'timeouts', 'userMaps'] as const satisfies readonly (keyof ServerOptions)[];
type UnlistedOptionKey = Exclude<keyof ServerOptions, (typeof SERVER_OPTION_KEYS)[number]>;
const ALL_OPTION_KEYS_LISTED: [UnlistedOptionKey] extends [never] ? true : false = true;
void ALL_OPTION_KEYS_LISTED;

/** A service outcome as a route reply: the success with its status and encoded body, or the error (memoised ones included). */
const replyOf = <T>(outcome: { readonly ok: true; readonly reply: T } | { readonly ok: false; readonly error: ErrorReply }, status: 200 | 201, encode: (reply: T) => string): Reply =>
  outcome.ok ? { kind: 'success', status, body: encode(outcome.reply) } : { kind: 'error', error: outcome.error };

/** The query as name/value pairs (percent-decoded like a browser's `URLSearchParams`); empty text gives none. */
const pairsOf = (query: string): [string, string][] => [...new URLSearchParams(query)];

/** A route without query parameters: any parameter is unknown, the first in sorted order is named (as `readPageQuery` does). */
const noQuery = (ctx: RouteContext): ErrorReply | undefined => {
  const first = pairsOf(ctx.query)
    .map(([name]) => name)
    .sort()[0];
  return first === undefined ? undefined : errorReply('invalid-request', [first]);
};

/** Stage 4 of a round route: a round segment that is not `0` or a number without a leading zero is `invalid-request ['round']`. */
const roundShape = (ctx: RouteContext): ErrorReply | undefined =>
  parseRoundSegment(ctx.params.round as string).kind === 'invalid' ? errorReply('invalid-request', ['round']) : undefined;

/**
 * The round to ask the service for. A segment past the safe-integer range is `beyond`: the largest safe round is asked, which
 * gets the same `round-not-applied` (naming only N) as any round above N (FR-258), whatever the match and its stage.
 */
const roundOf = (ctx: RouteContext): number => {
  const round = parseRoundSegment(ctx.params.round as string);
  return round.kind === 'round' ? round.value : Number.MAX_SAFE_INTEGER;
};

/** The query of the stream route: only `lastEventId` is a parameter; the first other name, in sorted order, is named. */
const streamQuery = (ctx: RouteContext): ErrorReply | undefined => {
  const first = pairsOf(ctx.query)
    .map(([name]) => name)
    .filter((name) => name !== 'lastEventId')
    .sort()[0];
  return first === undefined ? undefined : errorReply('invalid-request', [first]);
};

/** Where the stream starts (FR-289 (d), (e)): the header wins; a repeated `lastEventId` parameter is invalid. */
const startOf = (ctx: RouteContext) => {
  const values = pairsOf(ctx.query)
    .filter(([name]) => name === 'lastEventId')
    .map(([, value]) => value);
  return readStreamStart(ctx.lastEventId, values.length === 0 ? undefined : values.length === 1 ? (values[0] as string) : '');
};

/**
 * Stage 4 of the phase results route: a round segment that is not a round of at least 1 is `invalid-request ['round']`
 * (`0` included: the creation state has no results), then a phase segment other than the text `1` or `2` is `['phase']`.
 */
const resultsShape = (ctx: RouteContext): ErrorReply | undefined => {
  const round = parseRoundSegment(ctx.params.round as string);
  if (round.kind === 'invalid' || (round.kind === 'round' && round.value < 1)) return errorReply('invalid-request', ['round']);
  const phase = ctx.params.phase;
  return phase === '1' || phase === '2' ? undefined : errorReply('invalid-request', ['phase']);
};

const MAP_FILE_TYPES = Object.freeze({ 'map.json': 'application/json', 'presentation.json': 'application/json', 'ids.png': 'image/png' } as const);

/** The bytes of a map file read once for this request: a file replaced since its size was read still gets a matching `Content-Length`. */
/** The match-scoped files of a private map (spec 052 FR-977): whatever answers on these paths is never cached anywhere. */
const PRIVATE_MATCH_PATH = /^\/matches\/[^/?]+\/map(?:[/?]|$)/;
const PRIVATE_CACHE = 'private, no-store';

async function readFileBytes(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Spec 050 FR-914: the query of a flag atlas is at most one `v`, 64 lowercase hex characters; the first other name, in sorted order, is named. */
const SHA256_HEX = /^[0-9a-f]{64}$/;
const flagQuery = (ctx: RouteContext): ErrorReply | undefined => {
  const pairs = pairsOf(ctx.query);
  const other = pairs
    .map(([name]) => name)
    .filter((name) => name !== 'v')
    .sort()[0];
  if (other !== undefined) return errorReply('invalid-request', [other]);
  const versions = pairs.filter(([name]) => name === 'v').map(([, value]) => value);
  return versions.length === 0 || (versions.length === 1 && SHA256_HEX.test(versions[0] as string)) ? undefined : errorReply('invalid-request', ['v']);
};

/** The version of the request (already checked by `flagQuery`), or undefined. */
const versionOf = (ctx: RouteContext): string | undefined => pairsOf(ctx.query).find(([name]) => name === 'v')?.[1];

const FLAG_TYPES = Object.freeze({ 'flags.png': 'image/png', 'flags.webp': 'image/webp' } as const);
const IMMUTABLE = 'public, max-age=31536000, immutable';
const ONE_HOUR = 'public, max-age=3600';

/** An atlas: immutable only when the version asked for is the digest of the very bytes sent, else one hour (never a mismatched immutable). */
const atlasReply = (atlas: FlagAtlas, version: string | undefined): Reply => ({
  kind: 'file',
  contentType: FLAG_TYPES[atlas.name],
  body: atlas.bytes,
  cacheControl: version === atlas.sha256 ? IMMUTABLE : ONE_HOUR,
});

async function fileReply(file: MapFile): Promise<Reply> {
  try {
    return { kind: 'file', contentType: MAP_FILE_TYPES[file.name], body: await readFileBytes(file.open()) };
  } catch {
    // The file vanished or cannot be read between the listing and the read: the server cannot serve it now (nothing was sent).
    return { kind: 'error', error: errorReply('unavailable') };
  }
}

/**
 * The production routes. The three commands (T2'b): creation (201), advance (200, the host token of the match or the operator
 * credential; the service compares the credential itself, in the FR-301 order forbidden, request-id-reused, unknown-match)
 * and submission (200; the client credential gives the namespace, the body only the local id). The reads (T3'): the match
 * list, a match, its states and records, the caller's own predictions (client credential) and the three map files; all
 * credential-free except the own predictions; and `GET /config` (spec 014), the public config. A list read takes `limit` and `cursor` (and `playerId` for the own predictions).
 */
/** The members of a query as read by an account route: a name given once, or none (a repeated one reads as absent). */
const onlyOne = (query: string, name: string): string | undefined => {
  const all = new URLSearchParams(query).getAll(name);
  return all.length === 1 ? all[0] : undefined;
};

/** Spec 048 FR-827: the body of an account deletion is exactly `{"confirm":true}`; the first member that is not (sorted) is named. */
const readConfirm = (body: unknown): ErrorReply | undefined => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return errorReply('invalid-request', ['body']);
  const record = body as Record<string, unknown>;
  const extra = Object.keys(record)
    .filter((key) => key !== 'confirm')
    .sort()[0];
  if (extra !== undefined) return errorReply('invalid-request', [extra]);
  return record.confirm === true ? undefined : errorReply('invalid-request', ['confirm']);
};

/** An account flow outcome as a route reply: a redirect with its cookies, or the error. */
const redirectOf = (outcome: { readonly ok: true; readonly reply: { readonly location: string; readonly cookies: readonly string[] } } | { readonly ok: false; readonly error: ErrorReply }): Reply =>
  outcome.ok ? { kind: 'redirect', location: outcome.reply.location, cookies: outcome.reply.cookies } : { kind: 'error', error: outcome.error };

/** The content type of each file of a private map (the same three as the predefined maps). */
const OWN_FILE_TYPES: Readonly<Record<string, string>> = Object.freeze({ 'map.json': 'application/json', 'presentation.json': 'application/json', 'ids.png': 'image/png' });

/**
 * Spec 052 (FR-952 to FR-954, FR-963, FR-967): the routes of the private maps of a signed-in account. Added to the table only
 * while the switch is on: with it off these paths are `unknown-path`, as they were before this spec. Every one needs the session
 * (`unauthorized` without it) and, like every write that carries the session cookie, the viewer's origin.
 *   POST /account/maps                        upload a package: a new private map (201, the map)
 *   GET  /account/maps                        the owner's maps
 *   GET  /account/maps/:mapId/files/:file     one file of the active version (`Cache-Control: private, no-store`)
 *   POST /account/maps/:mapId/versions        re-import: active at once, or pending while matches run (spec 052 M2)
 *   POST /account/maps/:mapId/discard         discard the pending edit
 *   POST /account/maps/:mapId/matches         a lobby on the active version of the map, bound to it (spec 052 M2)
 *   POST /account/maps/:mapId/delete          delete the map
 * Another account's map, a deleted one and an id that never existed all answer `unknown-map` with the same bytes.
 */
export const userMapRoutes = (service: MatchService, settings: ServerSettings, userMaps: UserMapService): readonly Route[] => {
  const caps = settings.userMaps;
  if (caps === undefined) return [];
  const signedIn = (ctx: RouteContext): ErrorReply | undefined => (ctx.sessionFailed ? errorReply('unavailable') : ctx.session === undefined ? errorReply('unauthorized') : undefined);
  const outcomeOf = <T>(outcome: { readonly ok: true; readonly reply: T } | { readonly ok: false; readonly error: ErrorReply }, status: 200 | 201, encode: (reply: T) => string): Reply =>
    outcome.ok ? { kind: 'success', status, body: encode(outcome.reply) } : { kind: 'error', error: outcome.error };
  return [
    {
      method: 'POST',
      path: '/account/maps',
      body: 'upload',
      maxUploadBytes: caps.uploadBytes,
      signIn: true,
      session: true,
      checkQuery: noQuery,
      authorize: signedIn,
      playerLimit: (ctx) => (ctx.session === undefined ? undefined : uploadKeys(ctx.session.discordId, ctx.source, caps.uploadsPerMinute)),
      openUpload: (ctx, declared) => (ctx.session === undefined ? { kind: 'error', error: errorReply('unauthorized') } : userMaps.open(ctx.session.discordId, declared)),
      decide: async (ctx) => (ctx.session === undefined ? { kind: 'error', error: errorReply('unauthorized') } : outcomeOf(await userMaps.finish(ctx.upload, ctx.session.discordId), 201, encodeOwnMap)),
    },
    {
      // Spec 052 FR-972, FR-973: a re-import of one of the caller's maps, under the rules of an upload.
      method: 'POST',
      path: '/account/maps/:mapId/versions',
      body: 'upload',
      maxUploadBytes: caps.uploadBytes,
      signIn: true,
      session: true,
      checkQuery: noQuery,
      authorize: signedIn,
      playerLimit: (ctx) => (ctx.session === undefined ? undefined : uploadKeys(ctx.session.discordId, ctx.source, caps.uploadsPerMinute)),
      openUpload: (ctx, declared) => (ctx.session === undefined ? { kind: 'error', error: errorReply('unauthorized') } : userMaps.open(ctx.session.discordId, declared, ctx.params.mapId as string)),
      decide: async (ctx) => (ctx.session === undefined ? { kind: 'error', error: errorReply('unauthorized') } : outcomeOf(await userMaps.finish(ctx.upload, ctx.session.discordId), 201, encodeOwnMap)),
    },
    {
      method: 'POST',
      path: '/account/maps/:mapId/discard',
      body: 'none',
      signIn: true,
      session: true,
      checkQuery: noQuery,
      authorize: signedIn,
      playerLimit: (ctx) => mapDeleteKeys(ctx.source, settings.limits),
      decide: async (ctx) => (ctx.session === undefined ? { kind: 'error', error: errorReply('unauthorized') } : outcomeOf(await userMaps.discard(ctx.session.discordId, ctx.params.mapId as string), 200, encodeOwnMap)),
    },
    {
      method: 'GET',
      path: '/account/maps',
      body: 'none',
      signIn: true,
      session: true,
      checkQuery: noQuery,
      authorize: signedIn,
      decide: (ctx) => (ctx.session === undefined ? { kind: 'error', error: errorReply('unauthorized') } : outcomeOf(userMaps.list(ctx.session.discordId), 200, encodeOwnMapList)),
    },
    {
      method: 'GET',
      path: '/account/maps/:mapId/files/:file',
      body: 'none',
      signIn: true,
      session: true,
      checkQuery: noQuery,
      authorize: signedIn,
      decide: async (ctx) => {
        if (ctx.session === undefined) return { kind: 'error', error: errorReply('unauthorized') };
        const found = await userMaps.file(ctx.session.discordId, ctx.params.mapId as string, ctx.params.file as string);
        if (!found.ok) return { kind: 'error', error: found.error };
        return { kind: 'file', contentType: OWN_FILE_TYPES[found.reply.name] as string, body: found.reply.bytes, cacheControl: 'private, no-store' };
      },
    },
    {
      method: 'POST',
      path: '/account/maps/:mapId/matches',
      body: 'object',
      signIn: true,
      session: true,
      checkQuery: noQuery,
      shape: (ctx) => {
        const read = readOwnCreation(ctx.body);
        return read.ok || read.error.kind === 'invalid-timing' ? undefined : read.error;
      },
      authorize: signedIn,
      playerLimit: (ctx) => createKeys(ctx.source, settings.limits),
      decide: (ctx) =>
        ctx.session === undefined
          ? { kind: 'error', error: errorReply('unauthorized') }
          : replyOf(service.createOnOwnMap({ discordId: ctx.session.discordId, mapId: ctx.params.mapId as string, body: ctx.body }), 201, encodeCreation),
    },
    {
      method: 'POST',
      path: '/account/maps/:mapId/delete',
      body: 'none',
      signIn: true,
      session: true,
      checkQuery: noQuery,
      authorize: signedIn,
      playerLimit: (ctx) => mapDeleteKeys(ctx.source, settings.limits),
      decide: async (ctx) => {
        if (ctx.session === undefined) return { kind: 'error', error: errorReply('unauthorized') };
        const done = await userMaps.remove(ctx.session.discordId, ctx.params.mapId as string);
        return done.ok ? { kind: 'success', status: 200, body: '{"deleted":true}' } : { kind: 'error', error: done.error };
      },
    },
  ];
};

export const productionRoutes = (service: MatchService, settings: ServerSettings, accounts: AccountService = DISABLED_ACCOUNTS, userMaps?: UserMapService): readonly Route[] => [
  ...(userMaps === undefined || settings.userMaps?.enabled !== true ? [] : userMapRoutes(service, settings, userMaps)),
  {
    // Spec 048 FR-819: start a Discord sign-in. A GET (a link), so the browser is redirected; `return` is a path of the viewer.
    method: 'GET',
    path: '/auth/start',
    body: 'none',
    signIn: true,
    checkQuery: (ctx) => {
      const first = pairsOf(ctx.query)
        .map(([name]) => name)
        .filter((name) => name !== 'return')
        .sort()[0];
      return first === undefined ? undefined : errorReply('invalid-request', [first]);
    },
    playerLimit: (ctx) => signInKeys('start', ctx.source, settings.limits),
    decide: (ctx) => redirectOf(accounts.start(onlyOne(ctx.query, 'return'))),
  },
  {
    // Spec 048 FR-820, FR-821: Discord sends the browser back here. Every outcome is a redirect to the viewer; no query
    // parameter is refused (Discord may add its own).
    method: 'GET',
    path: '/auth/callback',
    body: 'none',
    signIn: true,
    playerLimit: (ctx) => signInKeys('return', ctx.source, settings.limits),
    decide: async (ctx) => redirectOf(await accounts.callback({ code: onlyOne(ctx.query, 'code'), state: onlyOne(ctx.query, 'state'), error: onlyOne(ctx.query, 'error'), cookies: ctx.cookies })),
  },
  {
    // Spec 048 FR-825: who am I. Signed out is an answer, not an error; a failing store is `unavailable`.
    method: 'GET',
    path: '/me',
    body: 'none',
    signIn: true,
    session: true,
    checkQuery: noQuery,
    decide: (ctx) => {
      if (ctx.sessionFailed) return { kind: 'error', error: errorReply('unavailable') };
      const session = ctx.session;
      const me = session === undefined ? { signedIn: false as const } : { signedIn: true as const, discordId: session.discordId, name: session.name, avatar: session.avatar, admin: session.admin };
      return { kind: 'success', status: 200, body: encodeMe(me) };
    },
  },
  {
    // Spec 049 FR-852, FR-853: the profile of the signed-in account, and of nobody else (no id, no query). Sign-in off is
    // `sign-in-disabled` (the `signIn` flag, first); a request with no live session is `unauthorized`; a session that could not
    // be read is `unavailable`, not "signed out".
    method: 'GET',
    path: '/account/profile',
    body: 'none',
    signIn: true,
    session: true,
    checkQuery: noQuery,
    authorize: (ctx) => (ctx.sessionFailed ? errorReply('unavailable') : ctx.session === undefined ? errorReply('unauthorized') : undefined),
    decide: (ctx) => {
      if (ctx.session === undefined) return { kind: 'error', error: errorReply('unauthorized') };
      return replyOf(accounts.profile(ctx.session), 200, encodeProfile);
    },
  },
  {
    // Spec 048 FR-826: sign out; idempotent, and the cookie is always cleared.
    method: 'POST',
    path: '/auth/signout',
    body: 'none',
    signIn: true,
    decide: (ctx) => {
      const out = accounts.signOut(ctx.cookies);
      return out.ok ? { kind: 'success', status: 200, body: '{"signedIn":false}', cookies: out.reply } : { kind: 'error', error: out.error };
    },
  },
  {
    // Spec 048 FR-827: delete the account of the session; the body must confirm. The shape comes before the Origin check and
    // the account check (`forbidden`) after it.
    method: 'POST',
    path: '/account/delete',
    body: 'object',
    signIn: true,
    session: true,
    shape: (ctx) => readConfirm(ctx.body),
    authorize: (ctx) => (ctx.sessionFailed ? errorReply('unavailable') : ctx.session === undefined ? errorReply('forbidden') : undefined),
    playerLimit: (ctx) => accountDeleteKeys(ctx.source, settings.limits),
    decide: (ctx) => {
      if (ctx.session === undefined) return { kind: 'error', error: errorReply('forbidden') };
      const out = accounts.deleteAccount(ctx.session);
      return out.ok ? { kind: 'success', status: 200, body: '{"deleted":true}', cookies: out.reply } : { kind: 'error', error: out.error };
    },
  },
  {
    // The public match config (spec 014 FR-413): credential-free, no query, no body; the service holds the rule (FR-421).
    method: 'GET',
    path: '/config',
    body: 'none',
    checkQuery: noQuery,
    decide: () => replyOf(service.publicConfig(), 200, encodePublicConfig),
  },
  {
    method: 'GET',
    path: '/matches',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('matches', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    decide: (ctx) => {
      const query = readPageQuery('matches', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      return replyOf(service.listMatches(after === undefined ? { limit } : { limit, after }), 200, (page) => encodePage(page, encodeMatchSummary));
    },
  },
  {
    method: 'GET',
    path: '/matches/:id',
    body: 'none',
    checkQuery: noQuery,
    decide: (ctx) => replyOf(service.readPublicMatch(ctx.params.id as string), 200, encodePublicMatch),
  },
  {
    // Spec 052 FR-977: the name of the private map of a match, for whoever holds its link; credential-free like the match.
    method: 'GET',
    path: '/matches/:id/map',
    body: 'none',
    checkQuery: noQuery,
    decide: (ctx) => replyOf(service.matchMap(ctx.params.id as string), 200, encodeMatchMap),
  },
  {
    // The files of the version the match is bound to: the match id is the capability, so the map cannot be listed or reused.
    method: 'GET',
    path: '/matches/:id/map/:file',
    body: 'none',
    checkQuery: (ctx) => (isFlagFileName(ctx.params.file) ? flagQuery(ctx) : noQuery(ctx)),
    decide: async (ctx) => {
      if (isFlagFileName(ctx.params.file)) {
        // The atlas of a private map is never cached, whatever version the request names.
        const atlas = service.matchFlagAtlas(ctx.params.id as string, ctx.params.file);
        return atlas.ok ? { ...atlasReply(atlas.reply, undefined), cacheControl: PRIVATE_CACHE } : { kind: 'error', error: atlas.error };
      }
      const found = service.matchMapFile(ctx.params.id as string, ctx.params.file as string);
      return found.ok ? fileReply(found.reply) : { kind: 'error', error: found.error };
    },
  },
  {
    method: 'GET',
    path: '/matches/:id/states/:round',
    body: 'none',
    checkQuery: noQuery,
    shape: roundShape,
    decide: (ctx) => replyOf(service.stateAt(ctx.params.id as string, roundOf(ctx)), 200, encodeState),
  },
  {
    method: 'GET',
    path: '/matches/:id/records',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('records', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    decide: (ctx) => {
      const query = readPageQuery('records', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      return replyOf(service.records(ctx.params.id as string, after === undefined ? { limit } : { limit, after }), 200, (page) => encodePage(page, encodeRecord));
    },
  },
  {
    method: 'GET',
    path: '/matches/:id/records/:round',
    body: 'none',
    checkQuery: noQuery,
    shape: roundShape,
    decide: (ctx) => replyOf(service.recordAt(ctx.params.id as string, roundOf(ctx)), 200, encodeRecord),
  },
  {
    method: 'GET',
    path: '/matches/:id/predictions',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('predictions', pairsOf(ctx.query), ['playerId']);
      return query.ok ? undefined : query.error;
    },
    // A local id with a separator or a character outside FR-297 is `invalid-player-id`, before `forbidden` (FR-301 order).
    shape: (ctx) => {
      const playerId = readPageQuery('predictions', pairsOf(ctx.query), ['playerId']);
      const local = playerId.ok ? playerId.value.extra.playerId : undefined;
      return local === undefined || isLocalId(local) ? undefined : errorReply('invalid-player-id', ['playerId']);
    },
    // A client credential, or the match token of a player of this match (spec 011 FR-379).
    matchParam: 'id',
    holders: ['player'],
    authorize: (ctx) => (ctx.identity.role === 'client' || ctx.identity.role === 'player' ? undefined : errorReply('forbidden')),
    decide: (ctx) => {
      const caller = ctx.identity;
      if (caller.role !== 'client' && caller.role !== 'player') return { kind: 'error', error: errorReply('forbidden') };
      const query = readPageQuery('predictions', pairsOf(ctx.query), ['playerId']);
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after, extra } = query.value;
      // The namespace is the one of the credential; no query text can name another (FR-270). A player reads its own id only.
      const who = caller.role === 'player' ? { player: { tokenDigest: caller.digest, playerId: caller.playerId } } : { namespace: caller.namespace };
      const request = {
        ...who,
        matchId: ctx.params.id as string,
        limit,
        ...(after === undefined ? {} : { after }),
        ...(extra.playerId === undefined ? {} : { playerId: extra.playerId }),
      };
      return replyOf(service.ownPredictionsPage(request), 200, (page) => encodePage(page, encodeOwnPrediction));
    },
  },
  {
    // The players of a match (spec 011 FR-385): id, name and join order, in join order; credential-free, paged like the other lists.
    method: 'GET',
    path: '/matches/:id/players',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('players', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    decide: (ctx) => {
      const query = readPageQuery('players', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      return replyOf(service.players(ctx.params.id as string, after === undefined ? { limit } : { limit, after }), 200, (page) => encodePage(page, encodePlayerListItem));
    },
  },
  {
    method: 'GET',
    path: '/matches/:id/results/:round/:phase',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('phase-results', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    shape: resultsShape,
    decide: (ctx) => {
      const query = readPageQuery('phase-results', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      const phase = ctx.params.phase === '1' ? 1 : 2;
      return replyOf(service.phaseResults(ctx.params.id as string, roundOf(ctx), phase, after === undefined ? { limit } : { limit, after }), 200, encodePhaseResults);
    },
  },
  {
    // Who guessed a scored phase right (spec 011 FR-386): same shape checks, query and scored rule as the phase results.
    method: 'GET',
    path: '/matches/:id/results/:round/:phase/winners',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('phase-winners', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    shape: resultsShape,
    decide: (ctx) => {
      const query = readPageQuery('phase-winners', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      const phase = ctx.params.phase === '1' ? 1 : 2;
      return replyOf(service.phaseWinners(ctx.params.id as string, roundOf(ctx), phase, after === undefined ? { limit } : { limit, after }), 200, encodePhaseWinners);
    },
  },
  {
    method: 'GET',
    path: '/matches/:id/players/:playerId/results',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('player-results', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    // The namespaced player id is one path segment matched literally; a malformed one is `invalid-player-id` (before `unknown-match`).
    shape: (ctx) => (isPlayerId(ctx.params.playerId) ? undefined : errorReply('invalid-player-id', ['playerId'])),
    decide: (ctx) => {
      const query = readPageQuery('player-results', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      return replyOf(service.playerResults(ctx.params.id as string, ctx.params.playerId as string, after === undefined ? { limit } : { limit, after }), 200, encodePlayerResults);
    },
  },
  {
    method: 'GET',
    path: '/matches/:id/leaderboard',
    body: 'none',
    checkQuery: (ctx) => {
      const query = readPageQuery('leaderboard', pairsOf(ctx.query));
      return query.ok ? undefined : query.error;
    },
    decide: (ctx) => {
      const query = readPageQuery('leaderboard', pairsOf(ctx.query));
      if (!query.ok) return { kind: 'error', error: query.error };
      const { limit, after } = query.value;
      return replyOf(service.leaderboard(ctx.params.id as string, after === undefined ? { limit } : { limit, after }), 200, (page) => encodePage(page, encodeLeaderboardRow));
    },
  },
  {
    method: 'GET',
    path: '/matches/:id/events',
    body: 'none',
    stream: true,
    checkQuery: streamQuery,
    shape: (ctx) => {
      const start = startOf(ctx);
      return start.kind === 'invalid' ? errorReply('invalid-request', [start.field]) : undefined;
    },
    decide: (ctx) => {
      const start = startOf(ctx);
      // `beyond` (past 2^53 - 1): no event will ever be later, so the largest safe number filters everything.
      const after = start.kind === 'after' ? start.after : start.kind === 'beyond' ? Number.MAX_SAFE_INTEGER : undefined;
      return { kind: 'stream', matchId: ctx.params.id as string, after };
    },
  },
  {
    // The English names of a listed map: a fixed file name of its own, outside the package and its digest.
    method: 'GET',
    path: `/maps/:mapId/${MAP_NAMES_FILE}`,
    body: 'none',
    checkQuery: noQuery,
    decide: (ctx) => {
      const found = service.namesFile(ctx.params.mapId as string);
      return found.ok ? { kind: 'file', contentType: 'application/json', body: found.reply } : { kind: 'error', error: found.error };
    },
  },
  {
    method: 'GET',
    path: '/maps/:mapId/:file',
    body: 'none',
    checkQuery: (ctx) => (isFlagFileName(ctx.params.file) ? flagQuery(ctx) : noQuery(ctx)),
    decide: async (ctx) => {
      if (isFlagFileName(ctx.params.file)) {
        const atlas = service.flagAtlas(ctx.params.mapId as string, ctx.params.file);
        return atlas.ok ? atlasReply(atlas.reply, versionOf(ctx)) : { kind: 'error', error: atlas.error };
      }
      const found = service.mapFile(ctx.params.mapId as string, ctx.params.file as string);
      return found.ok ? fileReply(found.reply) : { kind: 'error', error: found.error };
    },
  },
  {
    method: 'POST',
    path: CREATION_PATH,
    body: 'object',
    // Only the operator credential creates a running match (008). Every other caller, a bad credential included, is anonymous:
    // the public path answers it, so the route tells nothing about credentials (spec 011 FR-369).
    shape: (ctx) => {
      if (ctx.identity.role === 'operator') return undefined;
      // A malformed body is `invalid-request` before it costs a creation slot (plan section 8); timing rules are the decision's.
      const read = readCreation(ctx.body);
      return read.ok || read.error.kind === 'invalid-timing' ? undefined : read.error;
    },
    playerLimit: (ctx) => (ctx.identity.role === 'operator' ? undefined : createKeys(ctx.source, settings.limits)),
    decide: (ctx) =>
      ctx.identity.role === 'operator'
        ? replyOf(service.create({ credential: ctx.token, body: ctx.body }), 201, encodeCreation)
        : replyOf(
            service.createPublic({
              source: ctx.source,
              body: ctx.body,
              // Spec 018 FR-491: a valid client credential (never a body member) lets the creation be client-only.
              ...(ctx.identity.role === 'client' && ctx.token !== undefined ? { client: { credential: ctx.token, namespace: ctx.identity.namespace } } : {}),
            }),
            201,
            encodeCreation,
          ),
  },
  {
    // The history of a Discord server (spec 024 FR-549, FR-552, FR-573): a POST so the community key, the asker's id, the page size
    // and the cursor travel in the body and never in the path or query (no access log can hold them). Only a client credential
    // reads it; every other caller, a bad credential included, is `forbidden`. Any query text is refused by one constant name,
    // never by the text sent (it could be the key). Nothing is stored, memoised or logged.
    method: 'POST',
    path: '/history',
    body: 'object',
    checkQuery: (ctx) => (ctx.query === '' ? undefined : errorReply('invalid-request', ['query'])),
    shape: (ctx) => {
      const read = readHistoryRequest(ctx.body);
      return read.ok ? undefined : read.error;
    },
    authorize: (ctx) => (ctx.identity.role === 'client' ? undefined : errorReply('forbidden')),
    decide: (ctx) => {
      const caller = ctx.identity;
      if (caller.role !== 'client') return { kind: 'error', error: errorReply('forbidden') };
      const read = readHistoryRequest(ctx.body);
      if (!read.ok) return { kind: 'error', error: read.error };
      const { community, playerId, limit, after } = read.value;
      // The namespace is the credential's; the body names none (FR-552).
      return replyOf(
        service.history({ namespace: caller.namespace, community, limit, ...(playerId === undefined ? {} : { playerId }), ...(after === undefined ? {} : { after }) }),
        200,
        encodeHistoryPage,
      );
    },
  },
  {
    // The ranking of a Discord server (spec 025 FR-563 to FR-568): a POST like the history read, so the community key, the
    // order, the asker's id, the page size and the cursor travel in the body and never in the path or query (no access log can
    // hold them). Only a client credential reads it; every other caller, a bad credential included, is `forbidden`. Any query
    // text is refused by one constant name, never by the text sent (it could be the key). Nothing is stored, memoised or logged.
    method: 'POST',
    path: '/ranking',
    body: 'object',
    checkQuery: (ctx) => (ctx.query === '' ? undefined : errorReply('invalid-request', ['query'])),
    shape: (ctx) => {
      const read = readRankingRequest(ctx.body);
      return read.ok ? undefined : read.error;
    },
    authorize: (ctx) => (ctx.identity.role === 'client' ? undefined : errorReply('forbidden')),
    decide: (ctx) => {
      const caller = ctx.identity;
      if (caller.role !== 'client') return { kind: 'error', error: errorReply('forbidden') };
      const read = readRankingRequest(ctx.body);
      if (!read.ok) return { kind: 'error', error: read.error };
      const { community, order, period, playerId, limit, after } = read.value;
      // The namespace is the credential's; the body names none (FR-568 of 024 FR-552). The period (spec 027 FR-575) is present
      // only for a window: an all-time request reaches the service exactly as in 025. The floor is never the caller's: the
      // service fixes it from its own clock (FR-576).
      return replyOf(
        service.ranking({ namespace: caller.namespace, community, order, limit, ...(period === undefined ? {} : { period }), ...(playerId === undefined ? {} : { playerId }), ...(after === undefined ? {} : { after }) }),
        200,
        encodeRankingPage,
      );
    },
  },
  {
    method: 'POST',
    path: '/matches/:id/advance',
    body: 'object',
    hostParam: 'id',
    decide: (ctx) => replyOf(service.advance({ credential: ctx.token, matchId: ctx.params.id as string, body: ctx.body }), 200, encodeAdvance),
  },
  {
    // Only the host token of the lobby starts it (spec 011 FR-374); the service compares it (the operator credential is refused).
    method: 'POST',
    path: '/matches/:id/start',
    body: 'object',
    hostParam: 'id',
    decide: (ctx) => replyOf(service.startMatch({ credential: ctx.token, matchId: ctx.params.id as string, body: ctx.body }), 200, (reply) => encodePublicMatch(reply.match)),
  },
  {
    // A join needs no credential (FR-377). A malformed body is `invalid-request` before it costs a join slot (FR-381); a join the
    // service refuses (name, stage, cap) has passed the shape stage and holds its slot.
    method: 'POST',
    path: '/matches/:id/players',
    body: 'object',
    // Spec 048 FR-829: a signed-in caller may leave the name out (the account's name is used).
    session: true,
    shape: (ctx) => {
      // A session that could not be read is not "signed out": the join must not turn into an anonymous one or a missing name.
      if (ctx.sessionFailed) return errorReply('unavailable');
      const read = readJoin(joinBodyOf(ctx.body, ctx.session?.name));
      return read.ok ? undefined : read.error;
    },
    playerLimit: (ctx) => joinKeys(ctx.source, ctx.params.id as string, settings.limits),
    decide: (ctx) => replyOf(
        service.join({ source: ctx.source, matchId: ctx.params.id as string, body: ctx.body, ...(ctx.session === undefined ? {} : { session: { discordId: ctx.session.discordId, name: ctx.session.name } }) }),
        201,
        encodeJoinReply,
      ),
  },
  {
    method: 'POST',
    path: '/matches/:id/predictions',
    body: 'object',
    // Stage 4: the structure first (`invalid-request`), then only the `invalid-player-id` case of the local id (before `forbidden`).
    // A client credential, or the match token of a player of this match, which submits under its own id only (spec 011 FR-379).
    matchParam: 'id',
    holders: ['player'],
    shape: (ctx) => {
      const read = readSubmission(ctx.body);
      if (!read.ok) return read.error;
      const id = submitterOf(ctx.identity, read.value.playerId);
      return id.ok || id.error.kind !== 'invalid-player-id' ? undefined : id.error;
    },
    authorize: (ctx) => {
      if (ctx.identity.role !== 'client' && ctx.identity.role !== 'player') return errorReply('forbidden');
      const read = readSubmission(ctx.body);
      if (!read.ok) return read.error;
      const id = submitterOf(ctx.identity, read.value.playerId);
      return id.ok ? undefined : id.error;
    },
    playerLimit: (ctx) => {
      const read = readSubmission(ctx.body);
      if (!read.ok) return undefined;
      const id = submitterOf(ctx.identity, read.value.playerId);
      return id.ok ? [{ key: playerKey(ctx.params.id as string, id.playerId), limit: settings.limits.submissions }] : undefined;
    },
    decide: (ctx) => {
      const caller = ctx.identity;
      if (caller.role === 'player') {
        return replyOf(service.submit({ client: { tokenDigest: caller.digest, playerId: caller.playerId }, matchId: ctx.params.id as string, body: ctx.body }), 200, encodePrediction);
      }
      const client = requireClient(caller);
      if (!client.ok) return { kind: 'error', error: client.error };
      if (ctx.token === undefined) return { kind: 'error', error: errorReply('forbidden') };
      return replyOf(
        service.submit({ client: { credential: ctx.token, namespace: client.client.namespace }, matchId: ctx.params.id as string, body: ctx.body }),
        200,
        encodePrediction,
      );
    },
  },
];

/**
 * The limiter key of the TCP peer. A socket whose `remoteAddress` is undefined (already destroyed) must not share one
 * `address:undefined` bucket with every other such request: it gets a key of its own, numbered per socket by `ordinal`.
 */
export function addressOf(remoteAddress: string | undefined, ordinal: number): string {
  return remoteAddress === undefined ? `unknown-peer-${ordinal}` : remoteAddress;
}

const classOf = (method: string): RequestClass => (method === 'POST' ? 'command' : 'read');

/** What one request carries through the pipeline besides its context. */
interface RequestState {
  stage: FailureStage;
  lease: StreamLease | undefined;
  /** Spec 052: the route is an upload (a reply sent before its body was read closes the connection). */
  uploading: boolean;
  /** Spec 052: the sink an upload route opened; `abort` runs when the request ends. */
  sink: UploadSink | undefined;
}

/** The reply the platform would write for a request that took too long (408), for a body our own timer cut. */
const requestTimeoutError = (): Error => Object.assign(new Error('request timeout'), { code: 'ERR_HTTP_REQUEST_TIMEOUT' });

export function createServer(options: ServerOptions): Server {
  const { service, settings, clock, log, streams } = options;
  const timeouts = { body: options.timeouts?.body ?? BODY_TIMEOUT_MS, upload: options.timeouts?.upload ?? UPLOAD_TIMEOUT_MS };
  const accounts = options.accounts ?? DISABLED_ACCOUNTS;
  const viewerOrigin = settings.accounts.signIn?.viewerOrigin;
  const router = createRouter(options.routes ?? productionRoutes(service, settings, accounts, options.userMaps));
  const table = credentialTable(settings);
  const limiter = createLimiter();
  const gauge = createGauge();
  const sockets = new WeakMap<object, number>();
  let socketCount = 0;
  const ordinalOf = (socket: object): number => {
    let ordinal = sockets.get(socket);
    if (ordinal === undefined) {
      socketCount += 1;
      ordinal = socketCount;
      sockets.set(socket, ordinal);
    }
    return ordinal;
  };

  /** The pipeline of one request; it answers through `target` exactly once, or throws. */
  const run = async (req: IncomingMessage, target: ReplyTarget, at: RequestState): Promise<void> => {
    const method = req.method ?? 'GET';
    const now = clock.now();

    // 1. Identify and admit.
    at.stage = 'admit';
    const resolution = router.resolve(method, req.url ?? '/');
    const token = readBearer(req.headersDistinct.authorization);
    let identity: Identity = identify(token, table);
    const holders = resolution.kind === 'found' ? holdersOf(resolution.route) : undefined;
    if (identity.role === 'candidate' && token !== undefined && resolution.kind === 'found' && holders !== undefined) {
      // Only a route that lists a kind of match token asks for it, and the match is asked (PD16): the host token (an advance),
      // then the player token (a prediction route, spec 011). A storage failure here leaves the request anonymous: the
      // service answers `unavailable` itself at the decision.
      const matchId = resolution.params[holders.param] ?? '';
      if (holders.host) {
        const checked = service.hostTokenMatches(matchId, token);
        if (checked.ok && checked.reply) identity = hostIdentity(identity, true);
      }
      if (holders.player) {
        identity = playerIdentity(identity, matchId, () => {
          const found = service.playerTokenOf(matchId, token);
          return found.ok ? found.reply : undefined;
        });
      }
    }
    // A token no credential, host or player confirmed is nobody.
    identity = hostIdentity(identity, false);
    // The source of the request: the peer, unless the operator trusts proxy hops (then the entry they name; hops 0 ignores the header).
    const address = sourceOf(addressOf(req.socket.remoteAddress, ordinalOf(req.socket)), req.headersDistinct['x-forwarded-for'] ?? [], settings.trustedProxyHops);
    const admission = limiter.admit(limitKeys(identity, classOf(method), address, settings.limits), now);
    if (resolution.kind === 'found' && resolution.route.stream === true) {
      // An event stream is one read of the per-minute limit AND a place in the open-stream gauge (FR-299 (b), plan 19.4); a
      // refusal of either counts nowhere. The wait is the largest over the refused limits (D28: 15 s for the gauge).
      const opened = gauge.open(streamKeys(identity, address, settings.limits));
      if (!admission.ok || !opened.ok) {
        if (opened.ok) opened.lease.release();
        if (admission.ok) admission.ticket.cancel();
        return sendError(target, rateLimited(Math.max(admission.ok ? 0 : admission.retryAfter, opened.ok ? 0 : STREAM_RETRY_SECONDS)));
      }
      at.lease = opened.lease;
    }
    if (!admission.ok) return sendError(target, rateLimited(admission.retryAfter));

    // 2. Route.
    at.stage = 'route';
    if (resolution.kind === 'unknown-path') return sendError(target, errorReply('unknown-path'));
    if (resolution.kind === 'method-not-allowed') return sendError(target, errorReply('method-not-allowed'), resolution.allow);
    if (resolution.kind === 'preflight') return sendPreflight(target);
    const { route, params, query } = resolution;
    // Spec 048: an account route answers `sign-in-disabled` while sign-in is off (FR-816), whatever else the request holds.
    if (route.signIn === true && !accounts.enabled) return sendError(target, errorReply('sign-in-disabled'));
    // Stage 1 (session), only for a route that declares it: one indexed read of the cookie's digest; no cookie, no read.
    const cookies = req.headers.cookie;
    const read = route.session === true ? accounts.sessionOf(cookies) : ({ ok: true, session: undefined } as const);

    // 3. Body (a declared length over the limit is answered before anything is read), then the query.
    at.stage = 'body';
    const makeContext = (body: unknown, upload?: UploadSink): RouteContext => ({
      params,
      query,
      body,
      token,
      lastEventId: req.headersDistinct['last-event-id'],
      identity,
      now,
      source: address,
      session: read.ok ? read.session : undefined,
      sessionFailed: !read.ok,
      cookies,
      ...(upload === undefined ? {} : { upload }),
    });
    /** Stages 3 (query), 4 (shape), the origin rule, 5 (authorization) and 6 (per-player limit): the first that answers wins. */
    const gates = (ctx: RouteContext): ErrorReply | undefined => {
      const queryError = route.checkQuery?.(ctx);
      if (queryError !== undefined) return queryError;
      // 4. Shape. 5. Authorization.
      at.stage = 'shape';
      const shapeError = route.shape?.(ctx);
      if (shapeError !== undefined) return shapeError;
      // Spec 048 FR-833: a write that carries the session cookie must come from the viewer's origin; checked before authorization.
      if (viewerOrigin !== undefined && isWrite(method) && carriesSession(cookies, SESSION_COOKIE) && !originAllowed(singleOrigin(req.headersDistinct.origin), viewerOrigin)) {
        return errorReply('forbidden-origin');
      }
      at.stage = 'authorize';
      const authError = route.authorize?.(ctx);
      if (authError !== undefined) return authError;
      // 6. Per-player limit: a refusal cancels the whole ticket (the request is counted nowhere, FR-299 (c)).
      at.stage = 'limit';
      const playerKeys = route.playerLimit?.(ctx);
      if (playerKeys !== undefined) {
        const extended = admission.ticket.extend(playerKeys, clock.now());
        if (!extended.ok) return rateLimited(extended.retryAfter);
      }
      return undefined;
    };
    let ctx: RouteContext;
    if (route.body === 'upload') {
      // Spec 052 FR-963: an upload answers every refusal that needs no body byte BEFORE reading one (the connection is then
      // closed, nothing is drained), and only then opens its sink and streams the body into it.
      at.uploading = true;
      const before = makeContext(undefined);
      const refused = gates(before);
      if (refused !== undefined) return sendError(target, refused);
      at.stage = 'body';
      const declared = declaredLength(req);
      if (declared === undefined || req.headers['transfer-encoding'] !== undefined) return sendError(target, errorReply('invalid-request', ['content-length']));
      if (declared > (route.maxUploadBytes as number)) return sendError(target, errorReply('too-large'));
      const opening = await (route.openUpload as NonNullable<Route['openUpload']>)(before, declared);
      if (opening.kind === 'error') return sendError(target, opening.error);
      at.sink = opening.sink;
      const received = await readUpload(req, opening.sink, declared, timeouts.upload);
      if (received.kind === 'aborted') return;
      if (received.kind === 'timeout') return answerClientError(requestTimeoutError(), req.socket);
      if (received.kind === 'error') return sendError(target, received.error);
      ctx = makeContext(undefined, opening.sink);
    } else {
      const large = tooLargeByLength(req);
      if (large !== undefined) return sendError(target, large);
      let body: unknown;
      if (route.body === 'object') {
        const received = await readBody(req, timeouts.body);
        if (received.kind === 'aborted') return;
        if (received.kind === 'timeout') return answerClientError(requestTimeoutError(), req.socket);
        if (received.kind === 'error') return sendError(target, received.error);
        body = received.value;
      } else {
        // A route without a body bounds one all the same (FR-298): over 4,096 bytes is `too-large`, a small one is ignored.
        const received = await discardBody(req, timeouts.body);
        if (received.kind === 'aborted') return;
        if (received.kind === 'timeout') return answerClientError(requestTimeoutError(), req.socket);
        if (received.kind === 'error') return sendError(target, received.error);
      }
      ctx = makeContext(body);
      const refused = gates(ctx);
      if (refused !== undefined) return sendError(target, refused);
    }

    // 7. Decision.
    at.stage = 'decide';
    const reply: Reply = await route.decide(ctx);
    at.stage = 'reply';
    if (reply.kind === 'stream') {
      // The client is already gone (nothing would close this response again): the place goes back at the end of the request.
      if (req.socket.destroyed || target.res.destroyed) return;
      const opened = streams.open({ matchId: reply.matchId, after: reply.after, response: target.res, headers: streamHeaders(target), lease: at.lease as StreamLease });
      if (!opened.ok) return sendError(target, opened.error);
      at.lease = undefined; // the hub owns the response and the place now
      return;
    }
    if (reply.kind === 'success') return sendSuccess(target, reply.status, reply.body, reply.cookies);
    if (reply.kind === 'redirect') return sendRedirect(target, reply.location, reply.cookies);
    if (reply.kind === 'file') return sendFile(target, reply.contentType, reply.body, reply.cacheControl);
    return sendError(target, reply.error);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const at: RequestState = { stage: 'admit', lease: undefined, uploading: false, sink: undefined };
    // Any reply sent while a body over the limit is unread closes the connection (FR-298): nothing is drained. Spec 052: so does
    // any reply to an upload before its body was read to the end, whatever its declared length.
    const target: ReplyTarget = { res, cors: corsRequestOf(req), allowedOrigins: settings.allowedOrigins, closeAfter: () => unreadLargeBody(req) || (at.uploading && !req.readableEnded), ...(PRIVATE_MATCH_PATH.test(req.url ?? '') ? { cacheControl: PRIVATE_CACHE } : {}) };
    try {
      await run(req, target, at);
    } catch (error) {
      // 8. Unexpected exception: one closed event (a sink that throws must not stop the 500), then the 500.
      try {
        log(requestFailed(error, at.stage));
      } catch {
        // nothing more can be done about a failing sink
      }
      try {
        sendUnexpected(target);
      } catch {
        res.destroy();
      }
    } finally {
      // A request that ends without a stream gives its open-stream place back (every 4xx and 5xx, a client gone mid-request).
      at.lease?.release();
      // An upload's sink is told the request is over, whatever happened: it removes what is staged and gives back its slot.
      try {
        at.sink?.abort();
      } catch {
        // an aborting sink that throws has nothing more to give
      }
    }
  };

  const server = createHttpServer({ ...CONNECTION_OPTIONS }, (req, res) => {
    // A client that vanishes mid-request must not become an uncaught 'error' event.
    req.on('error', () => undefined);
    res.on('error', () => undefined);
    void handle(req, res);
  });
  // Requests the parser refuses (or that time out) never reach `handle`: the reply is written here (NFR-52 network).
  server.on('clientError', answerClientError);
  return server;
}
