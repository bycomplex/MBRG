// The followed matches (spec 012 FR-453, FR-456, FR-459, FR-460): one event stream per followed channel, every event announced once.
// An event is announced in this order: decode, fetch the public data it needs, post, then save the new last number. A failure
// before the save throws, the stream is re-opened after the backoff and the same event is tried again; an event whose number is
// not above the saved one is never announced again (a restart or a re-sent event). The bot never asks for a future round.
import { withEnglishNames } from '@mbrg/shared';
import type { PresentationData } from '@mbrg/shared';
import { readEvent } from '@mbrg/protocol';
import { COUNTDOWN_STEP, advanceFollow, buildAnnouncement, closedMessage, closesPhase, countdownMessage, endsFollowing, lateByMs, needOf, openPhaseSeconds, serverTimeOf } from '../core/announce';
import type { Extras, TimeAnchor } from '../core/announce';
import { IMAGE_WAIT_MS, imageLateLine, imageMissingLine } from '../core/capture';
import type { ImageMissReason, Missed } from '../core/capture';
import type { Lang } from '../core/language';
import type { ImageFile, OutMessage } from '../core/model';
import { nameBook } from '../core/names';
import type { NameBook } from '../core/names';
import { summarizeWinners } from '../core/results';
import type { SseFrame } from '../core/sse-parser';
import type { Boards } from './boards';
import { realAfter } from './capture';
import type { After, CaptureService } from './capture';
import { registerSent } from './boards';
import type { ServerClient } from './server-client';
import type { StateStore } from './state-file';
import { followStream, sleepMs } from './stream';

/** Posts and edits messages in a channel; each throws when it cannot. */
export interface Poster {
  /** Posts a message and gives the id of its first part, to edit it later (FR-465). */
  post(channelId: string, message: OutMessage): Promise<string | undefined>;
  /** Replaces the text and buttons of a message this poster posted. */
  edit(channelId: string, messageId: string, message: OutMessage): Promise<void>;
  /** Disables every button of a message this poster posted, leaving the rest as it is (FR-481). */
  disable(channelId: string, messageId: string): Promise<void>;
}

/** Runs `tick` every `ms` until the returned function is called. */
export type Every = (ms: number, tick: () => void) => () => void;

const captureImage = (kind: 'round' | 'final', round: number, data: Uint8Array): ImageFile => ({ name: `${kind}-${round}.png`, data });

const everyMs: Every = (ms, tick) => {
  const timer = setInterval(tick, ms);
  return () => clearInterval(timer);
};

export interface NamesProvider {
  /** `reply` (a person is waiting) waits 500 ms at most for the names file; `public` waits the normal client limit. */
  get(mapId: string, lang: Lang, wait?: NamesWait): Promise<NameBook>;
}

export type NamesWait = 'reply' | 'public';

/** How long a reply waits for a slow English names file before answering with the original names. */
export const NAMES_REPLY_WAIT_MS = 500;
/** How long a failed, timed-out or mismatched names file is not asked for again for the same map. */
export const NAMES_RETRY_MS = 60_000;

export interface NamesTiming {
  /** The bot's clock, injected by the tests. */
  readonly now?: () => number;
  /** The bot's one-shot timer, injected by the tests. */
  readonly after?: After;
}

/**
 * The names of the factions of a map, read once from its public presentation file and, for a built-in map, its English names
 * file. Both languages stay in the remembered map data, never the first caller's language. Unreadable presentation: numbers
 * only (not remembered). A missing names file is definitive; a failure, time-out or mismatched file is tried again after 60 s.
 * Never two names-file requests at once for the same map; a late result serves the next call.
 */
export function createNames(client: ServerClient, timing: NamesTiming = {}): NamesProvider {
  const now = timing.now ?? Date.now;
  const after = timing.after ?? realAfter;
  interface Known {
    data: PresentationData;
    readonly hasFlags: boolean;
    /** True once the English names file was merged or definitely absent; a temporary failure leaves it false. */
    namesSettled: boolean;
    /** Instant before which no new names-file request is made (after a failure, a time-out or a mismatch). */
    retryAt: number;
  }
  const cache = new Map<string, Known>();
  const reads = new Map<string, Promise<Known | undefined>>();
  const settles = new Map<string, Promise<void>>();
  async function knownOf(mapId: string): Promise<Known | undefined> {
    const known = cache.get(mapId);
    if (known !== undefined) return known;
    const pending = reads.get(mapId);
    if (pending !== undefined) return pending;
    const read: Promise<Known | undefined> = (async () => {
      const got = await client.presentation(mapId);
      // An unreadable presentation keeps the number fallback and shows the flag credit link (a credit too many is safer).
      if (!got.ok) return undefined;
      const made: Known = { data: got.value.data, hasFlags: got.value.hasFlags, namesSettled: false, retryAt: 0 };
      cache.set(mapId, made);
      return made;
    })().finally(() => reads.delete(mapId));
    reads.set(mapId, read);
    return read;
  }
  function requestNames(mapId: string, known: Known): Promise<void> {
    const pending = settles.get(mapId);
    if (pending !== undefined) return pending;
    const settle: Promise<void> = (async () => {
      const extra = await client.namesFile(mapId);
      if (extra.ok) {
        const merged = withEnglishNames(known.data, extra.value.file);
        if (merged !== known.data) {
          known.data = merged;
          known.namesSettled = true;
        } else {
          known.retryAt = now() + NAMES_RETRY_MS;
        }
      } else if (extra.failure.type === 'refused' && (extra.failure.error.kind === 'unknown-path' || extra.failure.error.kind === 'unknown-map')) {
        // The map has no English names file (or is a private map, whose names travel in presentation.json): definitive.
        known.namesSettled = true;
        known.retryAt = 0;
      } else {
        known.retryAt = now() + NAMES_RETRY_MS;
      }
    })().finally(() => settles.delete(mapId));
    settles.set(mapId, settle);
    return settle;
  }
  /** Waits at most `ms` for a pending names-file request; the request keeps running and serves the next call. */
  function waitAtMost(pending: Promise<void>, ms: number): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      let cancel: (() => void) | undefined;
      const finish = (): void => {
        if (done) return;
        done = true;
        cancel?.();
        resolve();
      };
      cancel = after(ms, finish);
      pending.then(finish, finish);
    });
  }
  return {
    async get(mapId, lang, wait: NamesWait = 'reply') {
      const known = await knownOf(mapId);
      if (known === undefined) return nameBook([], lang, true);
      if (!known.namesSettled && now() >= known.retryAt) {
        const pending = requestNames(mapId, known);
        if (wait === 'public') await pending;
        else await waitAtMost(pending, NAMES_REPLY_WAIT_MS);
      }
      return nameBook(known.data.factions, lang, known.hasFlags);
    },
  };
}

export interface FollowerOptions {
  readonly baseUrl: string;
  readonly client: ServerClient;
  readonly store: StateStore;
  readonly poster: Poster;
  /** The leaderboard messages that page: the final post is registered here once it is sent (FR-478, FR-480). */
  readonly boards: Boards;
  readonly names: NamesProvider;
  readonly viewerUrl: string | undefined;
  /** Spec 038: the round images; none: announcements are as before (FR-726). */
  readonly capture?: Pick<CaptureService, 'reveal' | 'request'> | undefined;
  readonly log: (code: string) => void;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The repeating timer of the countdown (injected by the tests). */
  readonly every?: Every;
  /** Spec 041 FR-754: the one-shot timer of the wait for a round image (injected by the tests). */
  readonly after?: After;
  /** The bot's clock in ms, to tell how late a countdown message is posted (spec 041 FR-756); injected by the tests. */
  readonly now?: () => number;
}

export interface Follower {
  follow(channelId: string): void;
  unfollow(channelId: string): void;
  /** Follows every channel of the saved state (the restart of FR-459). */
  followAll(): void;
  stopAll(): void;
  /** One frame of a channel's stream; exported for the tests of the order above. */
  handleFrame(channelId: string, frame: SseFrame): Promise<void>;
}

export function createFollower(options: FollowerOptions): Follower {
  const { client, store, poster, names, boards, log } = options;
  const running = new Map<string, AbortController>();
  const every = options.every ?? everyMs;
  const after = options.after ?? realAfter;
  const now = options.now ?? Date.now;
  /** The server instant and the bot's clock at the last event of each channel: how late a message is posted is measured against it. */
  const anchors = new Map<string, TimeAnchor>();
  interface Countdown {
    readonly cancel: () => void;
    readonly messageId: string;
    readonly base: OutMessage;
    /** The language the message was posted in: its countdown edits stay in that language. */
    readonly lang: Lang;
    /** The edit in flight, if any: at most one per message, and the closing edit goes after it. */
    pending: Promise<void> | undefined;
  }
  const countdowns = new Map<string, Countdown>();

  /** Stops the timer without touching the message (stream drop, stop, restart): it is never claimed closed. */
  function stopCountdown(channelId: string): void {
    countdowns.get(channelId)?.cancel();
    countdowns.delete(channelId);
  }

  /** The last edit of a message: its Predict button disabled. Waits for an edit in flight so the old label never lands after it. */
  function closeCountdown(channelId: string): void {
    const c = countdowns.get(channelId);
    if (c === undefined) return;
    stopCountdown(channelId);
    const previous = c.pending ?? Promise.resolve();
    void previous.then(async () => {
      try {
        await poster.edit(channelId, c.messageId, closedMessage(c.base, c.lang));
      } catch {
        // an edit that fails changes nothing and posts nothing
      }
    });
  }

  // FR-465: every second the Predict button of the open-phase message is edited with the seconds left, counted from the server's
  // schedule at receipt. A tick is skipped while the previous edit is still in flight (Discord allows about 5 edits per 5 s per
  // channel), so no more than one edit per message is ever queued. At zero or when an event closes the phase the button is
  // disabled. A failed edit is ignored; a stream drop or a stop leaves the message as it is.
  function startCountdown(channelId: string, messageId: string, base: OutMessage, seconds: number, lang: Lang): void {
    stopCountdown(channelId);
    let left = seconds;
    const c: Countdown = {
      messageId,
      base,
      lang,
      pending: undefined,
      cancel: every(COUNTDOWN_STEP * 1000, () => {
        left -= COUNTDOWN_STEP;
        if (left <= 0) return closeCountdown(channelId);
        if (c.pending !== undefined) return;
        const edit = (async () => {
          try {
            await poster.edit(channelId, messageId, countdownMessage(base, left, lang));
          } catch {
            // an edit that fails changes nothing and posts nothing
          } finally {
            c.pending = undefined;
          }
        })();
        c.pending = edit;
      }),
    };
    countdowns.set(channelId, c);
  }

  /**
   * Spec 045 FR-788, FR-789: an image that missed the wait joins the announcement it belongs to by one edit, whatever the channel follows
   * by then; without one, or when Discord refuses the edit, the announcement stays as text. One line says how it ended (FR-791).
   */
  async function addLateImage(
    late: {
      readonly shot: Promise<Uint8Array | undefined>;
      readonly kind: 'round' | 'final';
      readonly round: number;
      readonly mapId: string;
      readonly elapsed: () => number;
      readonly missed: () => Missed;
    },
    channelId: string,
    messageId: string | undefined,
    message: OutMessage,
  ): Promise<void> {
    const png = await late.shot;
    let reason: ImageMissReason | undefined;
    if (png === undefined) reason = late.missed();
    else if (messageId === undefined) reason = 'edit-failed';
    else {
      try {
        await poster.edit(channelId, messageId, { ...message, image: captureImage(late.kind, late.round, png) });
      } catch {
        reason = 'edit-failed';
      }
    }
    if (reason === undefined) log(imageLateLine(late.round, late.mapId, late.elapsed()));
    else log(imageMissingLine(late.round, late.mapId, reason, late.elapsed()));
  }

  async function extrasFor(channelId: string, matchId: string, need: ReturnType<typeof needOf>): Promise<Extras> {
    if (need.type === 'left') {
      const left = await client.livingAt(matchId, need.round);
      if (!left.ok) throw new Error('read-failed');
      return { left: left.value };
    }
    if (need.type === 'winners') {
      const correct = await client.correctPlayers(matchId, need.round, need.phase);
      if (!correct.ok) throw new Error('read-failed');
      return { winners: summarizeWinners(correct.value) };
    }
    if (need.type === 'board') {
      const rows = await client.leaderboard(matchId);
      if (!rows.ok) throw new Error('read-failed');
      return { board: rows.value };
    }
    return {};
  }

  async function handleFrame(channelId: string, frame: SseFrame): Promise<void> {
    const entry = store.get(channelId);
    if (entry === undefined) return;
    let json: unknown;
    try {
      json = JSON.parse(frame.data);
    } catch {
      log('frame-invalid');
      return;
    }
    const read = readEvent(json);
    if (read.status === 'invalid') {
      log('frame-invalid');
      return;
    }
    const seq = read.status === 'unknown' ? read.seq : read.event.seq;
    if (seq <= entry.lastSeq) return;
    // An event that closes or replaces the open phase ends its countdown.
    if (read.status === 'known' && closesPhase(read.event)) closeCountdown(channelId);
    if (read.status === 'unknown') {
      store.set(channelId, { ...entry, lastSeq: seq });
      return;
    }
    const { event } = read;
    // How late this event is handled against the last one (spec 041 FR-756): a wait for an image is not the server's time.
    const handledAt = now();
    const serverTime = serverTimeOf(event);
    const lateMs = lateByMs(anchors.get(channelId), handledAt, serverTime);
    if (serverTime !== undefined) anchors.set(channelId, { server: serverTime, bot: handledAt });
    // The server language is read at each event: a language change applies from the next message on, also in a running match.
    const lang = store.language(entry.community);
    // Spec 038 FR-717, FR-719: a received round is revealed, and its image is asked for at once (it runs while the announcement is read).
    // Spec 041 FR-753, FR-754: the announcement waits for it at most IMAGE_WAIT_MS from now, then goes out as it is.
    // Spec 045 FR-787, FR-788: an image that is later than that is added to the posted announcement when it comes.
    let shot: Promise<Uint8Array | undefined> | undefined;
    let limit: Promise<'late'> | undefined;
    let cancelLimit: (() => void) | undefined;
    let missed: Missed = 'failed';
    const elapsed = (): number => Math.max(0, Math.round(now() - handledAt));
    if (event.type === 'round-applied' && options.capture !== undefined) {
      options.capture.reveal(entry.matchId, event.round);
      shot = options.capture.request({ matchId: entry.matchId, mapId: entry.mapId, round: event.round, frame: 'round', lang }, (reason) => {
        missed = reason;
      });
      limit = new Promise<'late'>((resolve) => {
        cancelLimit = after(IMAGE_WAIT_MS, () => resolve('late'));
      });
    }
    // The finished match asks for its final image at once: it never holds the winner message, the board or the close of the channel.
    let finalShot: Promise<Uint8Array | undefined> | undefined;
    let finalMissed: Missed = 'failed';
    const finalRound = entry.appliedRounds;
    if (event.type === 'match-finished' && options.capture !== undefined) {
      finalShot = options.capture.request({ matchId: entry.matchId, mapId: entry.mapId, round: finalRound, frame: 'final', lang }, (reason) => {
        finalMissed = reason;
      });
    }
    let messages: OutMessage[];
    try {
      const extras = await extrasFor(channelId, entry.matchId, needOf(event, entry));
      const book = await names.get(entry.mapId, lang, 'public');
      messages = buildAnnouncement(event, { follow: entry, names: book, lang, ...(options.viewerUrl === undefined ? {} : { viewerUrl: options.viewerUrl }) }, extras);
    } catch (error) {
      cancelLimit?.();
      throw error;
    }
    const seconds = openPhaseSeconds(event, lateMs);
    const round = event.type === 'round-applied' ? event.round : 0;
    let image: ImageFile | undefined;
    let late: Promise<Uint8Array | undefined> | undefined;
    let without: ImageMissReason | undefined;
    if (shot !== undefined && limit !== undefined) {
      const first = await Promise.race([shot, limit]);
      cancelLimit?.();
      if (first === 'late') late = shot;
      else if (first === undefined) without = missed;
      else image = captureImage('round', round, first);
    }
    let firstId: string | undefined;
    for (const [i, message] of messages.entries()) {
      // The first label already shows the seconds when the schedule is known.
      const base = i === 0 && seconds !== undefined ? countdownMessage(message, seconds, lang) : message;
      let id: string | undefined;
      if (i === 0 && image !== undefined) {
        // FR-753, FR-755: the announcement carries its image; a post Discord refuses is made once more without it, never dropped.
        try {
          id = await poster.post(channelId, { ...base, image });
        } catch {
          log('image-post-failed');
          id = await poster.post(channelId, base);
          without = 'post-refused';
        }
      } else if (i === 0) {
        id = await poster.post(channelId, base);
      } else {
        // The primary announcement (i === 0) is already out; a follow-up failure must not replay the event and duplicate it.
        try {
          id = await poster.post(channelId, base);
        } catch {
          log('followup-post-failed');
          continue;
        }
      }
      if (i === 0) {
        firstId = id;
        // Only now is the announcement out: a post that threw makes the event come again, and nothing is edited for it (FR-790).
        if (without !== undefined) log(imageMissingLine(round, entry.mapId, without, elapsed()));
        if (late !== undefined) void addLateImage({ shot: late, kind: 'round', round, mapId: entry.mapId, elapsed, missed: () => missed }, channelId, id, base);
        if (finalShot !== undefined) void addLateImage({ shot: finalShot, kind: 'final', round: finalRound, mapId: entry.mapId, elapsed, missed: () => finalMissed }, channelId, id, base);
      }
      registerSent(boards, channelId, id, message);
    }
    // The channel may have been stopped or replaced while this event was being read and posted: then nothing is saved.
    const current = store.get(channelId);
    if (current === undefined || current.matchId !== entry.matchId) return;
    log('announced');
    if (endsFollowing(event)) {
      unfollow(channelId);
      return;
    }
    store.set(channelId, advanceFollow(current, event));
    const first = messages[0];
    if (seconds !== undefined && firstId !== undefined && first !== undefined) startCountdown(channelId, firstId, first, seconds, lang);
  }

  function follow(channelId: string): void {
    running.get(channelId)?.abort();
    const controller = new AbortController();
    running.set(channelId, controller);
    const entry = store.get(channelId);
    if (entry === undefined) return;
    void followStream({
      url: `${options.baseUrl}/matches/${encodeURIComponent(entry.matchId)}/events`,
      lastSeq: () => store.get(channelId)?.lastSeq ?? 0,
      onFrame: (frame) => handleFrame(channelId, frame),
      signal: controller.signal,
      sleep: options.sleep ?? sleepMs,
      log,
      onDrop: () => {
        stopCountdown(channelId);
        anchors.delete(channelId);
      },
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  function unfollow(channelId: string): void {
    running.get(channelId)?.abort();
    running.delete(channelId);
    stopCountdown(channelId);
    anchors.delete(channelId);
    store.retire(channelId);
  }

  return {
    follow,
    unfollow,
    followAll: () => store.channelIds().forEach(follow),
    stopAll() {
      for (const controller of running.values()) controller.abort();
      running.clear();
      for (const channelId of [...countdowns.keys()]) stopCountdown(channelId);
    },
    handleFrame,
  };
}
