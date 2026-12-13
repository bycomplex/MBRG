// An in-process stand-in for Discord (spec 048 NFR-236, plan PD4): no network, no HTTP mocking library. Two forms:
// - `fakeDiscord` replaces the `DiscordOAuth` port itself (the pipeline tests);
// - `fakeFetch` replaces the platform `fetch` under the real port (the port tests).
// Tests only.
import type { DiscordFailure, DiscordOAuth, DiscordResult, DiscordUser } from '../../src/service/discord';

/** What a code is worth to the fake: a user, or a refusal of a given kind at the code exchange (default) or at the user read. */
export type FakeOutcome = { readonly user: DiscordUser } | { readonly failure: DiscordFailure; readonly at?: 'exchange' | 'user' };

export interface FakeDiscord extends DiscordOAuth {
  /** Every call, in order, with what the port received (a test checks the verifier travelled and no token was kept). */
  readonly calls: { readonly kind: 'exchange' | 'user'; readonly code?: string; readonly verifier?: string; readonly token?: string }[];
  /** Makes `code` give `outcome` once; a code never given is refused (Discord rejects an unknown code). */
  give(code: string, outcome: FakeOutcome): void;
}

export const fakeDiscord = (): FakeDiscord => {
  const codes = new Map<string, FakeOutcome>();
  const tokens = new Map<string, FakeOutcome>();
  const calls: FakeDiscord['calls'] = [];
  let counter = 0;
  return {
    calls,
    give(code, outcome) {
      codes.set(code, outcome);
    },
    exchange(code, verifier): Promise<DiscordResult<string>> {
      calls.push({ kind: 'exchange', code, verifier });
      const outcome = codes.get(code);
      codes.delete(code); // a code is single-use at Discord too
      if (outcome === undefined) return Promise.resolve({ ok: false, kind: 'refused' });
      if ('failure' in outcome && (outcome.at ?? 'exchange') === 'exchange') return Promise.resolve({ ok: false, kind: outcome.failure });
      counter += 1;
      const token = `PLANTED-ACCESS-TOKEN-${counter}`;
      tokens.set(token, outcome);
      return Promise.resolve({ ok: true, value: token });
    },
    user(token): Promise<DiscordResult<DiscordUser>> {
      calls.push({ kind: 'user', token });
      const outcome = tokens.get(token);
      if (outcome === undefined) return Promise.resolve({ ok: false, kind: 'refused' });
      if ('failure' in outcome) return Promise.resolve({ ok: false, kind: outcome.failure });
      return Promise.resolve({ ok: true, value: outcome.user });
    },
  };
};

export interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
  readonly redirect: string | undefined;
  readonly hasSignal: boolean;
}

/** A `fetch` that answers from a script and records what it was asked. A reply may be a function of the call. */
export const fakeFetch = (reply: (call: FetchCall) => Response | Promise<Response>): { readonly fetch: typeof fetch; readonly calls: FetchCall[] } => {
  const calls: FetchCall[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const call: FetchCall = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : undefined,
      redirect: init?.redirect,
      hasSignal: init?.signal instanceof AbortSignal,
    };
    calls.push(call);
    return Promise.resolve(reply(call));
  };
  return { fetch: impl as typeof fetch, calls };
};

export const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
