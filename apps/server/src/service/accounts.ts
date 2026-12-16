// The account service (spec 048 plan "Files": FR-816..FR-828, FR-833, FR-840, FR-841, NFR-232, NFR-233). It owns the sign-in
// flow (start, callback), the session read of stage 1, who-am-I, sign-out and account deletion, over the store and the Discord
// port. Rules:
// - Tokens (a state, a PKCE verifier, a browser binding, a session) are 256-bit texts drawn through `secret.ts`, one draw each;
//   only their digests are stored (NFR-231, NFR-232). A cookie value is never logged or put in a reply body.
// - The Discord access token lives in one local variable of `callback` and is dropped there (FR-841); no refresh token is read.
// - A storage failure is `unavailable` for a command and "signed out" for a session read that the route does not need.
// - The log gets closed events only (FR-840): no id, token, code or secret.

import { createHash } from 'node:crypto';
import { DISCORD_NAMESPACE, errorReply, playerIdOf } from '@mbrg/protocol';
import type { ErrorReply, ProfileReply, SignInCode } from '@mbrg/protocol';
import {
  PENDING_COOKIE,
  PENDING_MS,
  PENDING_SECONDS,
  SESSION_COOKIE,
  TOKEN_BYTES,
  authorizeUrl,
  clearCookie,
  cookieSecure,
  cookieValue,
  displayName,
  isAdmin,
  maxAgeSeconds,
  pkceChallenge,
  returnPath,
  sessionExpiry,
  setCookie,
  tokenText,
  viewerTarget,
} from '../core/auth';
import type { CookieScope } from '../core/auth';
import { profileOf } from '../core/profile';
import type { Clock } from '../clock';
import type { LogSink } from '../http/log';
import { drawBytes } from '../secret';
import type { RandomBytes } from '../secret';
import { StoreError } from '../store/store';
import type { Store } from '../store/store';
import type { DiscordFailure, DiscordOAuth } from './discord';
import { credentialDigest, sameDigest } from './ids';
import type { AccountSettings, SignInSettings } from './settings';
import type { SchedulerHandle } from './scheduler';
import type { Scheduler } from './scheduler';

/** The signed-in account of a request, as stage 1 reads it. `digest` identifies the session (never the token). */
export interface Session {
  readonly discordId: string;
  readonly name: string;
  readonly avatar: string | null;
  readonly admin: boolean;
  readonly digest: string;
}

/** A session read: storage failing is not "signed out" (a route that needs the account answers `unavailable`). */
export type SessionRead = { readonly ok: true; readonly session: Session | undefined } | { readonly ok: false };

/** What a flow gives the pipeline: a redirect or a body, with the cookies to write; or an error reply. */
export type FlowOutcome<T> = { readonly ok: true; readonly reply: T } | { readonly ok: false; readonly error: ErrorReply };

export interface Redirect {
  readonly location: string;
  readonly cookies: readonly string[];
}

/** The request values the callback reads: the query members and the `Cookie` header, as received. */
export interface CallbackRequest {
  readonly code: string | undefined;
  readonly state: string | undefined;
  /** Discord's `error` member (the user refused, for example). */
  readonly error: string | undefined;
  readonly cookies: string | undefined;
}

export interface AccountService {
  /** Whether sign-in is on (the four OAuth settings are present). */
  readonly enabled: boolean;
  /** Stage 1: the live session of a `Cookie` header, or none. One indexed read; nothing is read while sign-in is off. */
  sessionOf(cookies: string | undefined): SessionRead;
  /** `GET /auth/start` (FR-819): where to send the browser, and the cookie that binds the sign-in to it. */
  start(returnTo: string | undefined): FlowOutcome<Redirect>;
  /** `GET /auth/callback` (FR-820, FR-821, FR-822): always a redirect to the viewer, with or without a session. */
  callback(request: CallbackRequest): Promise<FlowOutcome<Redirect>>;
  /** `POST /auth/signout` (FR-826): revokes the session of the cookie, if any, and clears the cookie. */
  signOut(cookies: string | undefined): FlowOutcome<readonly string[]>;
  /** `POST /account/delete` (FR-827): deletes the account and every one of its sessions, and clears the cookie. */
  deleteAccount(session: Session): FlowOutcome<readonly string[]>;
  /**
   * `GET /account/profile` (spec 049 FR-852..FR-857): the profile of the account of `session` and of no other, from its finished
   * matches. `unauthorized` when the account is gone (deleted since the session was read); a failing store is `unavailable`.
   */
  profile(session: Session): FlowOutcome<ProfileReply>;
  /** Arms the purge of expired sessions and pending sign-ins (NFR-233); `close` disarms it. */
  startPurge(): void;
  /** Runs one purge now; returns how many rows went. */
  purge(): { readonly sessions: number; readonly pendings: number };
  close(): void;
}

export interface AccountOptions {
  readonly store: Store;
  readonly clock: Clock;
  readonly settings: AccountSettings;
  /** The Discord port; none: a sign-in cannot complete (the pipeline tests that never reach Discord). */
  readonly discord?: DiscordOAuth;
  readonly random?: RandomBytes;
  readonly log?: LogSink;
  /** Arms the purge (the real scheduler of `main.ts`); none: `purge` only runs when called. */
  readonly scheduler?: Scheduler;
}

/** How often the purge runs: far inside "at least daily" (NFR-233), and it is a read-free sweep of two indexed deletes. */
export const PURGE_EVERY_MS = 60 * 60 * 1000;
const RETRY_MS = 3_000;

const sha256 = (ascii: string): Uint8Array => new Uint8Array(createHash('sha256').update(ascii, 'ascii').digest());
const wholeMs = (value: number): number => Math.floor(value);

const unavailable = errorReply('unavailable');
const noSession: SessionRead = { ok: true, session: undefined };

/** A storage failure (never a programming error): the only throw the flows turn into `unavailable`. */
const isStorageFailure = (error: unknown): boolean => error instanceof StoreError && (error.code === 'store-failure' || error.code === 'database-locked');

export function createAccountService(options: AccountOptions): AccountService {
  const { store, clock, settings } = options;
  const signIn: SignInSettings | undefined = settings.signIn;
  const random = options.random;
  const log: LogSink = options.log ?? (() => undefined);
  const scope: CookieScope | undefined = signIn === undefined ? undefined : { path: signIn.cookiePath, secure: cookieSecure(signIn.viewerOrigin) };
  /** A fresh token text: its own draw of 32 bytes (FR-314: one call of the source per value). */
  const draw = (): string => tokenText(drawBytes(TOKEN_BYTES, random));
  const guarded = <T>(run: () => T): FlowOutcome<T> => {
    try {
      return { ok: true, reply: run() };
    } catch (error) {
      if (isStorageFailure(error)) return { ok: false, error: unavailable };
      throw error;
    }
  };

  const sessionOf = (cookies: string | undefined): SessionRead => {
    if (signIn === undefined) return noSession;
    const token = cookieValue(cookies, SESSION_COOKIE);
    if (token === undefined) return noSession;
    const digest = credentialDigest(token);
    try {
      const row = store.sessionByDigest(digest, wholeMs(clock.now()));
      if (row === undefined || !sameDigest(row.tokenDigest, digest)) return noSession;
      return { ok: true, session: { discordId: row.discordId, name: row.name, avatar: row.avatar, admin: isAdmin(settings.adminIds, row.discordId), digest } };
    } catch (error) {
      if (isStorageFailure(error)) return { ok: false };
      throw error;
    }
  };

  const start = (returnTo: string | undefined): FlowOutcome<Redirect> => {
    if (signIn === undefined || scope === undefined) return { ok: false, error: errorReply('sign-in-disabled') };
    const state = draw();
    const verifier = draw();
    const binding = draw();
    const now = wholeMs(clock.now());
    const stored = guarded(() =>
      store.transaction(() =>
        store.insertPending({
          stateDigest: credentialDigest(state),
          browserDigest: credentialDigest(binding),
          verifier,
          returnTo: returnPath(returnTo),
          expiresMs: now + PENDING_MS,
        }),
      ),
    );
    if (!stored.ok) return stored;
    const location = authorizeUrl({ clientId: signIn.clientId, redirectUri: signIn.redirectUri, state, challenge: pkceChallenge(verifier, sha256) });
    return { ok: true, reply: { location, cookies: [setCookie(PENDING_COOKIE, binding, scope, PENDING_SECONDS)] } };
  };

  const callback = async (request: CallbackRequest): Promise<FlowOutcome<Redirect>> => {
    if (signIn === undefined || scope === undefined) return { ok: false, error: errorReply('sign-in-disabled') };
    const back = (code: SignInCode, path = '/', detail?: DiscordFailure): FlowOutcome<Redirect> => {
      log(detail === undefined ? { event: 'sign-in-failed', code } : { event: 'sign-in-failed', code, discord: detail });
      return { ok: true, reply: { location: viewerTarget(signIn.viewerOrigin, path, code), cookies: [clearCookie(PENDING_COOKIE, scope)] } };
    };
    const binding = cookieValue(request.cookies, PENDING_COOKIE);
    const state = request.state;
    // No usable state or no browser binding: nothing to look up (and nothing to consume).
    if (state === undefined || binding === undefined || !/^[A-Za-z0-9_-]{43}$/.test(state)) return back('state');
    const taken = guarded(() => store.transaction(() => store.takePending(credentialDigest(state), wholeMs(clock.now()))));
    if (!taken.ok) return back('unavailable');
    const pending = taken.reply;
    // Unknown, used, expired, or started in another browser: the same code, whatever the reason (FR-821).
    if (pending === undefined || !sameDigest(pending.browserDigest, credentialDigest(binding))) return back('state');
    if (request.error !== undefined) return back('denied', pending.returnTo);
    if (request.code === undefined || request.code.length === 0 || request.code.length > 512 || options.discord === undefined) return back('state', pending.returnTo);
    const exchanged = await options.discord.exchange(request.code, pending.verifier);
    if (!exchanged.ok) return back('discord', pending.returnTo, exchanged.kind);
    const found = await options.discord.user(exchanged.value);
    // The access token is not used again and goes out of scope with this call (FR-841).
    if (!found.ok) return back('discord', pending.returnTo, found.kind);
    const token = draw();
    const now = wholeMs(clock.now());
    const expires = sessionExpiry(now, settings.sessionDays);
    const oldToken = cookieValue(request.cookies, SESSION_COOKIE);
    const saved = guarded(() =>
      store.transaction(() => {
        store.putAccount({ discordId: found.value.id, name: displayName(found.value.displayName, found.value.username), avatar: found.value.avatar }, now);
        // A session the browser already holds is revoked in this same transaction (FR-822: no session fixation).
        if (oldToken !== undefined) store.revokeSession(credentialDigest(oldToken));
        store.insertSession(credentialDigest(token), found.value.id, expires);
      }),
    );
    if (!saved.ok) return back('unavailable', pending.returnTo);
    log({ event: 'sign-in-ok' });
    return {
      ok: true,
      reply: {
        location: viewerTarget(signIn.viewerOrigin, pending.returnTo),
        cookies: [setCookie(SESSION_COOKIE, token, scope, maxAgeSeconds(expires, now)), clearCookie(PENDING_COOKIE, scope)],
      },
    };
  };

  const signOut = (cookies: string | undefined): FlowOutcome<readonly string[]> => {
    if (signIn === undefined || scope === undefined) return { ok: false, error: errorReply('sign-in-disabled') };
    const token = cookieValue(cookies, SESSION_COOKIE);
    const done = guarded(() => {
      if (token !== undefined) store.transaction(() => store.revokeSession(credentialDigest(token)));
    });
    return done.ok ? { ok: true, reply: [clearCookie(SESSION_COOKIE, scope)] } : done;
  };

  const deleteAccount = (session: Session): FlowOutcome<readonly string[]> => {
    if (signIn === undefined || scope === undefined) return { ok: false, error: errorReply('sign-in-disabled') };
    const done = guarded(() => store.transaction(() => store.deleteAccount(session.discordId)));
    if (!done.ok) return done;
    log({ event: 'account-deleted' });
    return { ok: true, reply: [clearCookie(SESSION_COOKIE, scope)] };
  };

  const profile = (session: Session): FlowOutcome<ProfileReply> => {
    if (signIn === undefined) return { ok: false, error: errorReply('sign-in-disabled') };
    // The account row is read again (not the session's copy): a deleted account is `unauthorized` and the name and avatar are the
    // ones it has now. The player id is built from the session's own Discord id: no request value reaches the store (FR-853).
    const read = guarded(() => {
      const account = store.getAccount(session.discordId);
      if (account === undefined) return undefined;
      const data = store.playerProfileData(playerIdOf(DISCORD_NAMESPACE, account.discordId));
      return profileOf(account, data.matches, data.totals);
    });
    if (!read.ok) return read;
    return read.reply === undefined ? { ok: false, error: errorReply('unauthorized') } : { ok: true, reply: read.reply };
  };

  const purge = (): { readonly sessions: number; readonly pendings: number } => store.transaction(() => store.purgeAuth(wholeMs(clock.now())));

  const timer: { handle?: SchedulerHandle } = {};
  let closed = false;
  const arm = (at: number): void => {
    if (options.scheduler === undefined || closed) return;
    if (timer.handle !== undefined) options.scheduler.cancel(timer.handle);
    timer.handle = options.scheduler.at(at, run);
  };
  function run(): void {
    delete timer.handle;
    try {
      purge();
      arm(wholeMs(clock.now()) + PURGE_EVERY_MS);
    } catch {
      arm(wholeMs(clock.now()) + RETRY_MS);
    }
  }

  return {
    enabled: signIn !== undefined,
    sessionOf,
    start,
    callback,
    signOut,
    deleteAccount,
    profile,
    startPurge() {
      if (signIn !== undefined) run();
    },
    purge,
    close() {
      closed = true;
      if (timer.handle !== undefined) options.scheduler?.cancel(timer.handle);
      delete timer.handle;
    },
  };
}

/** The account service of a server whose sign-in is off: nothing is read, every flow answers `sign-in-disabled`. */
const refusedFlow = { ok: false, error: errorReply('sign-in-disabled') } as const;
export const DISABLED_ACCOUNTS: AccountService = Object.freeze({
  enabled: false,
  sessionOf: () => noSession,
  start: () => refusedFlow,
  callback: () => Promise.resolve(refusedFlow),
  signOut: () => refusedFlow,
  deleteAccount: () => refusedFlow,
  profile: () => refusedFlow,
  startPurge: () => undefined,
  purge: () => ({ sessions: 0, pendings: 0 }),
  close: () => undefined,
});
