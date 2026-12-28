// The paged leaderboard (spec 017 FR-477 to FR-483). Pure: the rows come in, the embed, its plain-text fallback and its paging buttons
// come out. Names come only from Discord (mentions) or the server's own row (FR-483). The title, sentences and labels are in strings.ts.
import type { LeaderboardRow } from '@mbrg/protocol';
import { boardId, mineId } from './custom-ids';
import type { Lang } from './language';
import type { BoardTag, ButtonSpec, OutMessage } from './model';
import { mentionOf, userIdOf } from './results';
import { fill, stringsFor } from './strings';
import type { StringKey } from './strings';

export const PAGE_SIZE = 10;
/** A leaderboard message pages for 5 minutes after it was posted (FR-481). */
export const BOARD_TTL_MS = 5 * 60 * 1000;
const COLOR = 0x9b59b6;
type Catalogue = Readonly<Record<StringKey, string>>;

/**
 * The three leaderboard messages:
 * - asker: the public reply of `/ff board`; only the member who ran it pages it, in place.
 * - final: the public post at the end of a match; no asker, each presser gets a private page.
 * - private: such a private page; it carries its match in its button ids and shows the presser's own line.
 */
export type BoardKind = 'asker' | 'final' | 'private';

export interface BoardOptions {
  readonly matchId: string;
  readonly kind: BoardKind;
  /** The language of the message: the server's for public posts, the member's for private pages. */
  readonly lang: Lang;
  /** The Discord user id whose "Your place" line is shown (the asker, or the member who pressed); none: no line. */
  readonly viewerId?: string;
}

export interface BoardView {
  /** The page shown, after clamping. */
  readonly page: number;
  readonly pages: number;
  readonly message: OutMessage;
}

export const pageCount = (rows: number): number => Math.max(1, Math.ceil(rows / PAGE_SIZE));

/** A page number into 1..pages (anything not a number is page 1). */
export function clampPage(page: number, pages: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.floor(page)), pages);
}

/** Who a row is: a Discord member is a mention; any other row shows the server's name, else "Player" (FR-483). */
function whoOf(row: LeaderboardRow, s: Catalogue): string {
  const userId = userIdOf(row.playerId);
  return userId !== undefined ? mentionOf(userId) : (row.name ?? s.playerFallback);
}

const lineOf = (row: LeaderboardRow, s: Catalogue): string => fill(s.boardRow, { rank: row.rank, who: whoOf(row, s), points: row.total });

function pagingButtons(page: number, pages: number, kind: BoardKind, matchId: string, s: Catalogue): ButtonSpec[] {
  const id = (dir: 'p' | 'n', target: number): string => (kind === 'private' ? mineId(dir, target, matchId) : boardId(dir, target));
  return [
    { type: 'custom', customId: id('p', Math.max(1, page - 1)), label: s.boardPrev, style: 'primary', ...(page <= 1 ? { disabled: true } : {}) },
    { type: 'custom', customId: id('n', Math.min(pages, page + 1)), label: s.boardNext, style: 'primary', ...(page >= pages ? { disabled: true } : {}) },
  ];
}

/** One page of the leaderboard, ranked by points (ties keep the server's order and rank). */
export function boardView(rows: readonly LeaderboardRow[], requestedPage: number, options: BoardOptions): BoardView {
  const s = stringsFor(options.lang);
  const title = s.boardTitle;
  if (rows.length === 0) {
    return { page: 1, pages: 1, message: { text: `${title}\n${s.boardEmpty}`, buttons: [], embed: { color: COLOR, title, description: s.boardEmpty, fields: [] } } };
  }
  const sorted = [...rows].sort((a, b) => b.total - a.total);
  const pages = pageCount(sorted.length);
  const page = clampPage(requestedPage, pages);
  const lines = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((row) => lineOf(row, s));
  const footer = fill(s.boardPage, { page, pages });
  let own: string | undefined;
  if (options.viewerId !== undefined) {
    const mine = sorted.find((r) => r.playerId === `discord:${options.viewerId}`);
    own = mine === undefined ? s.boardOwnNone : lineOf(mine, s);
  }
  const text = [title, ...lines, footer, ...(own === undefined ? [] : [`${s.boardOwnField}: ${own}`])].join('\n');
  const tag: BoardTag | undefined =
    options.kind === 'private' || pages === 1 ? undefined : options.kind === 'asker' && options.viewerId !== undefined ? { matchId: options.matchId, askerId: options.viewerId } : { matchId: options.matchId };
  return {
    page,
    pages,
    message: {
      text,
      buttons: pagingButtons(page, pages, options.kind, options.matchId, s),
      embed: { color: COLOR, title, description: lines.join('\n'), fields: own === undefined ? [] : [{ name: s.boardOwnField, value: own }], footer },
      ...(tag === undefined ? {} : { board: tag }),
    },
  };
}
