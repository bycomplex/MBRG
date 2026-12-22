import { describe, expect, it } from 'vitest';
import { checkCuration, parseCuration, readSource, type Curation, type ReadSource } from '@mbrg/build-map/importer';
import {
  IMPORT_DEFAULTS,
  SIDE_MIN,
  checkBrowserCuration,
  curationFile,
  curationJson,
  curationOf,
  emptyImportState,
  encodeCuration,
  loadCuration,
  loadCurationText,
  stateOfCuration,
  type ImportState,
} from '../src/core/import-curation';
import { SIDE_MAX } from '../src/core/import-messages';
import { generateScaleFixture } from '../../../tools/build-map/src/importer/scale-fixture';

// Spec 052 FR-958, FR-959, FR-960: the browser import state, its curation file, export and load.

function generator() {
  return generateScaleFixture({ units: 24, islandUnits: 0, columns: 6, factions: 4, seas: 2, verticesPerSide: 4, side: 128, minPieceSize: 1, insetAt: [0, 0] });
}

function fixture(): { state: ImportState; curation: Curation; features: ReadSource } {
  const gen = generator();
  const record = { ...gen.curation, context: [], insets: [], factionBy: { property: 'prov', nameProperty: 'prov' } };
  const parsed = parseCuration(new TextEncoder().encode(JSON.stringify(record)), 'curation.json');
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const read = readSource({ file: 'primary.geojson', bytes: gen.primary, usedProperties: [] }, { usedProperties: [] });
  if (!read.ok) throw new Error(JSON.stringify(read.errors));
  return { state: stateOfCuration(parsed.value, 'Mi mapa'), curation: parsed.value, features: read.value };
}

function parsed(state: ImportState): Curation {
  const load = loadCuration(encodeCuration(state), 'curation.json');
  if (!load.ok) throw new Error(JSON.stringify(load));
  return curationOf(load.value);
}

describe('FR-958 the import form state and its curation', () => {
  it('starts from the draft defaults with empty columns and no collections', () => {
    const state = emptyImportState('primary.geojson', 'Mi mapa');
    expect(state).toMatchObject({
      mapName: 'Mi mapa',
      primary: 'primary.geojson',
      columns: { key: '', name: [] },
      select: [],
      exclude: [],
      params: { ...IMPORT_DEFAULTS },
      units: {},
      territoryNames: {},
      factions: [],
      seas: [],
    });
    expect(SIDE_MIN).toBe(64);
    expect(SIDE_MAX).toBe(4096);
  });

  it('turns a state into the curation the importer reads, with every form field and no browser-excluded member', () => {
    const { state, curation, features } = fixture();
    const built = curationOf(state);
    expect(curationFile(state)).toMatchObject({
      primary: 'primary.geojson',
      context: [],
      columns: { key: 'code', name: ['name'] },
      exclude: [],
      insets: [],
      factionBy: { property: 'prov', nameProperty: 'prov' },
    });
    expect(Object.keys(curationFile(state))).toStrictEqual([
      'primary',
      'context',
      'columns',
      'select',
      'exclude',
      'params',
      'units',
      'territoryNames',
      'factions',
      'factionBy',
      'seas',
      'insets',
    ]);
    expect(checkCuration(features.features, built)).toStrictEqual(checkCuration(features.features, curation));
    expect(checkCuration(features.features, built).ok).toBe(true);
  });

  it('copies the form fields it is given: filters, exclusions, grouping, params, seas and layers', () => {
    const { state } = fixture();
    const custom: ImportState = {
      ...state,
      select: [
        { property: 'region', eq: 'ES' },
        { property: 'prov', in: ['P01', 'P02'] },
        { bbox: [-10, 35, 5, 44], mode: 'intersects' },
      ],
      exclude: ['U00001'],
      params: {
        ...state.params,
        projection: 'equal-earth',
        gapFill: 3,
        contextGap: 0,
        exclaveReach: 0,
        enclosedReach: 0,
        tiling: false,
      },
      units: { U00002: { name: 'Dos', kind: 'land', territory: 't', faction: 'f' } },
      territoryBy: { property: 'prov', nameProperty: 'prov' },
      territoryNames: { t: 'Territorio' },
      factions: [{ key: 'f', name: 'Faccion', color: '#aabbcc' }],
      seas: [{ name: 'Mar', lon: 1.5, lat: 2.5 }],
    };
    const file = curationFile(custom);
    expect(file.select).toStrictEqual(custom.select);
    expect(file.exclude).toStrictEqual(['U00001']);
    expect(file.params).toStrictEqual(custom.params);
    expect(file.units).toStrictEqual(custom.units);
    expect(file.territoryBy).toStrictEqual({ property: 'prov', nameProperty: 'prov' });
    expect(file.territoryNames).toStrictEqual({ t: 'Territorio' });
    expect(file.factions).toStrictEqual(custom.factions);
    expect(file.seas).toStrictEqual(custom.seas);
    // The state is not shared with the result.
    file.select.push({ property: 'x', eq: 1 });
    file.exclude.push('x');
    expect(custom.select).toHaveLength(3);
    expect(custom.exclude).toHaveLength(1);
  });

  it('leaves an empty property name out of the grouping rules and drops noOwner from territoryBy', () => {
    const { state } = fixture();
    const withEmpty = { ...state, territoryBy: { property: '', nameProperty: 'name', noOwner: ['X'] }, factionBy: { property: 'prov', nameProperty: '' } };
    expect(curationFile(withEmpty)).not.toHaveProperty('territoryBy');
    expect(curationFile(withEmpty).factionBy).toStrictEqual({ property: 'prov' });
    expect(curationOf(withEmpty).territoryBy).toBeUndefined();
  });

  it('keeps the map display name out of the curation file', () => {
    const { state } = fixture();
    expect(curationJson({ ...state, mapName: 'Uno' })).toBe(curationJson({ ...state, mapName: 'Otro' }));
    expect(curationJson(state)).not.toContain('Mi mapa');
  });

  it('round-trips the JSON text through load and export with every member, tiling off and custom tiling', () => {
    const { state } = fixture();
    expect(curationJson(stateOfCuration(parsed(state)))).toBe(curationJson(state));
    const off: ImportState = { ...state, params: { ...state.params, tiling: false } };
    expect(curationFile(off).params.tiling).toBe(false);
    expect(curationJson(stateOfCuration(parsed(off)))).toBe(curationJson(off));
    const custom: ImportState = { ...state, params: { ...state.params, tiling: { targetTiles: 4, tileKm: 12, zones: { North: 0, South: 3 } } } };
    const parsedCustom = parsed(custom);
    expect(parsedCustom.params.tiling).toMatchObject({ targetTiles: 4, tileKm: 12 });
    expect(parsedCustom.params.tiling === false || parsedCustom.params.tiling === undefined ? undefined : parsedCustom.params.tiling.zones.get('South')).toBe(3);
    expect(curationJson(stateOfCuration(parsedCustom))).toBe(curationJson(custom));
  });

  it('checkCuration accepts every sound form and duplicate territory names', () => {
    const { state, features } = fixture();
    const named = { ...state, territoryNames: { U00001: 'Mismo', U00002: 'Mismo' } };
    expect(checkCuration(features.features, curationOf(named)).ok).toBe(true);
    const both = { ...state, select: [{ property: 'region', eq: 'ES' }], exclude: ['U00024'], territoryNames: { U00001: 'Same', U00003: 'Same' } };
    expect(checkCuration(features.features, curationOf(both)).ok).toBe(true);
  });
});

describe('FR-958 FR-959 browser restrictions and loading a saved curation', () => {
  it('refuses context, flags and tiling names, allows insets and side above the browser cap', () => {
    const { curation } = fixture();
    const problems = (change: (c: Record<string, any>) => void): string[] => {
      const copy = JSON.parse(curationJson(stateOfCuration(curation))) as Record<string, any>;
      change(copy);
      const parsed = parseCuration(new TextEncoder().encode(JSON.stringify(copy)), 'c.json');
      if (!parsed.ok) return ['parse:' + JSON.stringify(parsed.errors)];
      return checkBrowserCuration(parsed.value).errors.map((e) => e.path);
    };
    expect(problems((c) => (c.context = ['other.geojson']))).toContain('context');
    expect(problems((c) => (c.insets = [{ select: [{ property: 'region', eq: 'IC' }], at: [0, 0] }]))).not.toContain('insets');
    expect(problems((c) => (c.flags = { catalogue: 'flags', mapping: {} }))).toContain('flags');
    expect(problems((c) => (c.params.tiling = { zones: {}, names: { file: 'n.json', nameProperty: ['name'] } }))).toContain('params.tiling.names');
    expect(problems((c) => (c.params.side = 4097))).toStrictEqual([]);
    const parsed = parseCuration(encodeCuration({ ...stateOfCuration(curation), params: { ...stateOfCuration(curation).params, side: 4097 } }), 'c.json');
    if (!parsed.ok) throw new Error('parse');
    expect(checkBrowserCuration(parsed.value)).toStrictEqual({ errors: [], sideTooLarge: { side: 4097, cap: 4096 } });
  });

  it('keeps refusing insets in a saved local curation file (the editable form cannot represent them)', () => {
    const { curation } = fixture();
    const withInsets = JSON.parse(curationJson(stateOfCuration(curation))) as Record<string, any>;
    withInsets.insets = [{ select: [{ property: 'region', eq: 'IC' }], at: [0, 0] }];
    expect(loadCurationText(JSON.stringify(withInsets), 'c.json')).toStrictEqual({
      ok: false,
      problem: 'import',
      stage: 'curation',
      errors: [{ kind: 'invalid-curation', path: 'insets' }],
    });
  });

  it('loads a valid saved curation into a state, with the map display name given by the caller', () => {
    const { state } = fixture();
    const bytes = encodeCuration(state);
    const loaded = loadCuration(bytes, 'saved.json', 'Otro nombre');
    if (!loaded.ok) throw new Error(JSON.stringify(loaded));
    expect(loaded.value).toStrictEqual({ ...state, mapName: 'Otro nombre' });
    const loadedText = loadCurationText(curationJson(state), 'saved.json');
    if (!loadedText.ok) throw new Error(JSON.stringify(loadedText));
    expect(curationJson(loadedText.value)).toBe(curationJson(state));
  });

  it('refuses an unreadable, schema-invalid, browser-unsupported or over-side curation with the worker failure shape', () => {
    expect(loadCuration(new TextEncoder().encode('not json'), 'c.json')).toMatchObject({ ok: false, problem: 'import', stage: 'curation' });
    expect(loadCurationText('{}', 'c.json')).toMatchObject({
      ok: false,
      problem: 'import',
      stage: 'curation',
      errors: expect.arrayContaining([{ kind: 'invalid-curation', path: 'primary' }, { kind: 'invalid-curation', path: 'columns' }, { kind: 'invalid-curation', path: 'params' }]),
    });
    const { state } = fixture();
    const withContext = JSON.parse(curationJson(state)) as Record<string, unknown>;
    withContext.context = ['other.geojson'];
    expect(loadCurationText(JSON.stringify(withContext), 'c.json')).toStrictEqual({
      ok: false,
      problem: 'import',
      stage: 'curation',
      errors: [{ kind: 'invalid-curation', path: 'context' }],
    });
    const bigSide = { ...state, params: { ...state.params, side: 4097 } };
    expect(loadCuration(encodeCuration(bigSide), 'c.json')).toStrictEqual({ ok: false, problem: 'side-too-large', side: 4097, cap: 4096 });
  });
});
