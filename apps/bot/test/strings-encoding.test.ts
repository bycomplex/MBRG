import { describe, expect, it } from 'vitest';
import { STRINGS } from '../src/core/strings';

// A file saved in another encoding leaves U+FFFD where an accented letter was; Discord would show it as it is.

describe('bot strings', () => {
  it('no string holds the replacement character', () => {
    const bad = Object.entries(STRINGS).filter(([, value]) => JSON.stringify(value).includes('\uFFFD'));
    expect(bad.map(([key]) => key)).toStrictEqual([]);
  });
});
