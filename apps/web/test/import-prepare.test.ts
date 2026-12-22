import { describe, expect, it } from 'vitest';
import { checkCuration, parseCuration, planCuration, readSource, type Curation, type ReadSource } from '@mbrg/build-map/importer';
import { isValidColor } from '@mbrg/shared';
import {
  addFaction,
  addSea,
  assignFactions,
  autoAssignColors,
  nextFactionKey,
  prepareErrors,
  prepareState,
  removeFaction,
  removeSea,
  renameFaction,
  setFactionColor,
  setTerritoryName,
  updateSea,
} from '../src/core/import-prepare';
import { curationOf, encodeCuration, loadCuration, stateOfCuration, type ImportState } from '../src/core/import-curation';
import type { PreparedMap, PreparedTerritory } from '../src/core/import-messages';
import { generateScaleFixture } from '../../../tools/build-map/src/importer/scale-fixture';

// Spec 052 FR-959, FR-960: the prepare step's pure edits and rules.

interface Fixture {
  readonly state: ImportState;
  readonly prepared: PreparedMap;
  readonly features: ReadSource;
}

function fixture(): Fixture {
  const gen = generateScaleFixture({ units: 24, islandUnits: 0, columns: 6, factions: 4, seas: 2, verticesPerSide: 4, side: 128, minPieceSize: 1, insetAt: [0, 0] });
  const record = { ...gen.curation, context: [], insets: [], factionBy: { property: 'prov', nameProperty: 'prov' } };
  const parsed = parseCuration(new TextEncoder().encode(JSON.stringify(record)), 'curation.json');
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const source = readSource({ file: 'primary.geojson', bytes: gen.primary, usedProperties: [] }, { usedProperties: [] });
  if (!source.ok) throw new Error(JSON.stringify(source.errors));
  const curation: Curation = parsed.value;
  const { plan, errors } = planCuration(source.value.features, curation);
  const prepared: PreparedMap = {
    territories: plan.territories.map((territory): PreparedTerritory => {
      const faction = plan.factionOf.get(territory.key);
      return {
        key: territory.key,
        type: territory.kind,
        ...(territory.name === undefined ? {} : { name: territory.name }),
        units: territory.units.map((unit) => unit.key),
        ...(faction === undefined ? {} : { faction }),
        rings: [],
      };
    }),
    factions: plan.factions,
    other: [],
    extent: source.value.extent,
    errors,
  };
  const state = prepareState(stateOfCuration(curation, 'Mi mapa'), prepared);
  return { state, prepared, features: source.value };
}

function valid(state: ImportState, f: Fixture): void {
  expect(checkCuration(f.features.features, curationOf(state))).toMatchObject({ ok: true });
}

function kinds(state: ImportState, prepared: PreparedMap): string[] {
  return prepareErrors(state, prepared).map((error) => error.kind);
}

const landOf = (prepared: PreparedMap, index = 0): PreparedTerritory => prepared.territories.filter((t) => t.type === 'land')[index]!;

describe('FR-959 prepareState materialises the derived map for local editing', () => {
  it('keeps the excluded zones as the keys the worker found for their names', () => {
    const { state, prepared } = fixture();
    expect(prepareState({ ...state, exclude: ['Ceuta'] }, { ...prepared, exclude: ['U1'] }).exclude).toStrictEqual(['U1']);
    expect(prepareState({ ...state, exclude: ['U2'] }, prepared).exclude).toStrictEqual(['U2']);
  });

  it('lists every derived faction, writes each territory name and each land unit faction, and keeps the curation sound', () => {
    const f = fixture();
    expect(f.state.factions.map((faction) => [faction.key, faction.name])).toStrictEqual([
      ['P01', 'P01'],
      ['P02', 'P02'],
      ['P03', 'P03'],
      ['P04', 'P04'],
    ]);
    expect(Object.keys(f.state.territoryNames)).toHaveLength(24);
    expect(Object.keys(f.state.units)).toHaveLength(24);
    for (const entry of Object.values(f.state.units)) expect(entry.faction).toBeDefined();
    expect(prepareErrors(f.state, f.prepared)).toStrictEqual([]);
    valid(f.state, f);
    // The prepared map and the input state are not touched.
    expect(f.prepared.errors).toStrictEqual([]);
  });

  it('round-trips a materialised state through the exported curation file', () => {
    const f = fixture();
    const loaded = loadCuration(encodeCuration(f.state), 'curation.json', 'Mi mapa');
    if (!loaded.ok) throw new Error(JSON.stringify(loaded));
    expect(loaded.value).toStrictEqual(f.state);
    expect(prepareErrors(loaded.value, f.prepared)).toStrictEqual([]);
    valid(loaded.value, f);
  });
});

describe('FR-960 the prepare rules', () => {
  it('rejects duplicate faction names and colours, and invalid names and colours of listed factions', () => {
    const f = fixture();
    const renamed = renameFaction(f.state, 'P02', 'P01');
    expect(prepareErrors(renamed, f.prepared)).toContainEqual({ kind: 'duplicate-faction-name', name: 'P01', factions: ['P01', 'P02'] });
    const sameColor = setFactionColor(setFactionColor(f.state, 'P01', '#aabbcc'), 'P03', '#aabbcc');
    expect(prepareErrors(sameColor, f.prepared)).toContainEqual({ kind: 'duplicate-color', color: '#aabbcc', factions: ['P01', 'P03'] });
    expect(prepareErrors(setFactionColor(f.state, 'P01', '#AABBCC'), f.prepared)).toContainEqual({ kind: 'invalid-color', path: 'factions[0].color' });
    expect(prepareErrors(renameFaction(f.state, 'P01', ' padded'), f.prepared)).toContainEqual({ kind: 'invalid-name', path: 'factions[0].name' });
    // Clearing a colour is allowed and removes the member.
    const cleared = setFactionColor(sameColor, 'P01', undefined);
    expect(cleared.factions[0]).not.toHaveProperty('color');
  });

  it('accepts duplicate territory names (only duplicate faction names and colours are rejected)', () => {
    const f = fixture();
    const named = setTerritoryName(setTerritoryName(f.state, 'U00001', 'Mismo'), 'U00002', 'Mismo');
    expect(prepareErrors(named, f.prepared)).toStrictEqual([]);
    valid(named, f);
    const built = curationOf(named);
    expect([...built.territoryNames.values()].filter((name) => name === 'Mismo')).toHaveLength(2);
    const bad = setTerritoryName(f.state, 'U00001', ' padded');
    expect(prepareErrors(bad, f.prepared)).toContainEqual({ kind: 'invalid-name', path: 'territoryNames.U00001' });
    const restored = setTerritoryName(bad, 'U00001', undefined);
    expect(restored.territoryNames).not.toHaveProperty('U00001');
  });

  it('rejects a sea unit with a faction, and assigning a faction to a sea territory does nothing', () => {
    const f = fixture();
    const seaTerritory: PreparedTerritory = { key: 'Mar', type: 'sea', name: 'Mar', units: ['S1', 'S2'], rings: [] };
    const withSea: PreparedMap = { ...f.prepared, territories: [...f.prepared.territories, seaTerritory] };
    const seaState: ImportState = { ...f.state, units: { ...f.state.units, S1: { kind: 'sea', faction: 'P01' }, S2: { kind: 'sea' } } };
    expect(prepareErrors(seaState, withSea)).toContainEqual({ kind: 'sea-with-faction', unit: 'S1' });
    const assigned = assignFactions(f.state, [seaTerritory], 'P02');
    expect(assigned).toStrictEqual(f.state);
  });

  it('counts non-empty factions: at least 2, at most 9,999, and every declared faction owns land', () => {
    const f = fixture();
    const added = addFaction(f.state, 'Nueva', '#112233');
    expect(added.key).toBe('f1');
    expect(prepareErrors(added.state, f.prepared)).toContainEqual({ kind: 'faction-without-territory', faction: 'f1' });
    expect(nextFactionKey(added.state)).toBe('f2');

    const assigned = assignFactions(added.state, [landOf(f.prepared)], 'f1');
    expect(prepareErrors(assigned, f.prepared)).toStrictEqual([]);
    valid(assigned, f);

    const allOne = assignFactions(f.state, f.prepared.territories, 'P01');
    const errors = prepareErrors(allOne, f.prepared);
    expect(errors).toContainEqual({ kind: 'too-few-factions', count: 1 });
    expect(errors).toContainEqual({ kind: 'faction-without-territory', faction: 'P02' });
    const onlyOne = ['P02', 'P03', 'P04'].reduce((state, key) => removeFaction(state, key), allOne);
    expect(prepareErrors(onlyOne, f.prepared)).toStrictEqual([{ kind: 'too-few-factions', count: 1 }]);
    valid(onlyOne, f);

    const many: ImportState = {
      ...f.state,
      factions: [...f.state.factions, ...Array.from({ length: 9996 }, (_, i) => ({ key: `X${i}`, name: `Extra ${i}` }))],
    };
    const manyErrors = prepareErrors(many, f.prepared);
    expect(manyErrors).toContainEqual({ kind: 'too-many-factions', cap: 9999, count: 10000 });
  });

  it('removes only a faction that no unit names, and rejects removing one with territories', () => {
    const f = fixture();
    const added = addFaction(f.state, 'Nueva', '#112233');
    expect(removeFaction(added.state, 'f1').factions).toStrictEqual(f.state.factions);
    expect(removeFaction(f.state, 'P01')).toBe(f.state);
    const removed = removeFaction(f.state, 'f9');
    expect(removed).toBe(f.state);
  });

  it('auto-assigns distinct valid palette colours to all factions', () => {
    const f = fixture();
    const colored = autoAssignColors(f.state);
    const colors = colored.factions.map((faction) => faction.color!);
    expect(new Set(colors).size).toBe(colors.length);
    for (const color of colors) expect(isValidColor(color)).toBe(true);
    expect(colors[0]).toBe('#c0504d');
    expect(prepareErrors(colored, f.prepared)).toStrictEqual([]);
    valid(colored, f);
  });

  it('edits sea seeds', () => {
    const f = fixture();
    const added = addSea(f.state, { name: 'Zona', lon: 1, lat: 2 });
    expect(added.seas.at(-1)).toStrictEqual({ name: 'Zona', lon: 1, lat: 2 });
    const moved = updateSea(added, added.seas.length - 1, { name: 'Zona Sur', lon: -3, lat: 4 });
    expect(moved.seas.at(-1)).toStrictEqual({ name: 'Zona Sur', lon: -3, lat: 4 });
    const removed = removeSea(moved, moved.seas.length - 1);
    expect(removed.seas).toStrictEqual(f.state.seas);
    expect(removeSea(removed, 99)).toBe(removed);
    expect(updateSea(removed, -1, { name: 'x' })).toBe(removed);
    valid(removed, f);
  });
});
