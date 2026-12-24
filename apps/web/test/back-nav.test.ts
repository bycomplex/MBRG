import { describe, expect, it } from 'vitest';
import {
  START_HREF,
  TRAIL_KEY,
  dropTrailScreen,
  isSafeRelativeHref,
  normalizeTrailHref,
  recordScreen,
  replaceTrailScreen,
  resetTrail,
  screenKeyOf,
  type TrailStorage,
} from '../src/core/back-nav';
import { interceptBackLink } from '../src/ui/back-nav';

function memoryStorage(initial?: Record<string, string>): TrailStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

function throwingStorage(): TrailStorage {
  return {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
}

describe('back-nav per-tab sessionStorage trail', () => {
  it('import opened directly goes to ?start=1 (never loops back to import)', () => {
    const s = memoryStorage();
    expect(recordScreen(s, '/?import=1')).toBe(START_HREF);
  });

  it('start -> create -> my maps -> import -> back x3 ends at start with no repeated screen', () => {
    const s = memoryStorage();
    resetTrail(s, '/?start=1');
    expect(recordScreen(s, '/?create=1')).toBe('/?start=1');
    expect(recordScreen(s, '/?maps=1')).toBe('/?create=1');
    expect(recordScreen(s, '/?import=1')).toBe('/?maps=1');

    // Follow each plain href back three times.
    const seen = new Set<string>(['/?import=1']);
    let current = recordScreen(s, '/?import=1');
    expect(current).toBe('/?maps=1');
    expect(seen.has(current)).toBe(false);
    seen.add(current);

    current = recordScreen(s, current);
    expect(current).toBe('/?create=1');
    expect(seen.has(current)).toBe(false);
    seen.add(current);

    current = recordScreen(s, current);
    expect(current).toBe('/?start=1');
    expect(seen.has(current)).toBe(false);
  });

  it('browser Back button then our Volver cuts the trail instead of looping', () => {
    const s = memoryStorage();
    resetTrail(s, '/?start=1');
    recordScreen(s, '/?create=1');
    recordScreen(s, '/?maps=1');
    recordScreen(s, '/?import=1');
    // User presses browser Back from import to maps -> maps cuts the trail to [start, create, maps].
    expect(recordScreen(s, '/?maps=1')).toBe('/?create=1');
  });

  it('return from Discord sign-in strips auth params and never creates a duplicate step', () => {
    const norm = normalizeTrailHref('/', '?maps=1&signin=ok&code=abc&state=xyz&token=secret#frag');
    expect(norm).toBe('/?maps=1');
    const s = memoryStorage();
    resetTrail(s, '/?start=1');
    expect(recordScreen(s, '/?maps=1')).toBe('/?start=1');
    expect(recordScreen(s, norm!)).toBe('/?start=1');
  });

  it('reload and consecutive same-screen query variants do not add dead steps', () => {
    const s = memoryStorage();
    resetTrail(s, '/?start=1');
    expect(recordScreen(s, '/?maps=1')).toBe('/?start=1');
    expect(recordScreen(s, '/?maps=1')).toBe('/?start=1');
    expect(screenKeyOf('/?maps=1')).toBe(screenKeyOf('/?maps=1&sort=name'));
    expect(recordScreen(s, '/?maps=1&sort=name')).toBe('/?start=1');
  });

  it('new tab or blocked/corrupt/wrong-version storage falls back to ?start=1', () => {
    expect(recordScreen(undefined, '/?create=1')).toBe(START_HREF);
    expect(recordScreen(throwingStorage(), '/?create=1')).toBe(START_HREF);
    expect(recordScreen(memoryStorage({ [TRAIL_KEY]: 'not-json' }), '/?create=1')).toBe(START_HREF);
    expect(recordScreen(memoryStorage({ [TRAIL_KEY]: JSON.stringify({ v: 99, items: ['/?maps=1'] }) }), '/?create=1')).toBe(START_HREF);
    expect(recordScreen(memoryStorage({ [TRAIL_KEY]: JSON.stringify({ v: 1, items: ['https://evil.test/x'] }) }), '/?create=1')).toBe(START_HREF);
  });

  it('rejects unsafe external, protocol-relative, backslash, or hash addresses', () => {
    expect(isSafeRelativeHref('/?maps=1')).toBe(true);
    expect(isSafeRelativeHref('https://evil.test')).toBe(false);
    expect(isSafeRelativeHref('//evil.test')).toBe(false);
    expect(isSafeRelativeHref('/?maps=1#secret')).toBe(false);
    expect(isSafeRelativeHref('/\\evil')).toBe(false);
  });

  it('replaceTrailScreen drops finished import so Volver from maps never returns to it', () => {
    const s = memoryStorage();
    resetTrail(s, '/?start=1');
    recordScreen(s, '/?create=1');
    recordScreen(s, '/?import=1');
    replaceTrailScreen(s, screenKeyOf('/?import=1'), '/?maps=1');
    expect(recordScreen(s, '/?maps=1')).toBe('/?create=1');

    // Direct open of import -> upload -> maps -> Volver goes to ?start=1.
    const direct = memoryStorage();
    recordScreen(direct, '/?import=1');
    replaceTrailScreen(direct, screenKeyOf('/?import=1'), '/?maps=1');
    expect(recordScreen(direct, '/?maps=1')).toBe(START_HREF);
  });

  it('dropTrailScreen drops finished library import before navigating to create', () => {
    const s = memoryStorage();
    resetTrail(s, '/?start=1');
    recordScreen(s, '/?maps=1');
    recordScreen(s, '/?import=1');
    dropTrailScreen(s, screenKeyOf('/?import=1'));
    expect(recordScreen(s, '/?create=1&map=u-1')).toBe('/?maps=1');

    const direct = memoryStorage();
    recordScreen(direct, '/?import=1');
    dropTrailScreen(direct, screenKeyOf('/?import=1'));
    expect(recordScreen(direct, '/?create=1&map=u-1')).toBe(START_HREF);
  });
});

describe('interceptBackLink', () => {
  it('runs the screen handler on a plain click and leaves the link alone otherwise', () => {
    let listener!: (event: MouseEvent) => void;
    const anchor = {
      addEventListener: (_type: string, fn: (event: MouseEvent) => void) => {
        listener = fn;
      },
    } as unknown as HTMLAnchorElement;
    let handler: (() => void) | undefined;
    interceptBackLink(anchor, () => handler);
    const click = (extra: Partial<MouseEvent> = {}): boolean => {
      let prevented = false;
      listener({ button: 0, preventDefault: () => (prevented = true), ...extra } as MouseEvent);
      return prevented;
    };

    expect(click()).toBe(false);
    let calls = 0;
    handler = () => void calls++;
    expect(click({ ctrlKey: true })).toBe(false);
    expect(click({ button: 1 })).toBe(false);
    expect(calls).toBe(0);
    expect(click()).toBe(true);
    expect(calls).toBe(1);
  });
});
