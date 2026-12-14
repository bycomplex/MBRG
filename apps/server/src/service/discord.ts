// The Discord OAuth2 port (spec 048 plan "Files": FR-820, FR-821, FR-841, NFR-234, NFR-236). Two calls over the platform's own
// `fetch` (no dependency): the code exchange gives an access token, the user read gives who the user is. Every call is cut at 5 s
// and every failure is one closed kind: nothing Discord sent (a body, a message, a token) is kept in a result or an error. The port
// holds no token: the caller passes the access token to `user` and drops it, and the refresh token of the reply is never read.
// Tests inject a fake `fetch` (or a fake port) so no network is used.

import { avatarRef } from '../core/auth';

/** How long one Discord call may take (the plan's 5 s). */
export const DISCORD_TIMEOUT_MS = 5_000;

/**
 * Why a call failed: `refused` (Discord answered with a client error: a used or wrong code, a refused grant), `timeout`,
 * `unreachable` (network error, redirect or a server error) and `malformed` (a reply that is not the expected JSON).
 */
export const DISCORD_FAILURES = ['refused', 'timeout', 'unreachable', 'malformed'] as const;
export type DiscordFailure = (typeof DISCORD_FAILURES)[number];

export type DiscordResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly kind: DiscordFailure };

/** What the server keeps of a Discord user (the `identify` scope, spec 048 definitions: Account) and nothing else. */
export interface DiscordUser {
  readonly id: string;
  /** The display name (`global_name`), or null when the user has none. */
  readonly displayName: string | null;
  readonly username: string;
  /** The avatar hash, or null. */
  readonly avatar: string | null;
}

export interface DiscordOAuth {
  /** Exchanges an authorisation code (with the PKCE verifier) for an access token. */
  exchange(code: string, verifier: string): Promise<DiscordResult<string>>;
  /** Reads the user the access token belongs to. The token is not kept. */
  user(accessToken: string): Promise<DiscordResult<DiscordUser>>;
}

export interface DiscordOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  /** The platform `fetch` (the default) or a stand-in of a test. */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const API = 'https://discord.com/api/v10';
const TOKEN_URL = `${API}/oauth2/token`;
const USER_URL = `${API}/users/@me`;
/** A reply longer than this is not read (the real ones are a few hundred bytes). */
const MAX_REPLY_BYTES = 65_536;
const MAX_TOKEN_LENGTH = 2_048;
const SNOWFLAKE = /^[0-9]{17,20}$/;

const failure = (kind: DiscordFailure): { readonly ok: false; readonly kind: DiscordFailure } => ({ ok: false, kind });

/** The text of a reply body, or undefined when it is over the bound. */
async function readBounded(response: Response): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_REPLY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function createDiscordOAuth(options: DiscordOptions): DiscordOAuth {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DISCORD_TIMEOUT_MS;

  /** One call: the parsed JSON object of a successful reply, or the closed kind of the failure. */
  const call = async (url: string, init: RequestInit): Promise<DiscordResult<Record<string, unknown>>> => {
    let text: string | undefined;
    try {
      const response = await doFetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (response.status >= 500) return failure('unreachable');
      if (response.status < 200 || response.status >= 300) return failure('refused');
      text = await readBounded(response);
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return failure(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable');
    }
    if (text === undefined) return failure('malformed');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return failure('malformed');
    }
    return isObject(parsed) ? { ok: true, value: parsed } : failure('malformed');
  };

  return {
    async exchange(code, verifier) {
      const form = new URLSearchParams({
        client_id: options.clientId,
        client_secret: options.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: options.redirectUri,
        code_verifier: verifier,
      });
      const reply = await call(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
      if (!reply.ok) return reply;
      const token = reply.value.access_token;
      if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH || reply.value.token_type !== 'Bearer') return failure('malformed');
      return { ok: true, value: token };
    },
    async user(accessToken) {
      const reply = await call(USER_URL, { method: 'GET', headers: { authorization: `Bearer ${accessToken}` } });
      if (!reply.ok) return reply;
      const { id, username, global_name: displayName, avatar } = reply.value;
      if (typeof id !== 'string' || !SNOWFLAKE.test(id) || typeof username !== 'string') return failure('malformed');
      if (displayName !== undefined && displayName !== null && typeof displayName !== 'string') return failure('malformed');
      return { ok: true, value: { id, displayName: displayName ?? null, username, avatar: avatarRef(avatar) } };
    },
  };
}
