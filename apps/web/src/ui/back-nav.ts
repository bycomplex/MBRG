// Browser helper for "Volver" links on non-live screens.
// Isolated from live modules so anti-spoiler and live-scans tests stay untouched.
import { START_HREF, resolveBackTarget } from '../core/back-nav';
import { STRINGS } from '../core/strings';

export interface BackLinkOptions {
  readonly fallback?: string;
  readonly confirm?: () => boolean;
}

/**
 * Wires an anchor element as a safe "Volver" control: keeps a real `href` fallback for middle-click,
 * screen readers and direct opens, and steps back in history only for a same-origin previous page.
 */
export function wireBackLink(anchor: HTMLAnchorElement, options?: BackLinkOptions): HTMLAnchorElement {
  const fallback = options?.fallback ?? START_HREF;
  anchor.setAttribute('href', fallback);
  anchor.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    if (options?.confirm !== undefined && !options.confirm()) {
      event.preventDefault();
      return;
    }
    const decision = resolveBackTarget({
      origin: window.location.origin,
      currentHref: window.location.href,
      referrer: document.referrer,
      historyLength: window.history.length,
      fallback,
    });
    if (decision.action === 'history-back') {
      event.preventDefault();
      window.history.back();
      return;
    }
    anchor.setAttribute('href', decision.href);
  });
  return anchor;
}

/** Creates a styled "Volver" link wired with `wireBackLink`. */
export function createBackLink(className = 'create-back', options?: BackLinkOptions): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.className = className;
  anchor.textContent = STRINGS.createBack;
  return wireBackLink(anchor, options);
}
