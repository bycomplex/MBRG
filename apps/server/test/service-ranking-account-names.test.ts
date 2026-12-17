import { errorReply } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import type { PublicState } from '@mbrg/protocol';
import type { CoreMatch } from '../src/core/view';
import type { ResultRow } from '../src/core/scoring';
import { openStore } from '../src/store/sqlite';
import { StoreError } from '../src/store/store';
import type { Store } from '../src/store/store';
import { serviceHarness } from './helpers/service-harness';
import type { Harness } from './helpers/service-harness';

// Follow-up of spec 048 (finding 3): a player who signed in with Discord on the web and joined a bot match is `discord:<id>` with an
// account and no client name, so the community ranking showed them without a name. The ranking now falls back to the account's
// display name, read live from `accounts` for the page's rows only (as the avatars of spec 049 are): never stored, gone with the account.

const DIGEST = (c: string): string => c.repeat(64);
const SECRET = Uint8Array.from({ length: 32 }, (_, i) => (i * 11 + 5) % 256);
const T0 = 1_699_000_000_000;
const KEY = '4f5e6d7c8b9a4f5e6d7c8b9a4f5e6d7c8b9a4f5e6d7c8b9a4f5e6d7c8b9a4f5e';
const state = (round: number): PublicState => ({ mode: 'classic', round, owners: [[1, 10], [2, 10], [3, 10]] });
const id = (c: string, n = 1): string => `${c.repeat(15)}${String(n)}`;

const ANA = '123456789012345678';
const BEN = '223456789012345678';
const CAL = '323456789012345678';
const DAN = '423456789012345678';
const player = (discordId: string): string => `discord:${discordId}`;

const put = (store: Store, matchId: string, namespace: string, at: number): void => {
  const match: CoreMatch = {
    matchId,
    mapId: 'dev',
    mapDigest: DIGEST('a'),
    totalRounds: 5,
    timing: { i: 120, l1: 30, l2: 10 },
    commitment: DIGEST('c'),
    stage: 'finished',
    appliedRounds: 5,
    state: state(5),
    stateDigest: DIGEST('d'),
    lastSeq: 1,
    createdAt: T0,
    lastStepMs: at,
    anchors: null,
    winner: 10,
  };
  store.transaction(() => {
    store.insertMatch({ match, secret: SECRET, hostTokenDigest: DIGEST('b') });
    store.insertClientMatch(matchId, namespace);
    store.insertCommunity(matchId, KEY);
  });
};
const victim = (playerId: string, points: number): ResultRow => ({ playerId, kind: 'victim', round: 1, choice: 3, correct: points > 0, points });
const results = (store: Store, matchId: string, rows: readonly ResultRow[]): void => {
  store.transaction(() => store.putResults(matchId, rows));
};
const account = (store: Store, discordId: string, name: string): void => {
  store.transaction(() => store.putAccount({ discordId, name, avatar: null }, T0));
};

/** A store wrapper that records the arguments of every `accountNames` call. */
const recording = (store: Store): { store: Store; accountCalls: string[][] } => {
  const accountCalls: string[][] = [];
  const wrapped: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(store)) {
    wrapped[name] =
      name === 'accountNames'
        ? (ids: readonly string[]) => {
            accountCalls.push([...ids]);
            return store.accountNames(ids);
          }
        : typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(store)
          : value;
  }
  return { store: wrapped as unknown as Store, accountCalls };
};

const read = (h: Harness, namespace: string, parts: Record<string, unknown> = {}): ReturnType<Harness['service']['ranking']> =>
  h.service.ranking({ namespace, community: KEY, order: 'points', limit: 500, ...parts } as Parameters<Harness['service']['ranking']>[0]);

const namesOf = (out: ReturnType<Harness['service']['ranking']>): Record<string, string | undefined> => {
  if (!out.ok) throw new Error('the read refused');
  return Object.fromEntries(out.reply.items.map((row) => [row.playerId, row.name]));
};

describe('048 follow-up: the community ranking names a web-signed-in player from the account', () => {
  it('names a discord player with no client name by the account display name', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'discord', T0 + 1000);
    results(store, id('a'), [victim(player(ANA), 3), victim(player(BEN), 1)]);
    account(store, ANA, 'Ana Web');
    const h = serviceHarness({ store });
    expect(namesOf(read(h, 'discord'))).toStrictEqual({ [player(ANA)]: 'Ana Web', [player(BEN)]: undefined });
    h.close();
    store.close();
  });

  it('a client name of a counted match wins over the account name, and the account only fills the players with none', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'discord', T0 + 1000);
    results(store, id('a'), [victim(player(ANA), 3), victim(player(BEN), 1)]);
    store.transaction(() => store.putClientName(id('a'), player(ANA), 'Ana Bot'));
    account(store, ANA, 'Ana Web');
    account(store, BEN, 'Ben Web');
    const h = serviceHarness({ store });
    expect(namesOf(read(h, 'discord'))).toStrictEqual({ [player(ANA)]: 'Ana Bot', [player(BEN)]: 'Ben Web' });
    h.close();
    store.close();
  });

  it('is live: a renamed account shows its new name, and a deleted account leaves the player unnamed at once', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'discord', T0 + 1000);
    results(store, id('a'), [victim(player(ANA), 3)]);
    account(store, ANA, 'Ana Web');
    const h = serviceHarness({ store });
    expect(namesOf(read(h, 'discord'))[player(ANA)]).toBe('Ana Web');
    account(store, ANA, 'Ana Nueva');
    expect(namesOf(read(h, 'discord'))[player(ANA)]).toBe('Ana Nueva');
    store.transaction(() => store.deleteAccount(ANA));
    expect(namesOf(read(h, 'discord'))).toStrictEqual({ [player(ANA)]: undefined });
    h.close();
    store.close();
  });

  it('the account name is never stored: no client name row is written by a read', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'discord', T0 + 1000);
    results(store, id('a'), [victim(player(ANA), 3)]);
    account(store, ANA, 'Ana Web');
    const h = serviceHarness({ store });
    read(h, 'discord');
    expect(store.clientNames(id('a'), [player(ANA)]).size).toBe(0);
    h.close();
    store.close();
  });

  it('players of another namespace and a page with every name already known never touch the accounts', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'rank', T0 + 1000);
    results(store, id('a'), [victim('rank:r1', 3)]);
    put(store, id('b'), 'discord', T0 + 2000);
    results(store, id('b'), [victim(player(ANA), 3)]);
    store.transaction(() => store.putClientName(id('b'), player(ANA), 'Ana Bot'));
    const rec = recording(store);
    const h = serviceHarness({ store: rec.store });
    expect(namesOf(read(h, 'rank'))).toStrictEqual({ 'rank:r1': undefined });
    expect(namesOf(read(h, 'discord'))).toStrictEqual({ [player(ANA)]: 'Ana Bot' });
    expect(rec.accountCalls).toStrictEqual([]);
    h.close();
    store.close();
  });

  it('one account lookup per page, for the unnamed discord players of that page only', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'discord', T0 + 1000);
    // Points 4, 3, 2, 1: the order is ANA, BEN, CAL, DAN; ANA already has a client name.
    results(store, id('a'), [victim(player(ANA), 4), victim(player(BEN), 3), victim(player(CAL), 2), victim(player(DAN), 1)]);
    store.transaction(() => store.putClientName(id('a'), player(ANA), 'Ana Bot'));
    for (const [discordId, name] of [[ANA, 'Ana Web'], [BEN, 'Ben Web'], [CAL, 'Cal Web'], [DAN, 'Dan Web']] as const) account(store, discordId, name);
    const rec = recording(store);
    const h = serviceHarness({ store: rec.store });
    const first = read(h, 'discord', { limit: 2 });
    expect(namesOf(first)).toStrictEqual({ [player(ANA)]: 'Ana Bot', [player(BEN)]: 'Ben Web' });
    expect(rec.accountCalls).toStrictEqual([[BEN]]);
    h.close();
    store.close();
  });

  it('a storage failure of the account lookup is unavailable, never a page without the names', () => {
    const store = openStore(':memory:');
    put(store, id('a'), 'discord', T0 + 1000);
    results(store, id('a'), [victim(player(ANA), 3)]);
    account(store, ANA, 'Ana Web');
    const h = serviceHarness({
      store: { ...store, accountNames: () => { throw new StoreError('store-failure', 'injected'); } } as Store,
    });
    expect(read(h, 'discord')).toStrictEqual({ ok: false, error: errorReply('unavailable') });
    h.close();
    store.close();
  });
});
