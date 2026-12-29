// Runs an action and gives the reply (spec 012 FR-451, FR-452, FR-454, FR-455, FR-457, FR-458, FR-463). The decisions are in the
// pure core; this only calls the server, the state and the follower. A member's first valid prediction makes them a player: there
// is no join (FR-463), the server creates the `discord:<id>` player from the credential and the local id.
// Languages: public messages use the server's language (read from the state at the moment of the message), private replies use the
// member's Discord language (`who.lang`); nothing here keeps a global current language.
import type { Action } from '../core/actions';
import { lobbyMessage } from '../core/announce';
import { boardView } from '../core/board';
import { historyMessage, stackAfter } from '../core/history';
import { rankingMessage, rankingUnavailable } from '../core/ranking';
import { mapSourceLine, nameBook } from '../core/names';
import { mapDisplayName, mapNameCandidates, resolveMapId } from '../core/map-names';
import type { HistoryPage, RankingOrder, RankingPage } from '@mbrg/protocol';
import { cleanDisplayName } from '../core/display-name';
import { DEFAULT_LANG } from '../core/language';
import type { Lang } from '../core/language';
import type { Reply, TimePeriod } from '../core/model';
import { matchCandidates } from '../core/text';
import type { Named } from '../core/text';
import { effectivePace, paceTiming } from '../core/paces';
import { chosenText, closedSentence, errorSentence, offerFor, openPhaseOf, resolveText, suggestionsFor } from '../core/predict';
import { fill, stringsFor } from '../core/strings';
import type { Followed } from '../core/state';
import type { NameBook } from '../core/names';
import type { CaptureService } from './capture';
import type { NamesProvider, Follower } from './follower';
import type { Failure, ServerClient } from './server-client';
import type { StateStore } from './state-file';

export interface HandlerOptions {
  readonly client: ServerClient;
  readonly store: StateStore;
  readonly follower: Follower;
  readonly names: NamesProvider;
  /** A fresh client request id for a creation (the server remembers it for a retry). */
  readonly newRequestId: () => string;
  /** The viewer's base address for the lobby link (spec 021); none: no link. */
  readonly viewerUrl?: string | undefined;
  /** Spec 038: the map images; none: images are off and the map command says so (FR-726). */
  readonly capture?: Pick<CaptureService, 'reveal' | 'request'> | undefined;
}

export interface Who {
  readonly channelId: string;
  readonly userId: string;
  /** What Discord shows for the member in this server (spec 022 FR-537); the handler cleans it before it leaves. Never logged or stored. */
  readonly displayName?: string;
  /** The member's language from their Discord locale: private replies and menus use it. None: English. */
  readonly lang?: Lang;
}

const text = (value: string): Reply => ({ type: 'text', text: value });
/**
 * The reply to a failure. For a creation (`creating`), a server that does not know `joinPolicy` or `community` (an older one:
 * `invalid-request` naming it) is "the server is unavailable": the bot never retries as an open match (spec 018 FR-505) nor without the
 * community key (spec 024 PD6).
 */
const failed = (failure: Failure, lang: Lang, creating = false): Reply => {
  const s = stringsFor(lang);
  if (failure.type === 'down') return text(s.serverDown);
  if (creating && failure.error.kind === 'invalid-request' && (failure.error.items?.includes('joinPolicy') === true || failure.error.items?.includes('community') === true)) return text(s.serverDown);
  return text(errorSentence(failure.error, lang));
};

export function createHandler(options: HandlerOptions): (action: Action, who: Who) => Promise<Reply> {
  const { client, store, follower, names } = options;

  async function submit(entry: Followed, who: Who, kind: 'victim' | 'absorber', round: number, faction: number, lang: Lang): Promise<Reply> {
    // The display name goes with every prediction so a change is picked up (spec 022 FR-537, FR-539); nothing valid left: none is sent.
    const name = cleanDisplayName(who.displayName);
    const sent = await client.submit(entry.matchId, { kind, round, faction, playerId: who.userId, ...(name === undefined ? {} : { name }) });
    if (!sent.ok) return failed(sent.failure, lang);
    return text(chosenText(await names.get(entry.mapId, lang, 'reply'), faction, lang));
  }

  /** A history page as the public message: the faction names of each map shown (a map no longer served has none: the number shows). */
  async function historyReply(page: HistoryPage, number: number, pages: readonly HistoryPage[], community: string, who: Who): Promise<Reply> {
    const lang = store.language(community);
    const books = new Map<string, NameBook>();
    await Promise.all(
      [...new Set(page.items.map((item) => item.mapId))].map(async (mapId) => {
        books.set(mapId, await names.get(mapId, lang, 'reply'));
      }),
    );
    const message = historyMessage(page, { page: number, lang, book: (mapId) => books.get(mapId) ?? nameBook([], lang), viewerUrl: options.viewerUrl }, { askerId: who.userId, community, pages });
    return { type: 'channel', messages: [message] };
  }

  /** A ranking page as the public message; the last row of the page before it (from the stack) tells where the unranked tail begins. */
  function rankingReply(page: RankingPage, number: number, pages: readonly RankingPage[], order: RankingOrder, period: TimePeriod | undefined, community: string, who: Who): Reply {
    const lang = store.language(community);
    const previous = pages[number - 2]?.items.at(-1);
    const message = rankingMessage(page, order, { page: number, lang, ...(previous === undefined ? {} : { previous }) }, { askerId: who.userId, community, order, ...(period === undefined ? {} : { period }), pages });
    return { type: 'channel', messages: [message] };
  }

  // Spec 044 FR-783: the territory count of each map, read once (a map that could not be read is asked again next time).
  const territoryCounts = new Map<string, number>();
  async function territoriesOf(mapId: string): Promise<number | undefined> {
    const known = territoryCounts.get(mapId);
    if (known !== undefined) return known;
    const read = await client.territories(mapId);
    if (read !== undefined) territoryCounts.set(mapId, read);
    return read;
  }

  return async (action, who) => {
    const entry = store.get(who.channelId);
    const userLang = who.lang ?? DEFAULT_LANG;
    const user = stringsFor(userLang);
    switch (action.do) {
      case 'say':
        return text(action.text);
      case 'set-language': {
        store.setLanguage(action.community, action.language);
        if (entry !== undefined && entry.community === undefined) store.set(who.channelId, { ...entry, community: action.community });
        const language = action.language === 'en' ? user.langNameEnglish : user.langNameSpanish;
        return text(fill(user.languageSet, { language }));
      }
      case 'create': {
        const serverLang = store.language(action.community);
        const s = stringsFor(serverLang);
        const config = await client.config();
        if (!config.ok) return failed(config.failure, serverLang);
        if (!config.value.enabled) return text(s.createDisabled);
        const mapId = resolveMapId(config.value.maps, action.mapId, serverLang);
        if (mapId === undefined) return text(s.unknownMap);
        // Spec 044: with images on, a fast match on a map with thousands of territories is made as normal (its round image would not be ready in time).
        let pace = action.pace;
        if (pace === 'fast' && options.capture !== undefined) pace = effectivePace(pace, await territoriesOf(mapId));
        // Spec 052 FR-988: read before the match exists, so nothing is announced while it loads; unreadable: no line.
        const source = await client.mapSource(mapId);
        const made = await client.create({ mapId, timing: paceTiming(pace, config.value), requestId: options.newRequestId(), community: action.community });
        if (!made.ok) return failed(made.failure, serverLang, true);
        // Two creations at once in one channel: the second finds the channel taken and creates nothing more.
        if (store.get(who.channelId) !== undefined) return text(s.alreadyFollowing);
        const { matchId, hostToken, match } = made.value;
        store.set(who.channelId, { matchId, mapId: match.mapId, hostToken, lastSeq: match.lastSeq, appliedRounds: 0, forcedRound: 0, creatorId: who.userId, community: action.community });
        follower.follow(who.channelId);
        const note = pace === action.pace ? undefined : s.paceLifted;
        const credit = source === undefined ? undefined : mapSourceLine(source, serverLang);
        return { type: 'channel', messages: [lobbyMessage(matchId, match.mapId, options.viewerUrl, note, credit, serverLang)] };
      }
      case 'start': {
        if (entry === undefined) return text(user.notFollowing);
        const started = await client.start(entry.matchId, entry.hostToken);
        return started.ok ? text(user.started) : failed(started.failure, userLang);
      }
      case 'stop':
        if (entry === undefined) return text(user.notFollowing);
        follower.unfollow(who.channelId);
        return { type: 'channel', messages: [{ text: stringsFor(store.language(entry.community)).stopped, buttons: [] }] };
      case 'map': {
        // FR-720: the last revealed round of the followed match, the whole map; round 0 (the starting map) when none is revealed yet (FR-721).
        if (entry === undefined) return text(user.notFollowing);
        if (options.capture === undefined) return text(user.mapUnavailable);
        options.capture.reveal(entry.matchId, entry.appliedRounds);
        const png = await options.capture.request({ matchId: entry.matchId, mapId: entry.mapId, round: entry.appliedRounds, frame: 'full', lang: store.language(entry.community) });
        return png === undefined ? text(user.mapUnavailable) : { type: 'image', image: { name: `map-${entry.appliedRounds}.png`, data: png } };
      }
      case 'board': {
        // The followed match, or else the last one the channel had (FR-466).
        const shown = entry ?? store.last(who.channelId);
        if (shown === undefined) return text(user.notFollowing);
        const lang = store.language(shown.community);
        const rows = await client.leaderboard(shown.matchId);
        if (!rows.ok) return failed(rows.failure, lang);
        // Page 1 for the member who asked: only they page it (FR-477, FR-480).
        return { type: 'channel', messages: [boardView(rows.value, 1, { matchId: shown.matchId, kind: 'asker', viewerId: who.userId, lang }).message] };
      }
      case 'board-page': {
        // Every press reads the board again: the page is clamped if it changed meanwhile (edge case of the spec).
        const privatePage = action.mode !== 'asker';
        const lang = privatePage ? userLang : store.language(entry?.community ?? store.last(who.channelId)?.community);
        const rows = await client.leaderboard(action.matchId);
        // On the asker's public board a failed read is answered by a private follow-up, so it speaks the member's language.
        if (!rows.ok) return failed(rows.failure, userLang);
        const kind = action.mode === 'asker' ? 'asker' : 'private';
        return { type: 'channel', messages: [boardView(rows.value, action.page, { matchId: action.matchId, kind, viewerId: who.userId, lang }).message] };
      }
      case 'history': {
        // One request, whatever the answer: an outage or a refusal is "unavailable" for the member alone, never retried (FR-558).
        const first = await client.history({ community: action.community, playerId: who.userId });
        return first.ok ? historyReply(first.value, 1, [first.value], action.community, who) : text(user.historyUnavailable);
      }
      case 'ranking': {
        // One request, whatever the answer: an outage or a refusal (an older server included) is "unavailable" for the member alone, never retried (FR-571).
        const first = await client.ranking({ community: action.community, order: action.order, ...(action.period === undefined ? {} : { period: action.period }), playerId: who.userId });
        return first.ok ? rankingReply(first.value, 1, [first.value], action.order, action.period, action.community, who) : rankingUnavailable(userLang);
      }
      case 'ranking-page': {
        // Back to a page already shown (no cursor): the same data, the same snapshot, nothing asked of the server.
        if (action.cursor === undefined) {
          const shown = action.pages[action.page - 1];
          return shown === undefined ? text(user.errUnexpected) : rankingReply(shown, action.page, action.pages, action.order, action.period, action.community, who);
        }
        const next = await client.ranking({ community: action.community, order: action.order, ...(action.period === undefined ? {} : { period: action.period }), playerId: who.userId, cursor: action.cursor });
        if (!next.ok) return rankingUnavailable(userLang);
        return rankingReply(next.value, action.page, stackAfter(action.pages, action.page, next.value), action.order, action.period, action.community, who);
      }
      case 'history-page': {
        // Back to a page already shown (no cursor): the same data, the same snapshot, nothing asked of the server.
        if (action.cursor === undefined) {
          const shown = action.pages[action.page - 1];
          return shown === undefined ? text(user.errUnexpected) : historyReply(shown, action.page, action.pages, action.community, who);
        }
        const next = await client.history({ community: action.community, playerId: who.userId, cursor: action.cursor });
        if (!next.ok) return text(user.historyUnavailable);
        return historyReply(next.value, action.page, stackAfter(action.pages, action.page, next.value), action.community, who);
      }
      case 'predict-open':
      case 'predict-text':
      case 'find': {
        if (entry === undefined) return text(user.notFollowing);
        const match = await client.match(entry.matchId);
        if (!match.ok) return failed(match.failure, userLang);
        const open = openPhaseOf(match.value);
        if (!open.open) return text(closedSentence(open.reason, userLang));
        const book = await names.get(entry.mapId, userLang, 'reply');
        if (action.do === 'predict-open') return offerFor(open, book, userLang);
        const typed = action.do === 'find' ? action : action as Extract<Action, { do: 'predict-text' }>;
        // A window typed for another phase than the open one (the phase moved on) finds nothing to choose from.
        if (action.do === 'find' && (open.kind !== action.kind || open.round !== action.round)) return text(user.errClosed);
        const resolved = resolveText(open, book, typed.text, userLang);
        return resolved.type === 'one' ? submit(entry, who, open.kind, open.round, resolved.faction, userLang) : resolved.reply;
      }
      case 'choose':
        return entry === undefined ? text(user.notFollowing) : submit(entry, who, action.kind, action.round, action.faction, userLang);
      case 'suggest': {
        if (action.option === 'map') {
          const config = await client.config();
          const maps = config.ok ? config.value.maps : [];
          const candidates: Named[] = maps.map((id, i) => {
            const name = mapDisplayName(id, userLang);
            const alt = mapNameCandidates(id, userLang).filter((text) => text !== name);
            return { id: i + 1, name, ...(alt.length === 0 ? {} : { alt }) };
          });
          return { type: 'suggest', choices: matchCandidates(action.text, candidates).map((m) => ({ name: m.name, value: maps[m.id - 1] ?? m.name })) };
        }
        if (entry === undefined) return { type: 'suggest', choices: [] };
        const match = await client.match(entry.matchId);
        const open = match.ok ? openPhaseOf(match.value) : undefined;
        if (open === undefined || !open.open) return { type: 'suggest', choices: [] };
        return suggestionsFor(open.candidates, await names.get(entry.mapId, userLang, 'reply'), action.text);
      }
    }
  };
}
