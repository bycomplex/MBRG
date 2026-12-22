import { describe, expect, it } from 'vitest';
import { START_HREF, resolveBackTarget } from '../src/core/back-nav';

const ORIGIN = 'https://factionfall.example';

describe('resolveBackTarget', () => {
  it('falls back to ?start=1 when there is no referrer or it is malformed', () => {
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?create=1`, referrer: '', historyLength: 3 })).toStrictEqual({
      action: 'navigate',
      href: START_HREF,
    });
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?create=1`, referrer: 'not a url', historyLength: 3 })).toStrictEqual({
      action: 'navigate',
      href: START_HREF,
    });
  });

  it('never leaves the origin for cross-origin referrers', () => {
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?create=1`, referrer: 'https://discord.com/channels/1', historyLength: 4 })).toStrictEqual({
      action: 'navigate',
      href: START_HREF,
    });
  });

  it('never loops back into OAuth callbacks or the same URL', () => {
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?maps=1`, referrer: `${ORIGIN}/auth/discord/callback?code=x`, historyLength: 3 })).toStrictEqual({
      action: 'navigate',
      href: START_HREF,
    });
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?maps=1`, referrer: `${ORIGIN}/api/auth/callback`, historyLength: 3 })).toStrictEqual({
      action: 'navigate',
      href: START_HREF,
    });
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?maps=1`, referrer: `${ORIGIN}/?maps=1`, historyLength: 3 })).toStrictEqual({
      action: 'navigate',
      href: START_HREF,
    });
  });

  it('uses history-back for a different same-origin page when history allows', () => {
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?import=1`, referrer: `${ORIGIN}/?maps=1`, historyLength: 2, fallback: '?maps=1' })).toStrictEqual({
      action: 'history-back',
      href: '?maps=1',
    });
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?create=1`, referrer: `${ORIGIN}/?start=1`, historyLength: 2 })).toStrictEqual({
      action: 'history-back',
      href: START_HREF,
    });
  });

  it('navigates directly to a same-origin referrer when history length is 1', () => {
    expect(resolveBackTarget({ origin: ORIGIN, currentHref: `${ORIGIN}/?import=1`, referrer: `${ORIGIN}/?maps=1`, historyLength: 1 })).toStrictEqual({
      action: 'navigate',
      href: '/?maps=1',
    });
  });
});
