import { describe, expect, it } from 'vitest';
import { parseCuration, type Curation } from '../src/importer/curation';
import { groupFactions, type Territory } from '../src/importer/grouping';
import { numberMap } from '../src/importer/numbering';
import { textBytes } from './helpers/geo-fixture';

// Spec 052 FR-989: the curation's short name goes to the faction and into the presentation data; one that cannot be drawn
// is an invalid name of the curation.

const curation = (factions: Record<string, unknown>[]): Curation => {
  const read = parseCuration(
    textBytes(JSON.stringify({ primary: 'p.geojson', columns: { key: 'code', name: ['name'] }, params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea' }, factions })),
    'c.json',
  );
  if (!read.ok) throw new Error(JSON.stringify(read.errors));
  return read.value;
};

const territories = (...factions: string[]): Territory[] =>
  factions.map((faction) => ({ key: faction, kind: 'land', name: faction, units: [{ key: faction, kind: 'land', faction } as Territory['units'][number]] }));

describe('spec 052 FR-989 short names in the curation', () => {
  it('FR-989 it reaches the presentation data, and a faction without one is written as before', () => {
    const c = curation([{ key: 'a', name: 'Imperio bizantino', shortName: 'Bizancio', color: '#111111' }, { key: 'b', name: 'Serbia' }]);
    const list = territories('a', 'b');
    const grouped = groupFactions(list, c);
    if (!grouped.ok) throw new Error(JSON.stringify(grouped.errors));
    const numbered = numberMap({ territories: list, factions: grouped.value.factions, factionOf: grouped.value.factionOf, seas: [] });
    expect(numbered.presentation.factions.map((f) => Object.entries(f))).toStrictEqual([
      [['id', 1], ['name', 'Imperio bizantino'], ['shortName', 'Bizancio'], ['color', '#111111']],
      [['id', 2], ['name', 'Serbia']],
    ]);
  });

  it('FR-989 only text is read, and an invalid or repeated one is reported on its faction', () => {
    expect(parseCuration(textBytes(JSON.stringify({ primary: 'p.geojson', columns: { key: 'code', name: ['name'] }, params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea' }, factions: [{ key: 'a', name: 'A', shortName: 5 }] })), 'c.json').ok).toBe(false);
    for (const [shortName, at] of [[' x', 0], ['Serbia', 0]] as const) {
      const grouped = groupFactions(territories('a', 'b'), curation([{ key: 'a', name: 'Alfa', shortName }, { key: 'b', name: 'Serbia' }]));
      expect(grouped.ok ? [] : grouped.errors, shortName).toStrictEqual([{ kind: 'invalid-name', path: `factions[${at}].shortName` }]);
    }
  });
});
