// Shared English names wait helper for all viewer scenes (live, capture, debug, client).
// Uses `after` from `./live-timer` so no other module calls `setTimeout` directly (FR-155).
import { after, type After, type Cancel } from './live-timer';

/** Maximum time to wait for an already-started names reply AFTER the map itself is ready. */
export const MAP_NAMES_WAIT_MS = 1500;

/**
 * Waits for an already-started English names request, counting `waitMs` only from the moment this is called
 * (after the map is downloaded, decoded and checked). A reply that has already arrived always wins; a hanging
 * one resolves to `undefined` after `waitMs` and never blocks or fails the map.
 */
export async function awaitEnglishNames(
  pending: Promise<unknown>,
  waitMs = MAP_NAMES_WAIT_MS,
  schedule: After = after,
): Promise<unknown> {
  let settled = false;
  let value: unknown;
  const ready = pending.then(
    (result) => {
      settled = true;
      value = result;
      return result;
    },
    () => {
      settled = true;
      value = undefined;
      return undefined;
    },
  );
  // Yield one microtask so an already-resolved reply always wins before starting the timer.
  await Promise.resolve();
  if (settled) return value;
  let cancel: Cancel | undefined;
  try {
    const timed = new Promise<undefined>((resolve) => {
      cancel = schedule(waitMs, () => resolve(undefined));
    });
    return await Promise.race([ready, timed]);
  } finally {
    cancel?.();
  }
}
