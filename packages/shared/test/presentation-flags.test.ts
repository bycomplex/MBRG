import { describe, expect, it } from 'vitest';
import { PRESENTATION_KIND_ORDER, checkPresentation } from '../src/index';
import { twoLandMap, twoLandPresentation } from './helpers/package-fixtures';

const SHA = 'a'.repeat(64);

type Obj = Record<string, unknown>;

const descriptor = (over: Obj = {}): Obj => ({
  file: 'flags.png',
  width: 64,
  height: 42,
  columns: 2,
  count: 2,
  sha256: SHA,
  ...over,
});

/** A flagged presentation for `twoLandMap()`: both factions on slots 0 and 1. */
function flagged(over: Obj = {}, f0: Obj = { flag: 0 }, f1: Obj = { flag: 1 }): Obj {
  const base = twoLandPresentation();
  return {
    ...base,
    factions: [
      { ...(base.factions[0] as Obj), ...f0 },
      { ...(base.factions[1] as Obj), ...f1 },
    ],
    flags: descriptor(),
    ...over,
  };
}

const kinds = (data: unknown): string[] => {
  const r = checkPresentation(twoLandMap(), data);
  return r.ok ? [] : (r.errors as Array<{ kind: string }>).map((e) => e.kind);
};

describe('FR-901 FR-902 a flagged presentation', () => {
  it('FR-901 FR-902 accepts a descriptor and per-faction slots', () => {
    const data = flagged();
    const r = checkPresentation(twoLandMap(), data);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toBe(data);
  });

  it('FR-902 accepts two factions sharing one slot', () => {
    expect(kinds(flagged({}, { flag: 1 }, { flag: 1 }))).toStrictEqual([]);
  });

  it('FR-902 accepts a faction without a flag next to a flagged one (mixed map)', () => {
    const base = twoLandPresentation();
    const data = { ...base, factions: [{ ...(base.factions[0] as Obj), flag: 0 }, base.factions[1]], flags: descriptor() };
    expect(kinds(data)).toStrictEqual([]);
  });

  it('FR-901 accepts the webp name', () => {
    expect(kinds(flagged({ flags: descriptor({ file: 'flags.webp' }) }))).toStrictEqual([]);
  });

  it('FR-902 accepts the last slot count - 1 and slot 0', () => {
    expect(kinds(flagged({ flags: descriptor({ count: 5, columns: 3 }) }, { flag: 0 }, { flag: 4 }))).toStrictEqual([]);
  });
});

describe('FR-903 flagless compatibility', () => {
  it('FR-903 a presentation without descriptor and slots stays valid', () => {
    expect(checkPresentation(twoLandMap(), twoLandPresentation()).ok).toBe(true);
  });

  it('FR-903 flags is no longer an unknown field when valid, but other fields still are', () => {
    const r = checkPresentation(twoLandMap(), { ...flagged(), banner: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toStrictEqual([{ kind: 'presentation-unknown-field', location: { at: 'presentation' }, field: 'banner' }]);
  });

  it('FR-903 the kind order lists the three flag kinds after the earlier twelve', () => {
    expect(PRESENTATION_KIND_ORDER.slice(0, 12)).toStrictEqual([
      'invalid-presentation',
      'invalid-presentation-list',
      'invalid-presentation-entry',
      'invalid-presentation-id',
      'duplicate-presentation-id',
      'invalid-name',
      'invalid-color',
      'presentation-unknown-field',
      'unknown-presentation-id',
      'missing-presentation',
      'duplicate-faction-name',
      'duplicate-color',
    ]);
    expect(PRESENTATION_KIND_ORDER.slice(12)).toStrictEqual(['invalid-flags', 'invalid-flag', 'flag-without-atlas']);
  });
});

describe('FR-905 per-faction flag slot', () => {
  it('FR-905 a flag without a descriptor is flag-without-atlas, naming the entry', () => {
    const base = twoLandPresentation();
    const data = { ...base, factions: [{ ...(base.factions[0] as Obj), flag: 0 }, base.factions[1]] };
    const r = checkPresentation(twoLandMap(), data);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toStrictEqual([{ kind: 'flag-without-atlas', list: 'factions', position: 0, id: 10 }]);
  });

  it.each([
    ['negative', -1],
    ['equal to count', 2],
    ['above count', 9],
    ['fraction', 0.5],
    ['string', '0'],
    ['null', null],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['boolean', true],
    ['list', [0]],
  ])('FR-905 %s is invalid-flag naming the entry', (_label, flag) => {
    const r = checkPresentation(twoLandMap(), flagged({}, { flag: 0 }, { flag }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toStrictEqual([{ kind: 'invalid-flag', list: 'factions', position: 1, id: 20 }]);
  });

  it('FR-905 an inherited flag is not read (own-property rule)', () => {
    const entry = Object.create({ flag: 99 }) as Obj;
    Object.assign(entry, { id: 20, name: 'Castilla', color: '#00ff7a' });
    const base = flagged();
    const r = checkPresentation(twoLandMap(), { ...base, factions: [(base.factions as Obj[])[0], entry] });
    expect(r.ok).toBe(true);
  });

  it('FR-905 an own flag whose descriptor is inherited counts as absent', () => {
    const base = twoLandPresentation();
    const data = Object.create({ flags: descriptor() }) as Obj;
    Object.assign(data, { factions: [{ ...(base.factions[0] as Obj), flag: 0 }, base.factions[1]], territories: base.territories });
    expect(kinds(data)).toStrictEqual(['flag-without-atlas']);
  });

  it('FR-905 no entry id is reported when the id is not valid, and the flag is still checked', () => {
    const base = twoLandPresentation();
    const data = { ...base, factions: [{ name: 'Sin id', flag: 9 }, ...base.factions.slice(1)], flags: descriptor() };
    const r = checkPresentation(twoLandMap(), data);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toContainEqual({ kind: 'invalid-flag', list: 'factions', position: 0 });
    }
  });

  it('FR-905 territories take no flag', () => {
    const base = flagged();
    const r = checkPresentation(twoLandMap(), { ...base, territories: [{ id: 1, name: 'Huesca', flag: 0 }, { id: 2, name: 'Burgos' }] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toStrictEqual([
        { kind: 'presentation-unknown-field', location: { at: 'entry', list: 'territories', position: 0, id: 1 }, field: 'flag' },
      ]);
    }
  });
});

describe('FR-906 descriptor bounds', () => {
  const bad = (over: Obj): string[] => kinds(flagged({ flags: descriptor(over) }));

  it.each([
    ['file path', { file: 'a/flags.png' }],
    ['file svg', { file: 'flags.svg' }],
    ['file jpg', { file: 'flags.jpg' }],
    ['file parent', { file: '../flags.png' }],
    ['file other name', { file: 'atlas.png' }],
    ['file upper case', { file: 'FLAGS.PNG' }],
    ['file number', { file: 1 }],
    ['width 15', { width: 15 }],
    ['width 129', { width: 129 }],
    ['width fraction', { width: 64.5 }],
    ['width string', { width: '64' }],
    ['height 11', { height: 11 }],
    ['height 97', { height: 97 }],
    ['height fraction', { height: 42.5 }],
    ['columns 0', { columns: 0 }],
    ['columns 65', { columns: 65 }],
    ['columns fraction', { columns: 1.5 }],
    ['count 0', { count: 0 }],
    ['count 1025', { count: 1025 }],
    ['count fraction', { count: 2.5 }],
    ['count NaN', { count: Number.NaN }],
    ['sha 63 chars', { sha256: 'a'.repeat(63) }],
    ['sha 65 chars', { sha256: 'a'.repeat(65) }],
    ['sha upper case', { sha256: 'A'.repeat(64) }],
    ['sha non hex', { sha256: 'g'.repeat(64) }],
    ['sha number', { sha256: 1 }],
    ['unknown field', { mime: 'image/png' }],
  ])('FR-906 %s is invalid-flags', (_label, over) => {
    expect(bad(over)).toStrictEqual(['invalid-flags']);
  });

  it('FR-906 the invalid-flags error names no entry', () => {
    const r = checkPresentation(twoLandMap(), flagged({ flags: descriptor({ width: 15 }) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toStrictEqual([{ kind: 'invalid-flags' }]);
  });

  it.each([
    ['min width and height', { width: 16, height: 12 }],
    ['max width and height', { width: 128, height: 96, columns: 32, count: 64 }],
    ['max columns', { columns: 64, width: 64, count: 64 }],
    ['max count', { count: 1024, columns: 64, width: 64, height: 42 }],
  ])('FR-906 accepts %s', (_label, over) => {
    expect(bad(over)).toStrictEqual([]);
  });

  it('FR-906 columns 65 and count 1025 are refused on their own, with a grid inside 4096', () => {
    expect(bad({ width: 16, columns: 65, count: 65 })).toStrictEqual(['invalid-flags']);
    expect(bad({ width: 16, height: 12, columns: 64, count: 1025 })).toStrictEqual(['invalid-flags']);
    expect(bad({ width: 16, height: 12, columns: 64, count: 1024 })).toStrictEqual([]);
  });

  it('FR-906 grid width above 4096 is invalid-flags', () => {
    // 33 * 128 = 4224 > 4096
    expect(bad({ width: 128, columns: 33, count: 33 })).toStrictEqual(['invalid-flags']);
    // exactly 4096 is fine: 32 * 128
    expect(bad({ width: 128, columns: 32, count: 32 })).toStrictEqual([]);
  });

  it('FR-906 grid height above 4096 is invalid-flags', () => {
    // 1 column, 96 px tall cells: 43 rows = 4128 > 4096; 42 rows = 4032
    expect(bad({ width: 16, height: 96, columns: 1, count: 43 })).toStrictEqual(['invalid-flags']);
    expect(bad({ width: 16, height: 96, columns: 1, count: 42 })).toStrictEqual([]);
  });

  it('FR-906 the grid height uses ceil(count / columns)', () => {
    // 3 columns, count 130 => 44 rows of 96 = 4224 > 4096, while floor would give 43 rows = 4128 (also over): use 127 => 43 rows
    expect(bad({ width: 16, height: 96, columns: 3, count: 127 })).toStrictEqual(['invalid-flags']);
    // count 126 => 42 rows = 4032 ok
    expect(bad({ width: 16, height: 96, columns: 3, count: 126 })).toStrictEqual([]);
    // count 124 => ceil(124/3)=42 rows (floor 41): ok
    expect(bad({ width: 16, height: 96, columns: 3, count: 124 })).toStrictEqual([]);
  });

  it.each([null, 7, 'flags.png', [], [descriptor()]])('FR-906 a descriptor that is %j is invalid-flags', (value) => {
    expect(kinds({ ...twoLandPresentation(), flags: value })).toStrictEqual(['invalid-flags']);
  });

  it('FR-906 an inherited unknown field is not read, an own one is', () => {
    const inherited = Object.assign(Object.create({ extra: 1 }) as Obj, descriptor());
    expect(kinds(flagged({ flags: inherited }))).toStrictEqual([]);
  });

  it('FR-906 a descriptor with a missing member is invalid-flags', () => {
    const d = descriptor();
    delete d.sha256;
    expect(kinds(flagged({ flags: d }))).toStrictEqual(['invalid-flags']);
  });

  it('FR-905 FR-906 with an invalid descriptor the slots are not checked against a count', () => {
    // count 0 is invalid: only invalid-flags, no per-faction noise
    expect(bad({ count: 0 })).toStrictEqual(['invalid-flags']);
  });

  it('FR-906 a descriptor as an own key whose value is undefined is invalid-flags', () => {
    expect(kinds({ ...twoLandPresentation(), flags: undefined })).toStrictEqual(['invalid-flags']);
  });
});

describe('FR-94 flag errors sort by kind order', () => {
  it('FR-94 flag kinds come after the earlier kinds', () => {
    const base = flagged({}, { flag: 9 }, { flag: 0 });
    const data = { ...base, factions: [{ ...(base.factions as Obj[])[0], name: '' }, (base.factions as Obj[])[1]] };
    expect(kinds(data)).toStrictEqual(['invalid-name', 'invalid-flag']);
  });

  it('FR-905 flag errors are not blocking: relational errors still appear', () => {
    const base = flagged({}, { flag: 9 });
    const data = { ...base, territories: [{ id: 1, name: 'Huesca' }] };
    expect(kinds(data)).toStrictEqual(['missing-presentation', 'invalid-flag']);
  });
});
