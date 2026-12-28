// The ranking of the members of a Discord server (spec 025 FR-569 to FR-571). Pure: a page of the ranking comes in, the embed with its
// plain-text twin, the empty sentence and the unavailable reply come out. Names come only from Discord (mentions) or the server's own row
// (as the leaderboard, 017 FR-483); everything shown is already public data of finished matches (008 FR-246). The option values of the
// command are stable literals (the words the command has always accepted), never the text shown in one language.
import type { RankingOrder, RankingPage, RankingPeriod, RankingRow } from '@mbrg/protocol';
import { clampPage } from './board';
import { rankingId } from './custom-ids';
import type { Lang } from './language';
import type { ButtonSpec, OutMessage, RankingTag, Reply, TimePeriod } from './model';
import { mentionOf, userIdOf } from './results';
import { fill, stringsFor } from './strings';
import type { StringKey } from './strings';

/** A ranking page holds 10 rows (NFR-125). */
export const RANKING_PAGE_SIZE = 10;
/** A ranking message pages for 5 minutes after it was posted (FR-569), as a history's. */
export const RANKING_TTL_MS = 5 * 60 * 1000;
const COLOR = 0xe67e22;
type Catalogue = Readonly<Record<StringKey, string>>;

/** The order option values, in the order the command offers them, each with the wire order it asks for. */
export const ORDER_WORDS: readonly (readonly [string, RankingOrder])[] = [
  ['puntos', 'points'],
  ['aciertos', 'correct'],
  ['victorias', 'wins'],
  ['precisi\u00f3n', 'accuracy'],
];

/** The wire order of a word as typed (case and surrounding spaces ignored); no word means points, a word that is not an order none. */
export function orderOf(word: string | undefined): RankingOrder | undefined {
  if (word === undefined) return 'points';
  const typed = word.trim().toLowerCase();
  return ORDER_WORDS.find(([known]) => known === typed)?.[1];
}

/** The period option values, in the order the command offers them, each with the wire period it asks for (spec 027 FR-580). No word is all time, so there is no "always". */
export const PERIOD_WORDS: readonly (readonly [string, TimePeriod])[] = [
  ['semana', 'last-7-days'],
  ['mes', 'last-30-days'],
];

/** The wire period of a word as typed (case and surrounding spaces ignored); no word means all time, a word that is not a period none. */
export function periodOf(word: string | undefined): RankingPeriod | undefined {
  if (word === undefined) return 'all';
  const typed = word.trim().toLowerCase();
  return PERIOD_WORDS.find(([known]) => known === typed)?.[1];
}

/** The days a time window covers (spec 027): the number its title and its sentences name. */
export const PERIOD_DAYS: Readonly<Record<TimePeriod, number>> = { 'last-7-days': 7, 'last-30-days': 30 };

/** What the shell knows of the page it shows: its number, the last row of the page before it (none on page 1), which tells where the unranked tail begins, and its time window (none: all time). */
export interface RankingContext {
  /** The page number shown, from 1. */
  readonly page: number;
  /** The language of the public message: the server's language. */
  readonly lang: Lang;
  readonly previous?: RankingRow;
  /**
   * The time window of the ranking shown (spec 027 FR-580); none is all time. `rankingMessage` overrides this with the
   * period of the message's own walk before rendering: the walk is the one source of truth, so a caller's value is only
   * the fallback when no walk exists.
   */
  readonly period?: TimePeriod;
}

/** The statistics of a player, as a row or the asker's own line carries them. */
interface Statistics {
  readonly points: number;
  readonly correct: number;
  readonly scored: number;
  readonly played: number;
  readonly won: number;
}

export const rankingPageCount = (total: number): number => Math.max(1, Math.ceil(total / RANKING_PAGE_SIZE));

/**
 * The whole percent of correct predictions among the scored ones, rounded down (FR-569): exact in integers, so 199 of 200 is 99 and
 * 100 means every scored prediction was right. No scored prediction, no percent.
 */
export function floorPercent(correct: number, scored: number): number | undefined {
  if (scored <= 0) return undefined;
  return Number((100n * BigInt(correct)) / BigInt(scored));
}

/** The statistics as text, the ordering statistic first and the others in one fixed order (FR-569). */
function statsText(stats: Statistics, order: RankingOrder, s: Catalogue): string {
  const percent = floorPercent(stats.correct, stats.scored);
  const parts: Record<RankingOrder | 'played', string | undefined> = {
    points: fill(s.rankingPoints, { n: stats.points }),
    correct: fill(s.rankingCorrect, { correct: stats.correct, scored: stats.scored }),
    wins: fill(s.rankingWins, { n: stats.won }),
    played: fill(s.rankingPlayed, { n: stats.played }),
    accuracy: percent === undefined ? undefined : fill(s.rankingAccuracy, { n: percent }),
  };
  const rest = (['points', 'correct', 'wins', 'played', 'accuracy'] as const).filter((key) => key !== order);
  return [parts[order], ...rest.map((key) => parts[key])].filter((part): part is string => part !== undefined).join(s.rankingSep);
}

/** Who a row is: a Discord member is a mention; any other player shows the server's name, else "Player". */
function whoOf(row: RankingRow, s: Catalogue): string {
  const userId = userIdOf(row.playerId);
  return userId !== undefined ? mentionOf(userId) : (row.name ?? s.playerFallback);
}

const lineOf = (row: RankingRow, order: RankingOrder, s: Catalogue): string =>
  fill(s.rankingRow, { rank: row.rank === undefined ? s.rankingNoRank : fill(s.rankingRank, { n: row.rank }), who: whoOf(row, s), stats: statsText(row, order, s) });

/**
 * The place of the note "Fewer than 10 predictions": before the first unranked row of the page when the row before it is ranked, and at the
 * top of a page that starts with unranked rows only when the page before ended with a ranked one (the first page where they appear).
 */
function noteAt(items: readonly RankingRow[], previous: RankingRow | undefined): number {
  const first = items.findIndex((row) => row.rank === undefined);
  if (first === -1) return -1;
  if (first > 0) return first;
  return previous === undefined || previous.rank !== undefined ? 0 : -1;
}

/** The "Your place" value of the asker; none in the accuracy order for an asker who is not qualified (their row is in the tail). */
function askerValue(page: RankingPage, order: RankingOrder, period: TimePeriod | undefined, s: Catalogue): string | undefined {
  const asker = page.asker;
  if (asker === undefined) return undefined;
  if ('played' in asker && asker.played === false) return period === undefined ? s.rankingNotPlayed : fill(s.rankingNotPlayedDays, { n: PERIOD_DAYS[period] });
  if (typeof asker.played !== 'number' || !('points' in asker) || asker.rank === undefined) return undefined;
  return fill(s.rankingOwn, { rank: asker.rank, stats: statsText(asker, order, s) });
}

/** The reply for a community with no counted match, or none in the time window: one sentence, no embed, no buttons (FR-570, spec 027 FR-582). */
export const rankingEmpty = (period: TimePeriod | undefined, lang: Lang): OutMessage => {
  const s = stringsFor(lang);
  return { text: period === undefined ? s.rankingEmpty : fill(s.rankingEmptyDays, { n: PERIOD_DAYS[period] }), buttons: [] };
};

/** The reply when the server refuses or cannot answer: one sentence the member alone sees (FR-571). */
export const rankingUnavailable = (lang: Lang): Reply => ({ type: 'text', text: stringsFor(lang).rankingUnavailable });

/**
 * One page of the ranking as an embed with its plain-text twin (FR-475, FR-569). The message has no buttons here: the paging buttons are
 * added by the paging of the message.
 */
export function rankingEmbed(page: RankingPage, order: RankingOrder, ctx: RankingContext): OutMessage {
  const s = stringsFor(ctx.lang);
  if (page.items.length === 0) return rankingEmpty(ctx.period, ctx.lang);
  const pages = rankingPageCount(page.total);
  const footer = fill(s.boardPage, { page: clampPage(ctx.page, pages), pages });
  const lines = page.items.map((row) => lineOf(row, order, s));
  const note = noteAt(page.items, ctx.previous);
  if (note !== -1) lines.splice(note, 0, s.rankingUnrankedNote);
  const own = askerValue(page, order, ctx.period, s);
  const title = ctx.period === undefined ? s.rankingTitle : fill(s.rankingTitleDays, { n: PERIOD_DAYS[ctx.period] });
  const text = [title, ...lines, footer, ...(own === undefined ? [] : [`${s.boardOwnField}: ${own}`])].join('\n');
  return {
    text,
    buttons: [],
    embed: { color: COLOR, title, description: lines.join('\n'), fields: own === undefined ? [] : [{ name: s.boardOwnField, value: own }], footer },
  };
}

const buttonsOf = (page: number, pages: number, s: Catalogue): ButtonSpec[] => [
  { type: 'custom', customId: rankingId('p', Math.max(1, page - 1)), label: s.boardPrev, style: 'primary', ...(page <= 1 ? { disabled: true } : {}) },
  { type: 'custom', customId: rankingId('n', Math.min(pages, page + 1)), label: s.boardNext, style: 'primary', ...(page >= pages ? { disabled: true } : {}) },
];

/**
 * The ranking message of a page: the embed with Previous and Next (disabled on the first and the last page, as the history's) and, when
 * there is more than one page, the walk the shell remembers to page it (FR-569). An empty ranking is the one sentence alone (FR-570).
 */
export function rankingMessage(page: RankingPage, order: RankingOrder, ctx: RankingContext, walk: RankingTag): OutMessage {
  const s = stringsFor(ctx.lang);
  // The period of the message is the walk's, so the title and the pages the buttons walk are always those of one window (spec 027 FR-583).
  const { period: _shown, ...plain } = ctx;
  const view = rankingEmbed(page, order, walk.period === undefined ? plain : { ...plain, period: walk.period });
  if (page.items.length === 0) return view;
  const pages = rankingPageCount(page.total);
  return { ...view, buttons: buttonsOf(clampPage(ctx.page, pages), pages, s), ...(pages > 1 ? { ranking: walk } : {}) };
}
