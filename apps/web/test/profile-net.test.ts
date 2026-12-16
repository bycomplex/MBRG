import { describe, expect, it } from 'vitest';
import { encodeError, encodeProfile, type ProfileReply } from '@mbrg/protocol';
import { createPlayNet, type FetchLike } from '../src/ui/live-net';

// Spec 049 T8 (FR-852): PlayNet.profile() calls GET /account/profile with credentials: 'include' and decodes ProfileReply.

const sample: ProfileReply = {
  discordId: '123456789012345678',
  name: 'Elena',
  avatar: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  createdAt: 1700000000000,
  stats: { matchesPlayed: 1, correctPredictions: 3, scoredPredictions: 5, bestRank: 2, wins: 0, totalPoints: 9 },
  recentMatches: [
    { matchId: 'match00000000001', mapId: 'spain-provinces', finishedAt: 1700005000000, playerCount: 8, rank: 2, points: 9, correct: 3, scored: 5 },
  ],
};

function stubFetch(status: number, body: string): { fetch: FetchLike; calls: { url: string; init: RequestInit | undefined }[] } {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, calls };
}

describe('FR-852 PlayNet.profile()', () => {
  it('sends GET /account/profile with credentials include and decodes a valid ProfileReply', async () => {
    const stub = stubFetch(200, encodeProfile(sample));
    const net = createPlayNet({ base: 'https://mbrg.test/', fetch: stub.fetch });
    const read = await net.profile();
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]!.url).toBe('https://mbrg.test/account/profile');
    expect(stub.calls[0]!.init?.credentials).toBe('include');
    expect(read).toStrictEqual({ ok: true, value: sample });
  });

  it('returns structured error outcomes for 401 unauthorized, 404 sign-in-disabled, malformed JSON and network error', async () => {
    const unauth = createPlayNet({ base: 'https://mbrg.test', fetch: stubFetch(401, encodeError({ kind: 'unauthorized' })).fetch });
    expect(await unauth.profile()).toStrictEqual({ ok: false, outcome: 'unauthorized', status: 401 });

    const disabled = createPlayNet({ base: 'https://mbrg.test', fetch: stubFetch(404, encodeError({ kind: 'sign-in-disabled' })).fetch });
    expect(await disabled.profile()).toStrictEqual({ ok: false, outcome: 'sign-in-disabled', status: 404 });

    const bad = createPlayNet({ base: 'https://mbrg.test', fetch: stubFetch(200, JSON.stringify({ wrong: true })).fetch });
    expect(await bad.profile()).toStrictEqual({ ok: false, outcome: 'unreadable', status: 200 });

    const netErr = createPlayNet({ base: 'https://mbrg.test', fetch: async () => { throw new Error('offline'); } });
    expect(await netErr.profile()).toStrictEqual({ ok: false, outcome: 'network', status: undefined });
  });
});
