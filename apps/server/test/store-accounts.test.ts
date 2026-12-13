import { describe, expect, it } from 'vitest';
import { openStore } from '../src/store/sqlite';
import { StoreError } from '../src/store/store';
import type { Store } from '../src/store/store';

// Spec 048 M1 T3: the account storage. FR-827 (deletion removes the account and every session in one transaction), FR-820
// and FR-822 (sessions), FR-819 and FR-821 (single-use pending sign-ins), NFR-232 (one indexed read), NFR-233 (purge). Every
// token is stored as a digest (64 lowercase hexadecimal characters); the store never sees a token text.

const ANA = '111111111111111111';
const BEN = '222222222222222222';
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const digest = (c: string): string => c.repeat(64);
const AVATAR = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

const withStore = <T>(body: (store: Store) => T): T => {
  const store = openStore(':memory:');
  try {
    return body(store);
  } finally {
    store.close();
  }
};

const write = <T>(store: Store, fn: () => T): T => store.transaction(fn);
const refused = (fn: () => unknown): void => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe('invalid-write');
    return;
  }
  throw new Error('expected an invalid-write refusal');
};

const pending = (state: string, overrides: Partial<{ browser: string; verifier: string; returnTo: string; expiresMs: number }> = {}) => ({
  stateDigest: digest(state),
  browserDigest: digest(overrides.browser ?? 'b'),
  verifier: overrides.verifier ?? 'v'.repeat(43),
  returnTo: overrides.returnTo ?? '/crear',
  expiresMs: overrides.expiresMs ?? NOW + 10 * MINUTE,
});

describe('accounts', () => {
  it('FR-820 an account is created with the profile and the instant of its first sign-in', () => {
    withStore((store) => {
      expect(store.getAccount(ANA)).toBeUndefined();
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana', avatar: AVATAR }, NOW));
      expect(store.getAccount(ANA)).toStrictEqual({ discordId: ANA, name: 'Ana', avatar: AVATAR, createdMs: NOW, lastMs: NOW });
    });
  });

  it('FR-820 a later sign-in updates name, avatar and last instant, and keeps the creation instant', () => {
    withStore((store) => {
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana', avatar: AVATAR }, NOW));
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana B', avatar: null }, NOW + 5_000));
      expect(store.getAccount(ANA)).toStrictEqual({ discordId: ANA, name: 'Ana B', avatar: null, createdMs: NOW, lastMs: NOW + 5_000 });
    });
  });

  it('a malformed profile or instant, or a write outside a transaction, is an invalid-write', () => {
    withStore((store) => {
      const ok = { discordId: ANA, name: 'Ana', avatar: null };
      refused(() => store.putAccount(ok, NOW)); // outside a transaction
      for (const bad of [
        { ...ok, discordId: '1234' },
        { ...ok, discordId: `${ANA}x` },
        { ...ok, discordId: '' },
        { ...ok, name: '' },
        { ...ok, name: 'x'.repeat(25) },
        { ...ok, avatar: 'nothash' },
        { ...ok, avatar: AVATAR.toUpperCase() },
      ]) {
        refused(() => write(store, () => store.putAccount(bad, NOW)));
      }
      refused(() => write(store, () => store.putAccount(ok, -1)));
      refused(() => write(store, () => store.putAccount(ok, 1.5)));
      expect(store.getAccount(ANA)).toBeUndefined();
    });
  });

  it('a name of 24 code points is accepted', () => {
    withStore((store) => {
      write(store, () => store.putAccount({ discordId: ANA, name: '𝕬'.repeat(24), avatar: null }, NOW));
      expect([...(store.getAccount(ANA)?.name ?? '')]).toHaveLength(24);
    });
  });

  it('a read of an id that is not a Discord id is a RangeError, not a refusal of the data', () => {
    withStore((store) => {
      expect(() => store.getAccount('abc')).toThrow(RangeError);
    });
  });
});

describe('sessions', () => {
  const account = (store: Store, id = ANA, name = 'Ana'): void => write(store, () => store.putAccount({ discordId: id, name, avatar: AVATAR }, NOW));

  it('NFR-232 a live session resolves to its account in one read', () => {
    withStore((store) => {
      account(store);
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 1_000));
      expect(store.sessionByDigest(digest('a'), NOW)).toStrictEqual({ tokenDigest: digest('a'), discordId: ANA, name: 'Ana', avatar: AVATAR, expiresMs: NOW + 1_000 });
    });
  });

  it('FR-824 a session is live strictly before its expiry; expired and unknown ones read as nothing', () => {
    withStore((store) => {
      account(store);
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 1_000));
      expect(store.sessionByDigest(digest('a'), NOW + 999)?.discordId).toBe(ANA);
      expect(store.sessionByDigest(digest('a'), NOW + 1_000)).toBeUndefined();
      expect(store.sessionByDigest(digest('a'), NOW + 5_000)).toBeUndefined();
      expect(store.sessionByDigest(digest('f'), NOW)).toBeUndefined();
    });
  });

  it('the name and avatar are the account\'s current ones (a later sign-in is seen by an older session)', () => {
    withStore((store) => {
      account(store);
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 1_000));
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana C', avatar: null }, NOW + 10));
      expect(store.sessionByDigest(digest('a'), NOW + 20)).toMatchObject({ name: 'Ana C', avatar: null });
    });
  });

  it('a value that is not a digest is a RangeError on the read', () => {
    withStore((store) => {
      for (const bad of ['', 'abc', 'A'.repeat(64), `${'a'.repeat(63)}g`]) expect(() => store.sessionByDigest(bad, NOW), bad).toThrow(RangeError);
    });
  });

  it('FR-826 revoking removes that session only and says whether it existed', () => {
    withStore((store) => {
      account(store);
      write(store, () => {
        store.insertSession(digest('a'), ANA, NOW + 1_000);
        store.insertSession(digest('b'), ANA, NOW + 1_000);
      });
      expect(write(store, () => store.revokeSession(digest('a')))).toBe(true);
      expect(store.sessionByDigest(digest('a'), NOW)).toBeUndefined();
      expect(store.sessionByDigest(digest('b'), NOW)?.discordId).toBe(ANA);
      expect(write(store, () => store.revokeSession(digest('a')))).toBe(false);
      refused(() => store.revokeSession(digest('b'))); // outside a transaction
    });
  });

  it('a session needs an existing account, a digest, a whole expiry and an unused digest', () => {
    withStore((store) => {
      account(store);
      refused(() => store.insertSession(digest('a'), ANA, NOW)); // outside a transaction
      refused(() => write(store, () => store.insertSession(digest('a'), BEN, NOW + 1))); // no such account
      refused(() => write(store, () => store.insertSession('short', ANA, NOW + 1)));
      refused(() => write(store, () => store.insertSession('A'.repeat(64), ANA, NOW + 1)));
      refused(() => write(store, () => store.insertSession(digest('a'), ANA, -1)));
      refused(() => write(store, () => store.insertSession(digest('a'), ANA, 1.5)));
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 1));
      refused(() => write(store, () => store.insertSession(digest('a'), ANA, NOW + 2))); // digest taken
      expect(store.sessionByDigest(digest('a'), NOW)?.expiresMs).toBe(NOW + 1);
    });
  });

  it('FR-827 deleting an account removes it and every one of its sessions, and nobody else\'s', () => {
    withStore((store) => {
      account(store);
      account(store, BEN, 'Ben');
      write(store, () => {
        store.insertSession(digest('a'), ANA, NOW + 1_000);
        store.insertSession(digest('b'), ANA, NOW + 2_000);
        store.insertSession(digest('c'), BEN, NOW + 1_000);
      });
      expect(write(store, () => store.deleteAccount(ANA))).toBe(true);
      expect(store.getAccount(ANA)).toBeUndefined();
      expect(store.sessionByDigest(digest('a'), NOW)).toBeUndefined();
      expect(store.sessionByDigest(digest('b'), NOW)).toBeUndefined();
      expect(store.getAccount(BEN)?.name).toBe('Ben');
      expect(store.sessionByDigest(digest('c'), NOW)?.discordId).toBe(BEN);
      expect(write(store, () => store.deleteAccount(ANA))).toBe(false);
    });
  });

  it('FR-827 the deletion is one transaction: a failure after it brings the account and its sessions back', () => {
    withStore((store) => {
      account(store);
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 1_000));
      expect(() =>
        write(store, () => {
          expect(store.deleteAccount(ANA)).toBe(true);
          throw new Error('boom');
        }),
      ).toThrow('boom');
      expect(store.getAccount(ANA)?.name).toBe('Ana');
      expect(store.sessionByDigest(digest('a'), NOW)?.discordId).toBe(ANA);
    });
  });

  it('FR-828 the same Discord user signing in after the deletion gets a new account (a new creation instant, no old session)', () => {
    withStore((store) => {
      account(store);
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 1_000));
      write(store, () => store.deleteAccount(ANA));
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana', avatar: null }, NOW + 50));
      expect(store.getAccount(ANA)).toMatchObject({ createdMs: NOW + 50, lastMs: NOW + 50 });
      expect(store.sessionByDigest(digest('a'), NOW)).toBeUndefined();
    });
  });

  it('a deletion needs a transaction and a Discord id', () => {
    withStore((store) => {
      refused(() => store.deleteAccount(ANA));
      expect(() => write(store, () => store.deleteAccount('abc'))).toThrow();
    });
  });
});

describe('pending sign-ins', () => {
  it('FR-819 a pending sign-in is taken once with its browser digest, verifier and return path', () => {
    withStore((store) => {
      write(store, () => store.insertPending(pending('1')));
      expect(write(store, () => store.takePending(digest('1'), NOW))).toStrictEqual({
        browserDigest: digest('b'),
        verifier: 'v'.repeat(43),
        returnTo: '/crear',
        expiresMs: NOW + 10 * MINUTE,
      });
      expect(write(store, () => store.takePending(digest('1'), NOW))).toBeUndefined();
    });
  });

  it('FR-821 an unknown state is nothing, and taking it changes nothing', () => {
    withStore((store) => {
      write(store, () => store.insertPending(pending('1')));
      expect(write(store, () => store.takePending(digest('2'), NOW))).toBeUndefined();
      expect(write(store, () => store.takePending(digest('1'), NOW))?.returnTo).toBe('/crear');
    });
  });

  it('FR-819 a pending sign-in is live strictly before its expiry; an expired one is nothing and is removed by the take', () => {
    withStore((store) => {
      write(store, () => {
        store.insertPending(pending('1', { expiresMs: NOW + 100 }));
        store.insertPending(pending('2', { expiresMs: NOW + 100 }));
      });
      expect(write(store, () => store.takePending(digest('1'), NOW + 99))?.verifier).toBeDefined();
      expect(write(store, () => store.takePending(digest('2'), NOW + 100))).toBeUndefined();
      expect(write(store, () => store.takePending(digest('2'), NOW))).toBeUndefined(); // gone for good
    });
  });

  it('a pending sign-in needs digests, a verifier, a path, a whole expiry and an unused state', () => {
    withStore((store) => {
      refused(() => store.insertPending(pending('1'))); // outside a transaction
      for (const bad of [
        { ...pending('1'), stateDigest: 'short' },
        { ...pending('1'), browserDigest: 'A'.repeat(64) },
        { ...pending('1'), verifier: '' },
        { ...pending('1'), verifier: 'v'.repeat(129) },
        { ...pending('1'), returnTo: '' },
        { ...pending('1'), returnTo: 'crear' },
        { ...pending('1'), returnTo: `/${'a'.repeat(512)}` },
        { ...pending('1'), expiresMs: -1 },
        { ...pending('1'), expiresMs: 1.5 },
      ]) {
        refused(() => write(store, () => store.insertPending(bad)));
      }
      write(store, () => store.insertPending(pending('1')));
      refused(() => write(store, () => store.insertPending(pending('1')))); // state taken
      expect(() => write(store, () => store.takePending('nope', NOW))).toThrow(RangeError);
    });
  });
});

describe('NFR-233 purge', () => {
  it('removes the expired sessions and pending sign-ins, keeps the live ones, and counts them', () => {
    withStore((store) => {
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana', avatar: null }, NOW));
      write(store, () => {
        store.insertSession(digest('a'), ANA, NOW + 10); // expired at the purge
        store.insertSession(digest('b'), ANA, NOW + 100); // expires at the purge instant: expired
        store.insertSession(digest('c'), ANA, NOW + 101); // live
        store.insertPending(pending('1', { expiresMs: NOW + 50 }));
        store.insertPending(pending('2', { expiresMs: NOW + 100 }));
        store.insertPending(pending('3', { expiresMs: NOW + 5_000 }));
      });
      expect(write(store, () => store.purgeAuth(NOW + 100))).toStrictEqual({ sessions: 2, pendings: 2 });
      expect(store.sessionByDigest(digest('c'), NOW + 100)?.discordId).toBe(ANA);
      expect(write(store, () => store.takePending(digest('3'), NOW + 100))?.returnTo).toBe('/crear');
      expect(write(store, () => store.purgeAuth(NOW + 100))).toStrictEqual({ sessions: 0, pendings: 0 });
      expect(store.getAccount(ANA)?.name).toBe('Ana'); // accounts are never purged by time
    });
  });

  it('the purge is a write: a transaction is needed, and a bad instant is refused', () => {
    withStore((store) => {
      refused(() => store.purgeAuth(NOW));
      refused(() => write(store, () => store.purgeAuth(-1)));
    });
  });

  it('the earliest expiry of a session or a pending sign-in says when the next purge is due', () => {
    withStore((store) => {
      expect(store.authOldestExpiryMs()).toBeUndefined();
      write(store, () => store.putAccount({ discordId: ANA, name: 'Ana', avatar: null }, NOW));
      write(store, () => store.insertSession(digest('a'), ANA, NOW + 700));
      expect(store.authOldestExpiryMs()).toBe(NOW + 700);
      write(store, () => store.insertPending(pending('1', { expiresMs: NOW + 300 })));
      expect(store.authOldestExpiryMs()).toBe(NOW + 300);
      write(store, () => store.purgeAuth(NOW + 400));
      expect(store.authOldestExpiryMs()).toBe(NOW + 700);
    });
  });
});
