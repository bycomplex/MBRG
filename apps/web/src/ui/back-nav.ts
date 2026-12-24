// Browser helper for plain "Volver" links on non-live screens.
// Uses per-tab sessionStorage trail only (zero history API) so anti-spoiler and live-scans stay untouched.
import { START_HREF, dropTrailScreen, normalizeTrailHref, recordScreen, replaceTrailScreen, resetTrail, screenKeyOf } from '../core/back-nav';
import type { TrailStorage } from '../core/back-nav';
import { STRINGS } from '../core/strings';

function safeSessionStorage(): TrailStorage | undefined {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

function currentHref(): string | undefined {
  if (typeof window === 'undefined' || window.location === undefined) return undefined;
  return normalizeTrailHref(window.location.pathname, window.location.search);
}

/** Resets the per-tab trail on the start screen. */
export function resetNavTrail(): void {
  const href = currentHref();
  if (href === undefined) return;
  resetTrail(safeSessionStorage(), href);
}

/** Records the current screen in the per-tab trail and returns its safe back href. */
export function recordNavScreen(fallback: string = START_HREF): string {
  const href = currentHref();
  if (href === undefined) return fallback;
  return recordScreen(safeSessionStorage(), href, fallback);
}

/** Drops the current import entry before entering `?maps=1` after a successful upload. */
export function leaveImportForMaps(): void {
  const href = currentHref();
  if (href === undefined || typeof window === 'undefined' || window.location === undefined) return;
  const next = normalizeTrailHref(window.location.pathname, '?maps=1');
  if (next === undefined) return;
  replaceTrailScreen(safeSessionStorage(), screenKeyOf(href), next);
}

/** Drops the current import entry before leaving to a create link so Volver skips the finished import. */
export function dropCurrentScreenFromTrail(): void {
  const href = currentHref();
  if (href === undefined) return;
  dropTrailScreen(safeSessionStorage(), screenKeyOf(href));
}

/**
 * Wires an anchor as a plain "Volver" link pointing to the previous screen in the per-tab trail
 * (or `?start=1` when opened directly, in a new tab, after sign-in, or when storage is unavailable).
 */
export function wireBackLink(anchor: HTMLAnchorElement, fallback: string = START_HREF): HTMLAnchorElement {
  anchor.setAttribute('href', recordNavScreen(fallback));
  return anchor;
}

/**
 * Lets a one-page screen take over its "Volver" link: while `action()` returns a handler, a plain click runs it
 * instead of leaving the page. Modified clicks and the recorded trail are untouched.
 */
export function interceptBackLink(anchor: HTMLAnchorElement, action: () => (() => void) | undefined): void {
  anchor.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const handler = action();
    if (handler === undefined) return;
    event.preventDefault();
    handler();
  });
}

/** Creates a plain "Volver" link wired with `wireBackLink`. */
export function createBackLink(className = 'create-back', fallback: string = START_HREF): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.className = className;
  anchor.textContent = STRINGS.createBack;
  return wireBackLink(anchor, fallback);
}
