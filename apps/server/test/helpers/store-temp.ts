import { openStore } from '../../src/store/sqlite';
import { StoreError, type Store } from '../../src/store/store';

/** Opens an in-memory SQLite store for the duration of `body` and closes it afterwards. */
export function withStore<T>(body: (store: Store) => T): T {
  const store = openStore(':memory:');
  try {
    return body(store);
  } finally {
    store.close();
  }
}

/** Runs `action` and returns the `StoreError.code`, or `'no error'` if nothing threw (rethrows other errors). */
export function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof StoreError) return error.code;
    throw error;
  }
  return 'no error';
}
