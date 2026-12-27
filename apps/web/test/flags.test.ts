import type { FlagsDescriptor, PresentationData } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { FLAG_CELL_ASPECT, flagAtlasBounds, flagCellBounds, flagFitBox, flagFrameBox, flagIconMode, flagSlotBox, flagSlotMap, flagSlotOf, hasFlags } from '../src/core/flags';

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

describe('FR-918 amendment (user, 2026-12-16): border hugs the opaque flag bounds', () => {
  const rgbaAtlas = (): Uint8Array => new Uint8Array(256 * 84 * 4);
  const paint = (rgba: Uint8Array, atlasW: number, x0: number, y0: number, w: number, h: number): void => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) rgba[(y * atlasW + x) * 4 + 3] = 255;
  };

  it('flagCellBounds finds the opaque rectangle of each slot (square, 2:1 and an empty cell fallback)', () => {
    const rgba = rgbaAtlas();
    paint(rgba, 256, 64 + 11, 0, 42, 42); // slot 1, square 1:1 in cell 42 px wide, left 11
    paint(rgba, 256, 64, 42 + 5, 64, 32); // slot 5, 2:1, top 5
    expect(flagCellBounds(rgba, 256, desc(), 1)).toStrictEqual({ x: 11, y: 0, w: 42, h: 42 });
    expect(flagCellBounds(rgba, 256, desc(), 5)).toStrictEqual({ x: 0, y: 5, w: 64, h: 32 });
    expect(flagCellBounds(rgba, 256, desc(), 0)).toStrictEqual({ x: 0, y: 0, w: 64, h: 42 });
  });

  it('flagAtlasBounds returns one entry per slot', () => {
    const rgba = rgbaAtlas();
    paint(rgba, 256, 2 * 64, 0, 63, 42); // slot 2: 3:2 real cell 63 px wide
    const bounds = flagAtlasBounds(rgba, desc());
    expect(bounds).toHaveLength(10);
    expect(bounds[2]).toStrictEqual({ x: 0, y: 0, w: 63, h: 42 });
    expect(bounds[0]).toStrictEqual({ x: 0, y: 0, w: 64, h: 42 });
  });

  it('flagFrameBox frames 3:2, 2:1 and 1:1 flags with their own proportions, never stretched', () => {
    // 3:2 real cell (63 x 42 from the 64 x 42 fit): fills the 24 x 16 HUD slot exactly.
    expect(flagFrameBox(desc(), 0, { x: 0, y: 0, w: 63, h: 42 }, 24, 16)).toStrictEqual({
      width: '24px',
      height: '16px',
      bgSize: '97.524px 48px',
      bgPos: '0px 0px',
    });
    // 2:1 (64 x 32, top 5 in slot 5): 24 x 12, no transparent padding inside the frame.
    expect(flagFrameBox(desc(), 5, { x: 0, y: 5, w: 64, h: 32 }, 24, 16)).toStrictEqual({
      width: '24px',
      height: '12px',
      bgSize: '96px 47.25px',
      bgPos: '-24px -17.625px',
    });
    // 1:1 (42 x 42, left 11 in slot 2): 16 x 16.
    const square = flagFrameBox(desc(), 2, { x: 11, y: 0, w: 42, h: 42 }, 24, 16);
    expect([square.width, square.height]).toStrictEqual(['16px', '16px']);
    expect(square.bgPos.startsWith('-52.952px 0px')).toBe(true);
    // Capture caption: 3:2 fits 42 x 28.
    expect(flagFrameBox(desc(), 0, { x: 0, y: 0, w: 63, h: 42 }, 42, 28)).toMatchObject({ width: '42px', height: '28px' });
  });
});

describe('spec 052 T4.5 fitting a source image into a 64 x 42 flag cell', () => {
  it('preserves the aspect ratio, centres the image and pads with transparency without stretching', () => {
    expect(flagFitBox(64, 42)).toStrictEqual({ x: 0, y: 0, width: 64, height: 42 });
    expect(flagFitBox(100, 50)).toStrictEqual({ x: 0, y: 5, width: 64, height: 32 });
    expect(flagFitBox(42, 42)).toStrictEqual({ x: 11, y: 0, width: 42, height: 42 });
    expect(flagFitBox(1, 1000)).toStrictEqual({ x: 31, y: 0, width: 1, height: 42 });
    expect(flagFitBox(1000, 1)).toStrictEqual({ x: 0, y: 20, width: 64, height: 1 });
    expect(flagFitBox(0, 0)).toStrictEqual({ x: 0, y: 0, width: 64, height: 42 });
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
