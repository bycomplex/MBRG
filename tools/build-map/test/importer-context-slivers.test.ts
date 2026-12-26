import { describe, expect, it } from 'vitest';
import { absorbContextSlivers, MAX_CONTEXT_SLIVER_AREA_KM2, MAX_CONTEXT_SLIVER_GAP_KM } from '../src/importer/context-slivers';

function grid(side: number): { pixels: Uint32Array; contextMask: Uint8Array; set: (x: number, y: number, value: number, context?: boolean) => void } {
  const pixels = new Uint32Array(side * side).fill(3); // 3 = sea (landCount is 2)
  const contextMask = new Uint8Array(side * side);
  const set = (x: number, y: number, value: number, context = false): void => {
    const p = y * side + x;
    pixels[p] = value;
    contextMask[p] = context ? 1 : 0;
  };
  return { pixels, contextMask, set };
}

describe('spec 052 historical maps: coastal context slivers', () => {
  it('absorbs small coastal context pieces touching or near a faction and keeps truly unowned land grey', () => {
    const side = 30;
    const { pixels, contextMask, set } = grid(side);
    // Small sliver attached to faction 1 along the coast.
    set(2, 2, 1);
    set(3, 2, 0, true);
    set(4, 2, 0, true);
    // Large unowned coastal land (20 px > 15 px at 10 km/px, over MAX_CONTEXT_SLIVER_AREA_KM2).
    for (let x = 3; x <= 6; x++) for (let y = 5; y <= 9; y++) set(x, y, 0, true);
    // Inland context (no sea neighbour) must stay grey.
    for (let x = 11; x <= 15; x++) for (let y = 1; y <= 3; y++) set(x, y, 1);
    set(13, 2, 0, true);
    // Far island (> MAX_CONTEXT_SLIVER_GAP_KM away) stays grey.
    set(2, 12, 1);
    set(7, 12, 0, true);
    // Near island (10 km away, within the gap) goes to the nearby faction.
    set(2, 18, 1);
    set(3, 18, 0, true);
    // Grey without context (an excluded or other unit) stays grey.
    set(12, 18, 1);
    set(13, 18, 0, false);
    // Context piece touching two factions goes to the one with the largest contact.
    set(20, 2, 1);
    set(21, 2, 1);
    set(20, 3, 0, true);
    set(21, 3, 0, true);
    set(22, 3, 2);
    const result = absorbContextSlivers({ side, pixels, contextMask, landCount: 2, pixelKm: 10 });
    expect(MAX_CONTEXT_SLIVER_AREA_KM2).toBe(1500);
    expect(MAX_CONTEXT_SLIVER_GAP_KM).toBe(15);
    expect(pixels[2 * side + 3]).toBe(1);
    expect(pixels[2 * side + 4]).toBe(1);
    expect(pixels[5 * side + 3]).toBe(0);
    expect(pixels[9 * side + 6]).toBe(0);
    expect(pixels[2 * side + 13]).toBe(0);
    expect(pixels[12 * side + 7]).toBe(0);
    expect(pixels[18 * side + 3]).toBe(1);
    expect(pixels[18 * side + 13]).toBe(0);
    expect(pixels[3 * side + 20]).toBe(1);
    expect(pixels[3 * side + 21]).toBe(1);
    expect(result).toStrictEqual({ components: 3, pixels: 5 });
  });
});
