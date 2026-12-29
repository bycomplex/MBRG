import { describe, expect, it } from 'vitest';
import { englishNameProblems, factionNamesIn, namesIn, uniqueEnglishNames, withEnglishNames, withoutBadEnglishNames } from '../src/english-names';
import { checkPresentation } from '../src/presentation';
import type { PresentationData } from '../src/package-types';
import { twoLandMap, twoLandPresentation } from './helpers/package-fixtures';

// Optional English names of a package: validation, fallback to the original name, and the names file of a built-in map.

const HRE = 'Sacro Imperio Romano Germánico';

describe('namesIn: the names of one entry in a language', () => {
  const full = { name: HRE, shortName: 'Sacro Imperio', nameEn: 'Holy Roman Empire', shortNameEn: 'HRE' };

  it('returns the original names in Spanish, whatever else the entry holds', () => {
    expect(namesIn(full, 'es')).toStrictEqual({ name: HRE, shortName: 'Sacro Imperio' });
    expect(namesIn({ name: HRE }, 'es')).toStrictEqual({ name: HRE });
  });

  it('returns the English names in English', () => {
    expect(namesIn(full, 'en')).toStrictEqual({ name: 'Holy Roman Empire', shortName: 'HRE' });
  });

  it('falls back to the original name, short name included, when there is no English one', () => {
    expect(namesIn({ name: HRE, shortName: 'Sacro Imperio' }, 'en')).toStrictEqual({ name: HRE, shortName: 'Sacro Imperio' });
    expect(namesIn({ name: HRE }, 'en')).toStrictEqual({ name: HRE });
  });

  it('never draws the Spanish short label under an English name', () => {
    expect(namesIn({ name: HRE, shortName: 'Sacro Imperio', nameEn: 'Holy Roman Empire' }, 'en')).toStrictEqual({ name: 'Holy Roman Empire' });
  });

  it('ignores an English value that is no name', () => {
    for (const bad of ['', ' Rome', 'x'.repeat(81), 'Su\u0301zdal', 'Ro\u200bme', 5, null, undefined, ['Rome']]) {
      expect(namesIn({ name: HRE, shortName: 'Sacro Imperio', nameEn: bad, shortNameEn: bad }, 'en'), JSON.stringify(bad) ?? 'undefined').toStrictEqual({
        name: HRE,
        shortName: 'Sacro Imperio',
      });
    }
  });
});

describe('an English short label without its English name', () => {
  const original = { name: HRE, shortName: 'Sacro Imperio' };

  it('never labels the fallback of an unusable English name', () => {
    expect(namesIn({ ...original, nameEn: '  ', shortNameEn: 'HRE' }, 'en')).toStrictEqual(original);
  });

  it('stands when the entry has no English name: the original one is already English', () => {
    expect(namesIn({ name: 'Ottoman Empire', shortName: 'Otomanos', shortNameEn: 'Ottomans' }, 'en')).toStrictEqual({ name: 'Ottoman Empire', shortName: 'Ottomans' });
  });

  it('is dropped with an invalid or repeated English name', () => {
    const data = {
      factions: [
        { ...original, nameEn: '  ', shortNameEn: 'HRE' },
        { name: 'Francia', nameEn: 'Spain', shortNameEn: 'Fr.' },
        { name: 'España', nameEn: 'Spain' },
      ],
      territories: [],
    };
    expect(withoutBadEnglishNames(data).factions).toStrictEqual([original, { name: 'Francia' }, { name: 'España' }]);
  });
});

describe('englishNameProblems: what an upload may not say', () => {
  it('accepts English names that differ, including one equal to the faction own original name', () => {
    expect(englishNameProblems([{ name: 'Álava', nameEn: 'Álava' }, { name: 'Vizcaya', nameEn: 'Biscay', shortNameEn: 'Biscay' }])).toStrictEqual([]);
    expect(englishNameProblems([{ name: 'A' }, { name: 'B' }], [{ name: 'T' }, { name: 'T', nameEn: 'U' }, { name: 'V', nameEn: 'U' }])).toStrictEqual([]);
  });

  it('reports a value that is no name, in factions and territories', () => {
    expect(englishNameProblems([{ name: 'A', nameEn: '', shortNameEn: 5 }], [{ name: 'T', nameEn: ' T' }])).toStrictEqual([
      { list: 'factions', position: 0, field: 'nameEn', problem: 'invalid' },
      { list: 'factions', position: 0, field: 'shortNameEn', problem: 'invalid' },
      { list: 'territories', position: 0, field: 'nameEn', problem: 'invalid' },
    ]);
  });

  it('reports two factions drawing one English name, or the original name of another faction', () => {
    expect(englishNameProblems([{ name: 'A', nameEn: 'X' }, { name: 'B', nameEn: 'X' }])).toStrictEqual([
      { list: 'factions', position: 0, field: 'nameEn', problem: 'duplicate' },
      { list: 'factions', position: 1, field: 'nameEn', problem: 'duplicate' },
    ]);
    expect(englishNameProblems([{ name: 'A', nameEn: 'B' }, { name: 'B', nameEn: 'C' }])).toStrictEqual([{ list: 'factions', position: 0, field: 'nameEn', problem: 'duplicate' }]);
    expect(englishNameProblems([{ name: 'A', nameEn: 'B' }, { name: 'B' }])).toStrictEqual([{ list: 'factions', position: 0, field: 'nameEn', problem: 'duplicate' }]);
  });

  it('reports a short English label that another faction already draws', () => {
    expect(englishNameProblems([{ name: 'A', shortNameEn: 'S' }, { name: 'B', shortNameEn: 'S' }]).map((p) => p.position)).toStrictEqual([0, 1]);
    // The other faction has no English name, so in English it keeps its original short label.
    expect(englishNameProblems([{ name: 'A', shortNameEn: 'Kiev' }, { name: 'B', shortName: 'Kiev' }])).toStrictEqual([
      { list: 'factions', position: 0, field: 'shortNameEn', problem: 'duplicate' },
    ]);
    expect(englishNameProblems([{ name: 'A', shortNameEn: 'B' }, { name: 'B', nameEn: 'C' }])).toHaveLength(1);
  });
});

describe('factionNamesIn: what the map draws per faction', () => {
  it('drops the names two factions would share and keeps the others', () => {
    const factions = [{ name: 'A', nameEn: 'X' }, { name: 'B', nameEn: 'X' }, { name: 'C', nameEn: 'Y', shortNameEn: 'Z' }];
    expect(factionNamesIn(factions, 'en')).toStrictEqual([{ name: 'A' }, { name: 'B' }, { name: 'Y', shortName: 'Z' }]);
    expect(factionNamesIn(factions, 'es')).toStrictEqual([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
  });

  it('never gives two factions one label after the fallback', () => {
    const factions = [{ name: 'A', nameEn: 'Q' }, { name: 'B', nameEn: 'Q' }, { name: 'C', nameEn: 'A' }];
    const names = factionNamesIn(factions, 'en').map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('presentation data with English names', () => {
  const data = (): PresentationData => twoLandPresentation() as unknown as PresentationData;

  it('loads as before without them, and with valid ones', () => {
    expect(checkPresentation(twoLandMap(), data()).ok).toBe(true);
    const named = data();
    named.factions[0]!.nameEn = 'Aragon';
    named.factions[0]!.shortNameEn = 'Ara';
    named.territories[0]!.nameEn = 'Huesca Province';
    expect(checkPresentation(twoLandMap(), named).ok).toBe(true);
  });

  it('never stops a map from loading over an invalid or repeated English name', () => {
    for (const bad of ['', 7, null, ['x']]) {
      const named = data() as unknown as { factions: Record<string, unknown>[]; territories: Record<string, unknown>[] };
      named.factions[0]!.nameEn = bad;
      named.factions[0]!.shortNameEn = bad;
      named.factions[1]!.nameEn = 'Same';
      named.territories[0]!.nameEn = bad;
      expect(checkPresentation(twoLandMap(), named).ok, JSON.stringify(bad)).toBe(true);
    }
  });

  it('territories have no short English name', () => {
    const named = data() as unknown as { territories: Record<string, unknown>[] };
    named.territories[0]!.shortNameEn = 'Hu';
    expect(checkPresentation(twoLandMap(), named).ok).toBe(false);
  });

  it('withoutBadEnglishNames removes only what cannot be drawn, and returns the same object when nothing is wrong', () => {
    const good = data();
    good.factions[0]!.nameEn = 'Aragon';
    expect(withoutBadEnglishNames(good)).toBe(good);
    const bad = data();
    bad.factions[0]!.nameEn = 'Same';
    bad.factions[1]!.nameEn = 'Same';
    bad.territories[0]!.nameEn = '';
    bad.territories[1]!.nameEn = 'Kept';
    const out = withoutBadEnglishNames(bad);
    expect(out.factions.map((f) => Object.keys(f).includes('nameEn'))).toStrictEqual([false, false]);
    expect(out.territories.map((t) => t.nameEn)).toStrictEqual([undefined, 'Kept']);
    expect(bad.factions[0]!.nameEn).toBe('Same');
  });
});

describe('withEnglishNames: the names file of a built-in map', () => {
  const data = (): PresentationData => twoLandPresentation() as unknown as PresentationData;
  const fileOf = (p: PresentationData) => ({
    v: 1,
    factions: p.factions.map((f) => ({ id: f.id, name: f.name, nameEn: `${f.name} EN` })),
    territories: p.territories.map((t) => ({ id: t.id, name: t.name, nameEn: `${t.name} EN` })),
  });

  it('adds the English names of a file that matches the map', () => {
    const p = data();
    const out = withEnglishNames(p, fileOf(p));
    expect(out.factions.map((f) => f.nameEn)).toStrictEqual(p.factions.map((f) => `${f.name} EN`));
    expect(out.territories.map((t) => t.nameEn)).toStrictEqual(p.territories.map((t) => `${t.name} EN`));
    expect(p.factions[0]!.nameEn).toBeUndefined();
  });

  it('returns the presentation untouched for a missing, malformed or foreign file', () => {
    const p = data();
    const good = fileOf(p);
    const first = good.factions[0]!;
    const rest = good.factions.slice(1);
    const wrong: unknown[] = [
      undefined,
      null,
      'text',
      [],
      {},
      { ...good, v: 2 },
      { ...good, factions: 'x' },
      { ...good, territories: undefined },
      { ...good, extra: 1 },
      { ...good, factions: rest },
      { ...good, factions: [...good.factions, { id: 99, name: 'Z', nameEn: 'Z' }] },
      { ...good, factions: [first, first, ...rest.slice(1)] },
      { ...good, factions: [{ ...first, name: 'Other' }, ...rest] },
      { ...good, factions: [{ ...first, nameEn: '' }, ...rest] },
      { ...good, factions: [{ ...first, shortNameEn: 3 }, ...rest] },
      { ...good, factions: [{ ...first, color: '#000000' }, ...rest] },
      { ...good, territories: [{ ...good.territories[0]!, shortNameEn: 'x' }, ...good.territories.slice(1)] },
      { ...good, factions: [null, ...rest] },
    ];
    for (const file of wrong) expect(withEnglishNames(p, file), JSON.stringify(file) ?? 'undefined').toBe(p);
  });
});

describe('uniqueEnglishNames: the English names to store', () => {
  it('stores none when the source has none, it is the original name or it cannot be used', () => {
    expect(uniqueEnglishNames(['Madrid', 'Sevilla', 'Cádiz'], [undefined, 'Sevilla', '  '])).toStrictEqual([undefined, undefined, undefined]);
  });

  it('numbers a repeated English name, as repeated original names are', () => {
    expect(uniqueEnglishNames(['Santiago', 'Santiago (2)'], ['Saint James', 'Saint James'])).toStrictEqual(['Saint James', 'Saint James (2)']);
  });

  it('never repeats the original name of another entry, which Discord also accepts', () => {
    expect(uniqueEnglishNames(['Niger', 'Níger'], [undefined, 'Niger'])).toStrictEqual([undefined, 'Niger (2)']);
  });

  it('keeps a numbered name within the length limit', () => {
    const long = 'a'.repeat(80);
    expect(uniqueEnglishNames(['x', 'y'], [long, long])[1]).toBe('a'.repeat(76) + ' (2)');
  });
});
