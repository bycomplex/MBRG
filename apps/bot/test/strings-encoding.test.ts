import { describe, expect, it } from 'vitest';
import { ENGLISH, SPANISH } from '../src/core/strings';

// A file saved in another encoding leaves U+FFFD where an accented letter was; Discord would show it as it is.

describe('bot strings', () => {
  it('no string holds the replacement character', () => {
    for (const catalogue of [SPANISH, ENGLISH]) {
      const bad = Object.entries(catalogue).filter(([, value]) => JSON.stringify(value).includes('\uFFFD'));
      expect(bad.map(([key]) => key)).toStrictEqual([]);
    }
  });
});
