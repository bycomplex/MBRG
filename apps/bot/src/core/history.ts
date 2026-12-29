// The history of the finished matches of a Discord server (spec 024 FR-554 to FR-556, FR-559; presentation pass: spec 026). Pure: a page of the history
// comes in, the embed, its plain-text fallback and the empty sentence come out. Names come only from Discord (mentions) or the server's own row
// (as the leaderboard, 017 FR-483); everything shown is already public data of a finished match (008 FR-246).
import type { HistoryEntry, HistoryPage, HistoryTopRow } from '@mbrg/protocol';
import { clampPage } from './board';
import { historyId } from './custom-ids';
import type { Lang } from './language';
import type { ButtonSpec, EmbedField, HistoryTag, OutMessage } from './model';
import { mapDisplayName } from './map-names';
import type { NameBook } from './names';
import { mentionOf, userIdOf } from './results';
import { fill, stringsFor } from './strings';
import type { StringKey } from './strings';

/** A history page holds 5 entries (NFR-121). */
export const HISTORY_PAGE_SIZE = 5;
/** A history message pages for 5 minutes after it was posted (FR-555), as a leaderboard (017 FR-481). */
export const HISTORY_TTL_MS = 5 * 60 * 1000;
const COLOR = 0x3498db;
type Catalogue = Readonly<Record<StringKey, string>>;

export interface HistoryContext {
  /** The page number shown, from 1. */
  readonly page: number;
  /** The language of the public message: the server's language. */
  readonly lang: Lang;
  /** The faction names of the map of an entry; a map whose package is no longer served has an empty book (the faction shows its number). */
  readonly book: (mapId: string) => NameBook;
  /** The name of a map when one is known; none: the map id stands for it (FR-559). */
  readonly mapName?: (mapId: string) => string | undefined;
  /** The viewer's base address for the link of each match; none: no link. */
  readonly viewerUrl?: string | undefined;
}

export const historyPageCount = (total: number): number => Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));

/** The viewer link of a finished match: spectator-marked (no door, no player), opened on its last round (spec 021, 016 FR-469). */
export function historyLink(base: string | undefined, matchId: string): string | undefined {
  if (base === undefined) return undefined;
  try {
    const url = new URL(base);
    url.searchParams.set('match', matchId);
    url.searchParams.set('spectate', '1');
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Who a row is: a Discord member is a mention; any other player shows the server's name, else "Player". */
function whoOf(row: HistoryTopRow, s: Catalogue): string {
  const userId = userIdOf(row.playerId);
  return userId !== undefined ? mentionOf(userId) : (row.name ?? s.playerFallback);
}

const playersOf = (n: number, s: Catalogue): string => (n === 1 ? s.historyPlayersOne : fill(s.historyPlayersMany, { n }));

/** The podium templates: the first three rows of a top show their medal, the rest their position number (spec 026). */
const medalsOf = (s: Catalogue): readonly string[] => [s.historyGold, s.historySilver, s.historyBronze];

/** The top of an entry on one line: the first three rows show their medal (gold, silver, bronze, from the strings module), the rest
 * their position number, with the "historyMore" sentence at the end when rows above 0 were left out. The position is shown, not the
 * server rank: equal points keep ties visible and the rank stays in the asker's line. Embeds stretch to the client width, so nothing
 * is shortened for narrow clients. */
function topLine(entry: HistoryEntry, s: Catalogue): string {
  const medals = medalsOf(s);
  const cells = entry.top.map((row, index) => fill(medals[index] ?? s.historyTopRow, { n: index + 1, who: whoOf(row, s), points: row.points }));
  const more = entry.more > 0 ? [fill(s.historyMore, { n: entry.more })] : [];
  return [...cells, ...more].join(s.historySep);
}

function askerLine(entry: HistoryEntry, s: Catalogue): string | undefined {
  const asker = entry.asker;
  if (asker === undefined) return undefined;
  return 'played' in asker ? s.historyNotPlayed : fill(s.historyOwn, { points: asker.points, rank: asker.rank });
}

interface Shown {
  readonly name: string;
  /** The lines of the entry other than the asker's line and the viewer link. */
  readonly lines: readonly string[];
  readonly own: string | undefined;
  readonly link: string | undefined;
}

function shown(entry: HistoryEntry, ctx: HistoryContext, ordinal: number, s: Catalogue): Shown {
  const map = ctx.mapName?.(entry.mapId) ?? mapDisplayName(entry.mapId, ctx.lang);
  const name = fill(s.historyEntry, { n: ordinal, date: `<t:${Math.floor(entry.finishedAt / 1000)}:d>`, map });
  const winner = fill(s.historyWinner, { winner: ctx.book(entry.mapId).nameOf(entry.winner), players: playersOf(entry.playerCount, s) });
  const top = entry.top.length === 0 ? s.historyNobody : topLine(entry, s);
  return { name, lines: [winner, top], own: askerLine(entry, s), link: historyLink(ctx.viewerUrl, entry.matchId) };
}

/** The viewer link as it renders: a markdown link in the embed, the bare address in the plain-text fallback (FR-475). */
const linkOf = (url: string, embed: boolean, s: Catalogue): string => (embed ? `[${s.viewerButton}](${url})` : url);

/** The lines of an entry as rendered: the link rides the asker's line; an entry without an asker keeps the link as its own last
 * line (spec 026). */
function valueLines(entry: Shown, embed: boolean, s: Catalogue): readonly string[] {
  const link = entry.link === undefined ? undefined : linkOf(entry.link, embed, s);
  return [...entry.lines, ...(entry.own === undefined ? (link === undefined ? [] : [link]) : [entry.own + (link === undefined ? '' : `${s.historySep}${link}`)])];
}

/** The reply for a community with no counted match: one sentence, no embed, no buttons (FR-556). */
export const historyEmpty = (lang: Lang): OutMessage => ({ text: stringsFor(lang).historyEmpty, buttons: [] });

/**
 * One page of the history as an embed with its plain-text twin (FR-475). The field name of an entry carries its ordinal in the
 * whole history, newest first, computed from the walk's snapshot total and the page offset (spec 026). The message has no buttons
 * here: the paging buttons are added by the paging of the message (FR-555).
 */
export function historyEmbed(page: HistoryPage, ctx: HistoryContext): OutMessage {
  const s = stringsFor(ctx.lang);
  if (page.items.length === 0) return historyEmpty(ctx.lang);
  const pages = historyPageCount(page.total);
  const shownPage = clampPage(ctx.page, pages);
  const footer = fill(s.boardPage, { page: shownPage, pages });
  const entries = page.items.map((entry, index) => shown(entry, ctx, page.total - (shownPage - 1) * HISTORY_PAGE_SIZE - index, s));
  const fields: EmbedField[] = entries.map((e) => ({ name: e.name, value: valueLines(e, true, s).join('\n') }));
  const text = [s.historyTitle, ...entries.flatMap((e) => [e.name, ...valueLines(e, false, s)]), footer].join('\n');
  return { text, buttons: [], embed: { color: COLOR, title: s.historyTitle, fields, footer } };
}

const buttonsOf = (page: number, pages: number, s: Catalogue): ButtonSpec[] => [
  { type: 'custom', customId: historyId('p', Math.max(1, page - 1)), label: s.boardPrev, style: 'primary', ...(page <= 1 ? { disabled: true } : {}) },
  { type: 'custom', customId: historyId('n', Math.min(pages, page + 1)), label: s.boardNext, style: 'primary', ...(page >= pages ? { disabled: true } : {}) },
];

/**
 * The history message of a page: the embed with Previous and Next (disabled on the first and the last page, as the leaderboard's) and,
 * when there is more than one page, the walk the shell remembers to page it (FR-555). An empty history is the one sentence alone.
 */
export function historyMessage(page: HistoryPage, ctx: HistoryContext, walk: HistoryTag): OutMessage {
  const s = stringsFor(ctx.lang);
  const view = historyEmbed(page, ctx);
  if (page.items.length === 0) return view;
  const pages = historyPageCount(page.total);
  return { ...view, buttons: buttonsOf(clampPage(ctx.page, pages), pages, s), ...(pages > 1 ? { history: walk } : {}) };
}

/** The pages shown after showing page `page`: a page fetched replaces the stack from its place on; a page shown again changes nothing. */
export const stackAfter = <T>(pages: readonly T[], page: number, fetched: T | undefined): readonly T[] =>
  fetched === undefined ? pages : [...pages.slice(0, page - 1), fetched];
