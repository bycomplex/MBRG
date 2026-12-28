import { describe, expect, it } from 'vitest';
import { lobbyMessage } from '../src/core/announce';
import { LARGE_MAP_TERRITORIES, effectivePace } from '../src/core/paces';
import { readTerritoryCount } from '../src/core/map-count';
import { SPANISH as STRINGS } from '../src/core/strings';

// Spec 044 FR-781..FR-784: a creation asked as fast on a map with thousands of territories is made as normal.

describe('FR-781 FR-784 effectivePace: fast is lifted to normal on a very large map', () => {
  it('FR-781 the threshold is 2000 territories: 1999 stays fast, 2000 and 8778 lift', () => {
    expect(LARGE_MAP_TERRITORIES).toBe(2000);
    expect(effectivePace('fast', 1999)).toBe('fast');
    expect(effectivePace('fast', 2000)).toBe('normal');
    expect(effectivePace('fast', 8778)).toBe('normal');
  });

  it('FR-784 normal and slow are never changed, whatever the size', () => {
    for (const count of [1, 1999, 2000, 8778, undefined]) {
      expect(effectivePace('normal', count)).toBe('normal');
      expect(effectivePace('slow', count)).toBe('slow');
    }
  });

  it('FR-783 an unknown size (unreadable map) lifts nothing', () => {
    expect(effectivePace('fast', undefined)).toBe('fast');
  });
});

describe('FR-783 readTerritoryCount: the number of territories of a map.json', () => {
  it('FR-783 counts the territories list of a map file', () => {
    expect(readTerritoryCount({ territories: [{ id: 1 }, { id: 2 }, { id: 3 }] })).toBe(3);
    expect(readTerritoryCount({ territories: Array.from({ length: 8778 }, (_, i) => ({ id: i + 1 })) })).toBe(8778);
  });

  it('FR-783 anything else is unreadable', () => {
    for (const bad of [undefined, null, 7, 'x', [], {}, { territories: 'many' }, { territories: {} }, { territories: [] }]) {
      expect(readTerritoryCount(bad)).toBeUndefined();
    }
  });
});

describe('FR-782 the lobby message names the lifted pace only when it was lifted', () => {
  it('FR-782 without a note the lobby message is as before', () => {
    expect(lobbyMessage('abcd1234', 'europe', undefined, undefined, undefined, 'es').text).toBe(STRINGS.lobby.replace('{match}', 'abcd1234').replace('{map}', 'europe'));
    expect(lobbyMessage('abcd1234', 'europe', undefined, undefined, undefined, 'es').text).not.toContain(STRINGS.paceLifted);
  });

  it('FR-782 with the note the text carries one more sentence and the buttons are the same', () => {
    const plain = lobbyMessage('abcd1234', 'europe', 'https://viewer.example/', undefined, undefined, 'es');
    const lifted = lobbyMessage('abcd1234', 'europe', 'https://viewer.example/', STRINGS.paceLifted, undefined, 'es');
    expect(lifted.text).toBe(`${plain.text}\n${STRINGS.paceLifted}`);
    expect(lifted.buttons).toStrictEqual(plain.buttons);
  });

  it('FR-782 the sentence says the pace was changed to normal because the map is very large', () => {
    expect(STRINGS.paceLifted).toContain('normal');
    expect(STRINGS.paceLifted.length).toBeLessThan(200);
  });
});
