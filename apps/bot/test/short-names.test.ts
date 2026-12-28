import { describe, expect, it } from 'vitest';
import { nameBook, readFactionNames } from '../src/core/names';

// Spec 052 FR-989 (bot): the short name of a faction is a label of the map only; every text of the bot keeps the full name.

describe('spec 052 FR-989 the bot names factions in full', () => {
  it('FR-989 a presentation with short names gives the same names as one without', () => {
    const factions = [{ id: 1, name: 'Sacro Imperio Romano Germánico' }, { id: 2, name: 'Imperio bizantino' }];
    const short = factions.map((f) => ({ ...f, shortName: 'Corto' }));
    expect(readFactionNames({ factions: short })).toStrictEqual(readFactionNames({ factions }));
    expect(nameBook(readFactionNames({ factions: short }), 'es').nameOf(1)).toBe('Sacro Imperio Romano Germánico');
  });
});
