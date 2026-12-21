import { PROFILE_RECENT_MAX } from '@mbrg/protocol';
import type { ProfileRecentMatch, ProfileReply } from '@mbrg/protocol';
import { compareHistory } from './history';

// Pure core of the profile of an account (spec 049 FR-854..FR-857): the statistics and the recent matches of one player over its
// COUNTED matches (finished, with at least one scored result). The store reads the rows; nothing here touches storage, a clock,
// a pending round, an unscored prediction or a secret. Equal inputs give equal replies.

/** The account a profile belongs to, as stored: no session, no admin flag, no sign-in instant. */
export interface ProfileAccount {
  readonly discordId: string;
  readonly name: string;
  readonly avatar: string | null;
  readonly createdMs: number;
}

/** What the store gives of one counted match of the owner: its key, its map and the owner's aggregate over their result rows. */
export interface ProfileMatchRow {
  readonly matchId: string;
  readonly mapId: string;
  /** The name of the version played, only for a match on a private map (spec 052 DU4). */
  readonly mapName?: string;
  /** The instant of the step that applied the last round. */
  readonly finishedAt: number;
  readonly points: number;
  readonly correct: number;
  readonly scored: number;
}

/** The final total of one scored player of a counted match (the owner's included): the profile ranks the owner among them. */
export interface MatchTotal {
  readonly matchId: string;
  readonly total: number;
}

/**
 * The profile of `account` from its counted matches and the final totals of every scored player of those matches. The rank of a
 * match is the competition rank of the owner's points (equal totals share it, the next rank is skipped), a win is the top total
 * above 0 (a tie at the top wins for each), and the list holds the 5 newest matches in history order. A match without totals,
 * a match listed twice, or owner points absent from the totals of a match is a `RangeError` (inconsistent storage is never guessed).
 */
export function profileOf(account: ProfileAccount, playerMatches: readonly ProfileMatchRow[], matchTotals: readonly MatchTotal[]): ProfileReply {
  const byMatch = new Map<string, number[]>();
  for (const { matchId, total } of matchTotals) {
    const list = byMatch.get(matchId);
    if (list === undefined) byMatch.set(matchId, [total]);
    else list.push(total);
  }
  const ordered = [...playerMatches].sort(compareHistory);
  let correctPredictions = 0;
  let scoredPredictions = 0;
  let wins = 0;
  let totalPoints = 0;
  let bestRank: number | undefined;
  const recentMatches: ProfileRecentMatch[] = [];
  let previous: string | undefined;
  for (const match of ordered) {
    if (match.matchId === previous) throw new RangeError('a counted match is listed once');
    previous = match.matchId;
    const totals = byMatch.get(match.matchId);
    if (totals === undefined || !totals.includes(match.points)) throw new RangeError('a counted match has the totals of its scored players, the owner included');
    const rank = 1 + totals.filter((total) => total > match.points).length;
    if (match.points > 0 && match.points === totals.reduce((best, total) => (total > best ? total : best))) wins += 1;
    correctPredictions += match.correct;
    scoredPredictions += match.scored;
    totalPoints += match.points;
    bestRank = bestRank === undefined ? rank : Math.min(bestRank, rank);
    if (recentMatches.length < PROFILE_RECENT_MAX) {
      recentMatches.push({
        matchId: match.matchId,
        mapId: match.mapId,
        ...(match.mapName === undefined ? {} : { mapName: match.mapName }),
        finishedAt: match.finishedAt,
        playerCount: totals.length,
        rank,
        points: match.points,
        correct: match.correct,
        scored: match.scored,
      });
    }
  }
  return {
    discordId: account.discordId,
    name: account.name,
    ...(account.avatar === null ? {} : { avatar: account.avatar }),
    createdAt: account.createdMs,
    stats: {
      matchesPlayed: ordered.length,
      correctPredictions,
      scoredPredictions,
      ...(bestRank === undefined ? {} : { bestRank }),
      wins,
      totalPoints,
    },
    recentMatches,
  };
}
