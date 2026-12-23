// A server with sign-in, private maps and the bound versions of a temporary volume (spec 052 M2), and the requests of a
// signed-in owner. Every directory it makes is removed by `removeVolumes` (call it after the servers are closed).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { productionRoutes } from '../../src/http/server';
import type { CommonsVerifier } from '../../src/service/commons';
import { createBoundMaps } from '../../src/service/maps';
import { VIEWER, browser, startWithAccounts } from './account-flow';
import { CLIENT_CREDENTIAL } from './server-harness';
import type { ServerHarness, ServerHarnessOptions } from './server-harness';
import { bearerHeader, request } from './http-client';
import type { ClientReply } from './http-client';
import { MAP_ID, volumeIn } from './private-match-kit';
import { inProcessValidator } from './user-map-kit';

const dirs: string[] = [];
export async function removeVolumes(): Promise<void> {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

export const DISCORD_CREDENTIAL = 'client-credential-discord-0123456789';
export const RULES = { maps: ['dev'], minInterval: 30, minPhase1: 10, minPhase2: 5, maxInterval: 3600, maxOpenLobbies: 20, maxPublicRunning: 20, lobbyExpiryHours: 1 };
export const TIMING = { i: 120, l1: 30, l2: 10 };
export const ORIGIN = { origin: VIEWER, 'content-type': 'application/json' };
const LIMITS = { commands: 100_000, reads: 100_000, submissions: 100_000, anonymous: 100_000, createSource: 100_000, createAll: 100_000, joinSource: 100_000, joinMatch: 100_000, account: 100_000 };

export async function privateHarness(options: ServerHarnessOptions = {}, switchOn = true, rules: typeof RULES = RULES, cacheSize?: number, commons?: CommonsVerifier) {
  const dir = await mkdtemp(join(tmpdir(), 'mbrg-own-'));
  dirs.push(dir);
  const volume = volumeIn(dir);
  const { h, discord } = await startWithAccounts({
    routes: productionRoutes,
    limits: LIMITS,
    clients: [
      { namespace: 'discord', credential: DISCORD_CREDENTIAL },
      { namespace: 'web', credential: CLIENT_CREDENTIAL },
    ],
    ...(switchOn ? { userMaps: { directory: join(dir, 'user-maps'), validator: inProcessValidator(), caps: { uploadsPerDay: 1000, uploadsPerMinute: 1000 }, ...(commons === undefined ? {} : { commons }) } } : {}),
    service: { boundMaps: createBoundMaps(volume.versionDir, cacheSize), publicCreation: rules },
    ...options,
  });
  return { h, volume, discord };
}

export const post = (h: ServerHarness, path: string, body: unknown, headers: Record<string, string> = {}): Promise<ClientReply> =>
  request(h.port, { method: 'POST', path, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
export const get = (h: ServerHarness, path: string, headers: Record<string, string> = {}): Promise<ClientReply> => request(h.port, { path, headers });
export const signed = (token: string | undefined): Record<string, string> => ({ ...ORIGIN, ...browser(token) });
export const createPath = (mapId: string): string => `/account/maps/${mapId}/matches`;
export const create = (h: ServerHarness, token: string | undefined, requestId: string, mapId = MAP_ID, extra: Record<string, unknown> = {}): Promise<ClientReply> =>
  post(h, createPath(mapId), { timing: TIMING, requestId, ...extra }, signed(token));
export const errorOf = (reply: ClientReply): unknown => (reply.json() as { kind?: unknown }).kind;

export interface OwnedMatch {
  readonly matchId: string;
  readonly hostToken: string;
}

/** A lobby on the owner's map; throws when it is refused. */
export async function createOwned(h: ServerHarness, token: string, requestId: string, mapId = MAP_ID): Promise<OwnedMatch> {
  const reply = await create(h, token, requestId, mapId);
  if (reply.status !== 201) throw new Error(reply.text);
  return reply.json() as OwnedMatch;
}

export const start = async (h: ServerHarness, match: OwnedMatch): Promise<void> => {
  const reply = await post(h, `/matches/${match.matchId}/start`, {}, bearerHeader(match.hostToken));
  if (reply.status !== 200) throw new Error(reply.text);
};

/** Plays a started match to its end by the clock. */
export function finish(h: ServerHarness, matchId: string): void {
  for (let i = 0; i < 300; i += 1) {
    const shown = h.service.publicMatch(matchId)!;
    if (shown.stage === 'finished') return;
    const schedule = shown.schedule!;
    h.clock.set(shown.stage === 'phase-1' ? schedule.c1 : shown.stage === 'phase-2' ? schedule.c2 : schedule.a);
    h.service.tick();
  }
  throw new Error('the match does not finish');
}
