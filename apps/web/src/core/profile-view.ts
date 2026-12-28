// Pure view model of the personal profile panel (spec 049 FR-848, FR-861..FR-863).
// No DOM, no network, no ambient clock; every visible string comes from `core/strings.ts`.
import type { ProfileRecentMatch, ProfileReply } from '@mbrg/protocol';
import { avatarUrl, initialOf, type AvatarSpec } from './account';
import { mapDisplayName } from './map-catalog';
import { STRINGS, currentLanguage, fillTemplate, rankText } from './strings';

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

const MS_PER_DAY = 86_400_000;
const MS_PER_MIN = 60_000;

/** Pure Gregorian UTC breakdown from epoch ms (civil-from-days): NFR-25 pure, zero clock/calendar globals. */
function utcParts(ms: number): { readonly year: number; readonly month: number; readonly day: number; readonly hour: number; readonly minute: number } {
  const days = Math.floor(ms / MS_PER_DAY);
  const remMs = ms - days * MS_PER_DAY;
  const totalMin = Math.floor(remMs / MS_PER_MIN);
  const hour = Math.floor(totalMin / 60);
  const minute = totalMin - hour * 60;
  const z = days + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9) - 1;
  const year = y + (month <= 1 ? 1 : 0);
  return { year, month, day, hour, minute };
}

function formatDayFull(ms: number): string {
  const p = utcParts(ms);
  const month = monthNames()[p.month] ?? '';
  return fillTemplate(STRINGS.profileDateFull, { value: p.day, text: month, total: p.year });
}

function formatDayTime(ms: number): string {
  const p = utcParts(ms);
  const month = monthNames()[p.month] ?? '';
  return fillTemplate(STRINGS.profileDateTime, { value: p.day, text: month, time: `${pad2(p.hour)}:${pad2(p.minute)}` });
}

function formatAverage(totalPoints: number, matchesPlayed: number): string {
  if (matchesPlayed <= 0) return STRINGS.profileDash;
  const raw = totalPoints / matchesPlayed;
  const rounded = Math.round(raw * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', currentLanguage() === 'es' ? ',' : '.');
  return fillTemplate(STRINGS.profileCardAvg, { value: text });
}

function recentRowOf(match: ProfileRecentMatch): ProfileRecentRowView {
  const players = match.playerCount === 1
    ? STRINGS.profileRecentPlayersOne
    : fillTemplate(STRINGS.profileRecentPlayers, { count: match.playerCount });
  return {
    matchId: match.matchId,
    mapId: match.mapId,
    mapName: match.mapName ?? mapDisplayName(match.mapId),
    meta: fillTemplate(STRINGS.profileRecentMeta, { time: formatDayTime(match.finishedAt), text: players }),
    rankBadge: fillTemplate(STRINGS.profileCardRank, { rank: rankText(match.rank) }),
    isTop: match.rank === 1 && match.points > 0,
    hits: fillTemplate(STRINGS.profileCardHitsSub, { count: match.correct, total: match.scored }),
    points: fillTemplate(STRINGS.profileRecentPoints, { value: match.points }),
  };
}

/** Builds the ready profile view from a verified `ProfileReply`. */
export function profileViewOf(reply: ProfileReply): ProfileView {
  const { stats } = reply;
  const accuracy = stats.scoredPredictions === 0
    ? STRINGS.profileDash
    : fillTemplate(STRINGS.profileCardAccuracy, { value: Math.round((stats.correctPredictions / stats.scoredPredictions) * 100) });
  const bestRank = stats.bestRank === undefined
    ? STRINGS.profileDash
    : fillTemplate(STRINGS.profileCardRank, { rank: rankText(stats.bestRank) });
  const winsSub = stats.wins === 1
    ? STRINGS.profileCardWinsOne
    : fillTemplate(STRINGS.profileCardWins, { count: stats.wins });

  return {
    name: reply.name,
    avatar: { url: avatarUrl(reply.discordId, reply.avatar ?? null, 128), initial: initialOf(reply.name) },
    memberSince: fillTemplate(STRINGS.profileMemberSince, { text: formatDayFull(reply.createdAt) }),
    cards: [
      { label: STRINGS.profileCardMatches, value: String(stats.matchesPlayed), sub: STRINGS.profileCardMatchesSub },
      { label: STRINGS.profileCardHits, value: accuracy, sub: fillTemplate(STRINGS.profileCardHitsSub, { count: stats.correctPredictions, total: stats.scoredPredictions }) },
      { label: STRINGS.profileCardBestRank, value: bestRank, sub: winsSub },
      { label: STRINGS.profileCardPoints, value: String(stats.totalPoints), sub: formatAverage(stats.totalPoints, stats.matchesPlayed) },
    ],
    recentHeading: STRINGS.profileRecentHeading,
    emptyMessage: reply.recentMatches.length === 0 ? STRINGS.profileEmpty : undefined,
    recent: reply.recentMatches.map((m) => recentRowOf(m)),
  };
}

export const profileLoadingState = (): Extract<ProfileState, { readonly status: 'loading' }> => ({ status: 'loading', message: STRINGS.profileLoading });

export const profileErrorState = (outcome: string): Extract<ProfileState, { readonly status: 'error' }> => ({
  status: 'error',
  message: outcome === 'unauthorized' ? STRINGS.profileErrorSignedOut : STRINGS.profileError,
  retryLabel: STRINGS.profileRetry,
});

export const profileReadyState = (reply: ProfileReply): Extract<ProfileState, { readonly status: 'ready' }> => ({
  status: 'ready',
  data: profileViewOf(reply),
});
