// Pure view model of the personal profile panel (spec 049 FR-848, FR-861..FR-863).
// No DOM, no network, no ambient clock; every visible string comes from `core/strings.ts`.
import type { ProfileRecentMatch, ProfileReply } from '@mbrg/protocol';
import { avatarUrl, initialOf, type AvatarSpec } from './account';
import { mapDisplayName } from './map-catalog';
import { STRINGS, fillTemplate } from './strings';

export interface ProfileMetricCard {
  readonly label: string;
  readonly value: string;
  readonly sub: string;
}

export interface ProfileRecentRowView {
  readonly matchId: string;
  readonly mapId: string;
  readonly mapName: string;
  readonly meta: string;
  readonly rankBadge: string;
  readonly isTop: boolean;
  readonly hits: string;
  readonly points: string;
}

export interface ProfileView {
  readonly name: string;
  readonly avatar: AvatarSpec;
  readonly memberSince: string;
  readonly cards: readonly [ProfileMetricCard, ProfileMetricCard, ProfileMetricCard, ProfileMetricCard];
  readonly recentHeading: string;
  readonly emptyMessage: string | undefined;
  readonly recent: readonly ProfileRecentRowView[];
}

export type ProfileState =
  | { readonly status: 'loading'; readonly message: string }
  | { readonly status: 'error'; readonly message: string; readonly retryLabel: string }
  | { readonly status: 'ready'; readonly data: ProfileView };

const pad2 = (n: number): string => String(n).padStart(2, '0');

const monthNames = (): readonly string[] => STRINGS.profileMonths.split(',');

function formatDateFull(ms: number, utc: boolean): string {
  const d = new Date(ms);
  const day = utc ? d.getUTCDate() : d.getDate();
  const month = monthNames()[utc ? d.getUTCMonth() : d.getMonth()] ?? '';
  const year = utc ? d.getUTCFullYear() : d.getFullYear();
  return fillTemplate(STRINGS.profileDateFull, { value: day, text: month, total: year });
}

function formatDateTime(ms: number, utc: boolean): string {
  const d = new Date(ms);
  const day = utc ? d.getUTCDate() : d.getDate();
  const month = monthNames()[utc ? d.getUTCMonth() : d.getMonth()] ?? '';
  const hh = pad2(utc ? d.getUTCHours() : d.getHours());
  const mm = pad2(utc ? d.getUTCMinutes() : d.getMinutes());
  return fillTemplate(STRINGS.profileDateTime, { value: day, text: month, time: `${hh}:${mm}` });
}

function formatAverage(totalPoints: number, matchesPlayed: number): string {
  if (matchesPlayed <= 0) return STRINGS.profileDash;
  const raw = totalPoints / matchesPlayed;
  const rounded = Math.round(raw * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
  return fillTemplate(STRINGS.profileCardAvg, { value: text });
}

function recentRowOf(match: ProfileRecentMatch, utc: boolean): ProfileRecentRowView {
  const players = match.playerCount === 1
    ? STRINGS.profileRecentPlayersOne
    : fillTemplate(STRINGS.profileRecentPlayers, { count: match.playerCount });
  return {
    matchId: match.matchId,
    mapId: match.mapId,
    mapName: mapDisplayName(match.mapId),
    meta: fillTemplate(STRINGS.profileRecentMeta, { time: formatDateTime(match.finishedAt, utc), text: players }),
    rankBadge: fillTemplate(STRINGS.profileCardRank, { rank: match.rank }),
    isTop: match.rank === 1 && match.points > 0,
    hits: fillTemplate(STRINGS.profileCardHitsSub, { count: match.correct, total: match.scored }),
    points: fillTemplate(STRINGS.profileRecentPoints, { value: match.points }),
  };
}

/** Builds the ready profile view from a verified `ProfileReply`. `utc` is true in deterministic unit tests. */
export function profileViewOf(reply: ProfileReply, utc = false): ProfileView {
  const { stats } = reply;
  const accuracy = stats.scoredPredictions === 0
    ? STRINGS.profileDash
    : fillTemplate(STRINGS.profileCardAccuracy, { value: Math.round((stats.correctPredictions / stats.scoredPredictions) * 100) });
  const bestRank = stats.bestRank === undefined
    ? STRINGS.profileDash
    : fillTemplate(STRINGS.profileCardRank, { rank: stats.bestRank });
  const winsSub = stats.wins === 1
    ? STRINGS.profileCardWinsOne
    : fillTemplate(STRINGS.profileCardWins, { count: stats.wins });

  return {
    name: reply.name,
    avatar: { url: avatarUrl(reply.discordId, reply.avatar ?? null, 128), initial: initialOf(reply.name) },
    memberSince: fillTemplate(STRINGS.profileMemberSince, { text: formatDateFull(reply.createdAt, utc) }),
    cards: [
      { label: STRINGS.profileCardMatches, value: String(stats.matchesPlayed), sub: STRINGS.profileCardMatchesSub },
      { label: STRINGS.profileCardHits, value: accuracy, sub: fillTemplate(STRINGS.profileCardHitsSub, { count: stats.correctPredictions, total: stats.scoredPredictions }) },
      { label: STRINGS.profileCardBestRank, value: bestRank, sub: winsSub },
      { label: STRINGS.profileCardPoints, value: String(stats.totalPoints), sub: formatAverage(stats.totalPoints, stats.matchesPlayed) },
    ],
    recentHeading: STRINGS.profileRecentHeading,
    emptyMessage: reply.recentMatches.length === 0 ? STRINGS.profileEmpty : undefined,
    recent: reply.recentMatches.map((m) => recentRowOf(m, utc)),
  };
}

export const profileLoadingState = (): Extract<ProfileState, { readonly status: 'loading' }> => ({ status: 'loading', message: STRINGS.profileLoading });

export const profileErrorState = (outcome: string): Extract<ProfileState, { readonly status: 'error' }> => ({
  status: 'error',
  message: outcome === 'unauthorized' ? STRINGS.profileErrorSignedOut : STRINGS.profileError,
  retryLabel: STRINGS.profileRetry,
});

export const profileReadyState = (reply: ProfileReply, utc = false): Extract<ProfileState, { readonly status: 'ready' }> => ({
  status: 'ready',
  data: profileViewOf(reply, utc),
});
