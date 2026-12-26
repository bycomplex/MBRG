import { describe, expect, it } from 'vitest';
import { checkPresentation, shortNameLabels, shortNameProblems } from '../src/presentation';
import { twoLandMap, twoLandPresentation } from './helpers/package-fixtures';

// Spec 052 FR-989: the optional short name of a faction follows the rules of a name, and no two factions draw one label.

const HRE = 'Sacro Imperio Romano Germánico';
const BYZ = 'Imperio bizantino';

describe('spec 052 FR-989 which short names can be drawn', () => {
  it('FR-989 none, one of its own and the same text as its own name are fine', () => {
    const factions = [{ name: HRE, shortName: 'Sacro Imperio' }, { name: BYZ }, { name: 'Novgorod', shortName: 'Novgorod' }];
    expect(shortNameProblems(factions)).toStrictEqual([]);
    expect([...shortNameLabels(factions)]).toStrictEqual([[HRE, 'Sacro Imperio'], ['Novgorod', 'Novgorod']]);
    expect(shortNameProblems([{ name: 'A' }, { name: 'B' }])).toStrictEqual([]);
    expect(shortNameLabels([{ name: 'A' }, { name: 'B' }]).size).toBe(0);
  });

  it('FR-989 the rules of a name: not empty, trimmed, at most 80 code points, NFC, no control characters, text', () => {
    for (const shortName of ['', ' Bizancio', 'Bizancio ', 'x'.repeat(81), 'Su\u0301zdal', 'Biz\u200bancio', 5, null, undefined, ['Bizancio']]) {
      expect(shortNameProblems([{ name: BYZ, shortName }]), JSON.stringify(shortName) ?? 'undefined').toStrictEqual([{ position: 0, problem: 'invalid' }]);
      expect(shortNameLabels([{ name: BYZ, shortName }]).size).toBe(0);
    }
    expect(shortNameProblems([{ name: BYZ, shortName: 'x'.repeat(80) }])).toStrictEqual([]);
  });

  it('FR-989 a short name repeats no other short name and no other faction name, shortened or not', () => {
    const repeated = [{ name: 'Principado de Kiev', shortName: 'Kiev' }, { name: 'Rus de Kiev', shortName: 'Kiev' }, { name: BYZ, shortName: 'Bizancio' }];
    expect(shortNameProblems(repeated)).toStrictEqual([{ position: 0, problem: 'duplicate' }, { position: 1, problem: 'duplicate' }]);
    expect([...shortNameLabels(repeated).keys()]).toStrictEqual([BYZ]);
    expect(shortNameProblems([{ name: 'Kiev' }, { name: 'Rus de Kiev', shortName: 'Kiev' }])).toStrictEqual([{ position: 1, problem: 'duplicate' }]);
    // The other faction is drawn as "B", but lists still call it "Alfa": the short name would read as it.
    expect(shortNameProblems([{ name: 'Alfa', shortName: 'B' }, { name: 'Beta', shortName: 'Alfa' }])).toStrictEqual([{ position: 1, problem: 'duplicate' }]);
  });

  it('FR-989 the package check does not judge the value, so a map never stops loading over it', () => {
    const map = twoLandMap();
    const data = twoLandPresentation();
    for (const shortName of ['Ara', '', 'Castilla', 7, null]) {
      data.factions[0]!.shortName = shortName;
      expect(checkPresentation(map, data).ok, JSON.stringify(shortName)).toBe(true);
    }
    // Territories have no such field.
    data.territories[0]!.shortName = 'Hu';
    expect(checkPresentation(map, data).ok).toBe(false);
  });
});
