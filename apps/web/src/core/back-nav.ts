// Pure back-navigation target resolver for non-live screens.
// Keeps "Volver" inside our own origin, avoids loops (same page or returning from Discord OAuth),
// and falls back to the start screen (`?start=1`) when opened directly by link.
export const START_HREF = '?start=1';

export interface BackInput {
  readonly origin: string;
  readonly currentHref: string;
  readonly referrer: string;
  readonly historyLength: number;
  readonly fallback?: string;
}

export interface BackDecision {
  readonly action: 'history-back' | 'navigate';
  readonly href: string;
}

function isAuthPath(pathname: string): boolean {
  return pathname.startsWith('/auth/') || pathname.includes('/api/auth/');
}

/**
 * Decides where "Volver" goes:
 * - Same-origin previous page (different URL, not an OAuth callback): `history-back` when `historyLength > 1`.
 * - Missing, cross-origin, OAuth callback, or identical referrer: navigate to `fallback` (`?start=1` by default).
 */
export function resolveBackTarget(input: BackInput): BackDecision {
  const fallback = input.fallback ?? START_HREF;
  if (input.referrer === '') return { action: 'navigate', href: fallback };
  let refUrl: URL;
  let curUrl: URL;
  try {
    refUrl = new URL(input.referrer);
    curUrl = new URL(input.currentHref);
  } catch {
    return { action: 'navigate', href: fallback };
  }
  if (refUrl.origin !== input.origin) return { action: 'navigate', href: fallback };
  if (isAuthPath(refUrl.pathname)) return { action: 'navigate', href: fallback };
  const refKey = `${refUrl.pathname}${refUrl.search}`;
  const curKey = `${curUrl.pathname}${curUrl.search}`;
  if (refKey === curKey) return { action: 'navigate', href: fallback };
  if (input.historyLength > 1) return { action: 'history-back', href: fallback };
  return { action: 'navigate', href: refKey || fallback };
}
