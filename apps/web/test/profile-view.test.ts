import { describe, expect, it } from 'vitest';
import type { ProfileReply } from '@mbrg/protocol';
import { avatarUrl } from '../src/core/account';
import { profileErrorState, profileLoadingState, profileReadyState, profileViewOf } from '../src/core/profile-view';
import { STRINGS } from '../src/core/strings';

// Spec 049 T8 (FR-848, FR-861..FR-863): pure profile view model formatting and states.

const DISCORD_ID = '123456789012345678';
const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const CREATED_AT = Date.UTC(2026, 2, 15, 10, 0, 0);
const FINISHED_1 = Date.UTC(2026, 11, 16, 18, 5, 0);
const FINISHED_2 = Date.UTC(2026, 11, 10, 9, 45, 0);

const baseReply = (overrides: Partial<ProfileReply> = {}): ProfileReply => ({
  discordId: DISCORD_ID,
  name: 'Elena',
  avatar: HASH,
  createdAt: CREATED_AT,
  stats: {
    matchesPlayed: 2,
    correctPredictions: 7,
    scoredPredictions: 10,
    bestRank: 1,
    wins: 1,
    totalPoints: 25,
  },
  recentMatches: [
    {
      matchId: 'match00000000001',
      mapId: 'spain-provinces',
      finishedAt: FINISHED_1,
      playerCount: 12,
      rank: 1,
      points: 18,
      correct: 5,
      scored: 6,
    },
    {
      matchId: 'match00000000002',
      mapId: 'world-countries',
      finishedAt: FINISHED_2,
      playerCount: 1,
      rank: 3,
      points: 7,
      correct: 2,
      scored: 4,
    },
  ],
  ...overrides,
});

describe('FR-861 FR-862 profile states', () => {
  it('FR-862 exposes Spanish loading and error states (with signed-out distinction)', () => {
    const loading = profileLoadingState();
    expect(loading.status).toBe('loading');
    expect(loading.message).toBe(STRINGS.profileLoading);

    const netErr = profileErrorState('network');
    expect(netErr.status).toBe('error');
    expect(netErr.message).toBe(STRINGS.profileError);
    expect(netErr.retryLabel).toBe(STRINGS.profileRetry);

    const authErr = profileErrorState('unauthorized');
    expect(authErr.status).toBe('error');
    expect(authErr.message).toBe(STRINGS.profileErrorSignedOut);

    const ready = profileReadyState(baseReply());
    expect(ready.status).toBe('ready');
    expect(ready.data.name).toBe('Elena');
  });
});

describe('FR-848 FR-861 profileViewOf formatting', () => {
  it('FR-848 FR-861 formats populated profile with 128 px avatar, 4 metric cards and Spanish map names', () => {
    const view = profileViewOf(baseReply(), true);
    expect(view.name).toBe('Elena');
    expect(view.avatar).toStrictEqual({ url: avatarUrl(DISCORD_ID, HASH, 128), initial: 'E' });
    expect(view.memberSince).toContain('15 mar 2026');
    expect(view.emptyMessage).toBeUndefined();

    expect(view.cards).toHaveLength(4);
    expect(view.cards[0]).toStrictEqual({ label: STRINGS.profileCardMatches, value: '2', sub: STRINGS.profileCardMatchesSub });
    expect(view.cards[1]).toStrictEqual({ label: STRINGS.profileCardHits, value: '70 %', sub: '7 / 10' });
    expect(view.cards[2]).toStrictEqual({ label: STRINGS.profileCardBestRank, value: '1.º', sub: '1 victoria' });
    expect(view.cards[3]).toStrictEqual({ label: STRINGS.profileCardPoints, value: '25', sub: '12,5 / partida' });

    expect(view.recent).toHaveLength(2);
    expect(view.recent[0]).toMatchObject({
      matchId: 'match00000000001',
      mapId: 'spain-provinces',
      mapName: STRINGS.createMapSpainProvinces,
      rankBadge: '1.º',
      isTop: true,
      hits: '5 / 6',
      points: '18 pts',
    });
    expect(view.recent[0]!.meta).toContain('16 dic');
    expect(view.recent[0]!.meta).toContain('18:05');
    expect(view.recent[0]!.meta).toContain('12 jugadores');
    expect(view.recent[1]!.mapName).toBe(STRINGS.createMapWorldCountries);
    expect(view.recent[1]!.meta).toContain('1 jugador');
    expect(view.recent[1]!.isTop).toBe(false);
  });

  it('FR-857 FR-861 FR-862 formats zero counted matches with dashes and Spanish empty state', () => {
    const reply = baseReply({
      avatar: undefined,
      stats: { matchesPlayed: 0, correctPredictions: 0, scoredPredictions: 0, wins: 0, totalPoints: 0 },
      recentMatches: [],
    });
    const view = profileViewOf(reply, true);
    expect(view.avatar).toStrictEqual({ url: undefined, initial: 'E' });
    expect(view.cards[0]!.value).toBe('0');
    expect(view.cards[1]).toStrictEqual({ label: STRINGS.profileCardHits, value: STRINGS.profileDash, sub: '0 / 0' });
    expect(view.cards[2]).toStrictEqual({ label: STRINGS.profileCardBestRank, value: STRINGS.profileDash, sub: '0 victorias' });
    expect(view.cards[3]).toStrictEqual({ label: STRINGS.profileCardPoints, value: '0', sub: STRINGS.profileDash });
    expect(view.emptyMessage).toBe(STRINGS.profileEmpty);
    expect(view.recent).toStrictEqual([]);
  });

  it('FR-861 handles zero-point finished match and unknown/retired map id fallback cleanly', () => {
    const reply = baseReply({
      stats: { matchesPlayed: 1, correctPredictions: 0, scoredPredictions: 4, bestRank: 5, wins: 0, totalPoints: 0 },
      recentMatches: [
        {
          matchId: 'match00000000003',
          mapId: 'retired-map-2025',
          finishedAt: FINISHED_1,
          playerCount: 5,
          rank: 5,
          points: 0,
          correct: 0,
          scored: 4,
        },
      ],
    });
    const view = profileViewOf(reply, true);
    expect(view.cards[1]).toStrictEqual({ label: STRINGS.profileCardHits, value: '0 %', sub: '0 / 4' });
    expect(view.cards[2]).toStrictEqual({ label: STRINGS.profileCardBestRank, value: '5.º', sub: '0 victorias' });
    expect(view.cards[3]).toStrictEqual({ label: STRINGS.profileCardPoints, value: '0', sub: '0 / partida' });
    expect(view.recent[0]!.mapName).toBe('retired-map-2025');
    expect(view.recent[0]!.isTop).toBe(false);
    expect(view.recent[0]!.points).toBe('0 pts');
  });
});
