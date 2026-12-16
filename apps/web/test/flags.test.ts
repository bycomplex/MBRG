import type { FlagsDescriptor, PresentationData } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { FLAG_CELL_ASPECT, flagIconMode, flagSlotBox, flagSlotMap, flagSlotOf, hasFlags } from '../src/core/flags';

const SHA = 'a'.repeat(64);
const desc = (over: Partial<FlagsDescriptor> = {}): FlagsDescriptor => ({ file: 'flags.png', width: 64, height: 42, columns: 4, count: 10, sha256: SHA, ...over });

/** Three factions: 1 on slot 0, 2 on slot 9 (last), 3 without a flag; 4 shares slot 9 with 2. */
const mixed = (): PresentationData => ({
  factions: [
    { id: 1, name: 'Uno', flag: 0 },
    { id: 2, name: 'Dos', flag: 9 },
    { id: 3, name: 'Tres' },
    { id: 4, name: 'Cuatro', flag: 9 },
  ],
  territories: [],
  flags: desc(),
});
const flagless = (): PresentationData => ({ factions: [{ id: 1, name: 'Uno' }, { id: 2, name: 'Dos' }], territories: [] });

describe('FR-918 slot arithmetic (flagSlotBox)', () => {
  it('FR-918 slot 0 is the top-left cell: no offset (negative zero never shows)', () => {
    expect(flagSlotBox(desc(), 0, 24, 16)).toStrictEqual({ bgSize: '96px 48px', bgPos: '0px 0px' });
  });

  it('FR-918 the size is the whole atlas scaled to the cell rendered: columns * w by ceil(count / columns) * h', () => {
    // 10 cells in 4 columns = 3 rows
    expect(flagSlotBox(desc(), 0, 24, 16).bgSize).toBe('96px 48px');
    expect(flagSlotBox(desc({ count: 12 }), 0, 24, 16).bgSize).toBe('96px 48px');
    expect(flagSlotBox(desc({ count: 13 }), 0, 24, 16).bgSize).toBe('96px 64px');
    expect(flagSlotBox(desc({ columns: 1, count: 5 }), 0, 30, 20).bgSize).toBe('30px 100px');
  });

  it('FR-918 the column is slot mod columns and the row is floor(slot / columns), row-major', () => {
    expect(flagSlotBox(desc(), 1, 24, 16).bgPos).toBe('-24px 0px');
    expect(flagSlotBox(desc(), 3, 24, 16).bgPos).toBe('-72px 0px');
    expect(flagSlotBox(desc(), 4, 24, 16).bgPos).toBe('0px -16px');
    expect(flagSlotBox(desc(), 6, 24, 16).bgPos).toBe('-48px -16px');
  });

  it('FR-918 the last slot of a partly filled last row', () => {
    expect(flagSlotBox(desc(), 9, 24, 16)).toStrictEqual({ bgSize: '96px 48px', bgPos: '-24px -32px' });
  });

  it('FR-918 a single row and a single column', () => {
    expect(flagSlotBox(desc({ columns: 6, count: 6 }), 5, 10, 7)).toStrictEqual({ bgSize: '60px 7px', bgPos: '-50px 0px' });
    expect(flagSlotBox(desc({ columns: 1, count: 6 }), 5, 10, 7)).toStrictEqual({ bgSize: '10px 42px', bgPos: '0px -35px' });
  });

  it('FR-918 the same slot at two render sizes scales with the size (2x display of 64 x 42 cells)', () => {
    expect(flagSlotBox(desc(), 6, 64, 42).bgPos).toBe('-128px -42px');
    expect(flagSlotBox(desc(), 6, 32, 21).bgPos).toBe('-64px -21px');
  });

  it('FR-918 the cell aspect of the atlas is 3:2', () => {
    expect(FLAG_CELL_ASPECT).toBeCloseTo(64 / 42, 10);
  });
});

describe('FR-902 FR-918 reading the slot of a faction', () => {
  it('FR-902 a faction with a flag gives its slot, a faction without gives undefined', () => {
    const p = mixed();
    expect(flagSlotOf(p, 1)).toBe(0);
    expect(flagSlotOf(p, 2)).toBe(9);
    expect(flagSlotOf(p, 3)).toBeUndefined();
    expect(flagSlotOf(p, 99)).toBeUndefined();
  });

  it('FR-902 two factions can share a slot', () => {
    const slots = flagSlotMap(mixed());
    expect(slots.get(2)).toBe(9);
    expect(slots.get(4)).toBe(9);
    expect([...slots.keys()].sort()).toStrictEqual([1, 2, 4]);
  });

  it('FR-922 a flagless map has no slot at all', () => {
    expect(flagSlotMap(flagless()).size).toBe(0);
    expect(flagSlotOf(flagless(), 1)).toBeUndefined();
  });

  it('FR-902 a flag that is not an integer slot of the descriptor is not read (checkPresentation is the gate, this stays total)', () => {
    const p: PresentationData = { ...mixed(), factions: [{ id: 1, name: 'Uno', flag: 99 }, { id: 4, name: 'Cuatro', flag: 10 }, { id: 2, name: 'Dos', flag: -1 }, { id: 3, name: 'Tres', flag: 0.5 }] };
    expect(flagSlotMap(p).size).toBe(0);
  });

  it('FR-922 a faction flag without a descriptor is not read', () => {
    const p: PresentationData = { factions: [{ id: 1, name: 'Uno', flag: 0 }], territories: [] };
    expect(flagSlotMap(p).size).toBe(0);
  });
});

describe('FR-922 hasFlags', () => {
  it('FR-922 true only with a descriptor', () => {
    expect(hasFlags(mixed())).toBe(true);
    expect(hasFlags(flagless())).toBe(false);
  });
});

describe('FR-918 FR-921 FR-922 FR-917 the icon mode of a faction', () => {
  it('FR-918 a flagged faction with the atlas loaded shows its flag', () => {
    expect(flagIconMode(mixed(), 1, true)).toBe('flag');
    expect(flagIconMode(mixed(), 2, true)).toBe('flag');
    expect(flagIconMode(mixed(), 4, true)).toBe('flag');
  });

  it('FR-921 an unflagged faction on a map that has flags gets the swatch aligned to the icon width', () => {
    expect(flagIconMode(mixed(), 3, true)).toBe('aligned-swatch');
    expect(flagIconMode(mixed(), 99, true)).toBe('aligned-swatch');
  });

  it('FR-922 a flagless map keeps the legacy swatch, atlas loaded or not', () => {
    expect(flagIconMode(flagless(), 1, true)).toBe('legacy-swatch');
    expect(flagIconMode(flagless(), 1, false)).toBe('legacy-swatch');
  });

  it('FR-917 when the atlas did not load every faction falls back to the legacy swatch, flagged or not', () => {
    for (const id of [1, 2, 3, 4]) expect(flagIconMode(mixed(), id, false)).toBe('legacy-swatch');
  });

  it('FR-921 a map where every faction is flagged never needs the aligned swatch', () => {
    const p: PresentationData = { factions: [{ id: 1, name: 'Uno', flag: 0 }, { id: 2, name: 'Dos', flag: 1 }], territories: [], flags: desc({ count: 2 }) };
    expect([1, 2].map((id) => flagIconMode(p, id, true))).toStrictEqual(['flag', 'flag']);
  });
});
