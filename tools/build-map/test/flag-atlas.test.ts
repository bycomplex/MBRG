import { createHash } from 'node:crypto';
import { checkFlagAtlasHeader, type FlagsDescriptor } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import {
  FLAG_CELL_HEIGHT,
  FLAG_CELL_WIDTH,
  FLAG_SOURCE_MAX_BYTES,
  decodeFlagSource,
  fitFlagRgba,
  packFlagAtlas,
  type FlagImage,
  type FlagSource,
} from '../src/core/flag-atlas';
import { pngRgbaCodec } from '../src/io/png-codec';

// Spec 050 T9: deterministic 64 x 42 RGBA flag atlas packing, aspect-preserving fitting and source validation (FR-909..FR-912).

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** An RGBA image of one solid colour (or a per-pixel callback). */
function image(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number] = () => [200, 30, 40, 255]): FlagImage {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = pixel(x, y);
      const at = (y * width + x) * 4;
      rgba[at] = c[0];
      rgba[at + 1] = c[1];
      rgba[at + 2] = c[2];
      rgba[at + 3] = c[3];
    }
  }
  return { width, height, rgba };
}

function pngOf(width: number, height: number, pixel?: (x: number, y: number) => readonly [number, number, number, number]): Uint8Array {
  return pngRgbaCodec.encode(width, height, image(width, height, pixel).rgba);
}

/** Bounding box of non-transparent pixels in a cell, or undefined when fully transparent. */
function opaqueBox(rgba: Uint8Array, width: number, height: number): { x0: number; y0: number; x1: number; y1: number } | undefined {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? undefined : { x0, y0, x1, y1 };
}

const source = (key: string, bytes: Uint8Array): FlagSource => ({ key, bytes });

describe('FR-910 fitFlagRgba keeps the aspect ratio and pads with transparency', () => {
  it('FR-910 a 3:2 64 x 42 source fills the cell exactly and is copied pixel for pixel', () => {
    const src = image(64, 42, (x, y) => [x * 3, y * 5, 7, 255]);
    expect(fitFlagRgba(src)).toStrictEqual(src.rgba);
    expect(opaqueBox(fitFlagRgba(src), 64, 42)).toStrictEqual({ x0: 0, y0: 0, x1: 63, y1: 41 });
  });

  it('FR-910 a 2:1 flag fits the width (64 x 32) and is centered with transparent top and bottom rows', () => {
    const cell = fitFlagRgba(image(100, 50), 64, 42);
    expect(opaqueBox(cell, 64, 42)).toStrictEqual({ x0: 0, y0: 5, x1: 63, y1: 36 });
    // Rows 0..4 and 37..41 are fully transparent (zero RGBA).
    for (let y = 0; y < 5; y++) for (let x = 0; x < 64; x++) expect(Array.from(cell.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4))).toStrictEqual([0, 0, 0, 0]);
    for (let y = 37; y < 42; y++) for (let x = 0; x < 64; x++) expect(cell[(y * 64 + x) * 4 + 3]).toBe(0);
  });

  it('FR-910 a 1:1 flag fits the height (42 x 42) and is centered with transparent left and right columns', () => {
    const cell = fitFlagRgba(image(42, 42), 64, 42);
    expect(opaqueBox(cell, 64, 42)).toStrictEqual({ x0: 11, y0: 0, x1: 52, y1: 41 });
    for (let y = 0; y < 42; y++) {
      expect(cell[(y * 64 + 10) * 4 + 3]).toBe(0);
      expect(cell[(y * 64 + 11) * 4 + 3]).toBe(255);
      expect(cell[(y * 64 + 52) * 4 + 3]).toBe(255);
      expect(cell[(y * 64 + 53) * 4 + 3]).toBe(0);
    }
  });

  it('FR-910 a pennant keeps its transparent corners and is never stretched or cropped', () => {
    // A 64 x 42 pennant canvas: red triangular body with transparent corners.
    const pennant = image(64, 42, (x, y) => (Math.abs(y - 20.5) <= (63 - x) * 0.25 ? [180, 20, 20, 255] : [0, 0, 0, 0]));
    const cell = fitFlagRgba(pennant);
    expect(cell).toStrictEqual(pennant.rgba);
    // Top-left corner is transparent, the deep center row is opaque from the left edge.
    expect(cell[3]).toBe(0);
    expect(cell[(20 * 64) * 4 + 3]).toBe(255);
  });

  it('FR-910 a 2:1 source with two solid halves keeps left and right halves without distortion', () => {
    const src = image(100, 50, (x) => (x < 50 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const cell = fitFlagRgba(src, 64, 42);
    // 32 opaque rows (5..36): left columns red, right columns blue, boundary at column 32.
    expect(Array.from(cell.subarray((20 * 64 + 0) * 4, (20 * 64 + 0) * 4 + 4))).toStrictEqual([255, 0, 0, 255]);
    expect(Array.from(cell.subarray((20 * 64 + 31) * 4, (20 * 64 + 31) * 4 + 4))).toStrictEqual([255, 0, 0, 255]);
    expect(Array.from(cell.subarray((20 * 64 + 32) * 4, (20 * 64 + 32) * 4 + 4))).toStrictEqual([0, 0, 255, 255]);
    expect(Array.from(cell.subarray((20 * 64 + 63) * 4, (20 * 64 + 63) * 4 + 4))).toStrictEqual([0, 0, 255, 255]);
  });

  it('FR-910 a source smaller than the cell scales up to the largest fitting size', () => {
    const cell = fitFlagRgba(image(32, 21, () => [1, 2, 3, 255]));
    expect(opaqueBox(cell, 64, 42)).toStrictEqual({ x0: 0, y0: 0, x1: 63, y1: 41 });
    expect(Array.from(cell.subarray(0, 4))).toStrictEqual([1, 2, 3, 255]);
  });
});

describe('FR-909 FR-912 packFlagAtlas: deterministic atlas and descriptor', () => {
  const red = pngOf(64, 42, () => [255, 0, 0, 255]);
  const green = pngOf(64, 42, () => [0, 255, 0, 255]);
  const blue = pngOf(64, 42, () => [0, 0, 255, 255]);

  it('FR-912 packing twice gives identical bytes, descriptor and slots', () => {
    const a = packFlagAtlas([source('a', red), source('b', green), source('c', blue)], pngRgbaCodec);
    const b = packFlagAtlas([source('a', red), source('b', green), source('c', blue)], pngRgbaCodec);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.value.bytes).toStrictEqual(b.value.bytes);
    expect(a.value.descriptor).toStrictEqual(b.value.descriptor);
    expect([...a.value.slots]).toStrictEqual([...b.value.slots]);
  });

  it('FR-909 produces a valid RGBA PNG headed by shared checkFlagAtlasHeader, with the exact grid and sha256', () => {
    const packed = packFlagAtlas([source('a', red), source('b', green), source('c', blue)], pngRgbaCodec);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    const { bytes, descriptor, slots } = packed.value;
    const expected: FlagsDescriptor = {
      file: 'flags.png',
      width: FLAG_CELL_WIDTH,
      height: FLAG_CELL_HEIGHT,
      columns: 3,
      count: 3,
      sha256: sha256(bytes),
    };
    expect(descriptor).toStrictEqual(expected);
    expect(checkFlagAtlasHeader(bytes, descriptor)).toStrictEqual({ ok: true, value: { width: 192, height: 42 } });
    expect([...slots]).toStrictEqual([['a', 0], ['b', 1], ['c', 2]]);
    // PNG colour type 6 (RGBA) at IHDR byte 25.
    expect(bytes[25]).toBe(6);
    const decoded = pngRgbaCodec.decode(bytes);
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect([decoded.value.width, decoded.value.height]).toStrictEqual([192, 42]);
    expect(Array.from(decoded.value.rgba.subarray(0, 4))).toStrictEqual([255, 0, 0, 255]);
    expect(Array.from(decoded.value.rgba.subarray((64 + 0) * 4, (64 + 0) * 4 + 4))).toStrictEqual([0, 255, 0, 255]);
  });

  it('FR-909 FR-906 caps columns at 16 and places slot 16 on the second row', () => {
    const sources = Array.from({ length: 17 }, (_, i) => source(`f${i}`, i % 2 === 0 ? red : green));
    const packed = packFlagAtlas(sources, pngRgbaCodec);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    expect(packed.value.descriptor).toMatchObject({ columns: 16, count: 17, width: 64, height: 42 });
    expect(checkFlagAtlasHeader(packed.value.bytes, packed.value.descriptor).ok).toBe(true);
    const decoded = pngRgbaCodec.decode(packed.value.bytes);
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect([decoded.value.width, decoded.value.height]).toStrictEqual([1024, 84]);
    // Slot 16 sits at column 0, row 1.
    expect(Array.from(decoded.value.rgba.subarray((42 * 1024) * 4, (42 * 1024) * 4 + 4))).toStrictEqual([255, 0, 0, 255]);
    const one = packFlagAtlas([source('only', red)], pngRgbaCodec);
    if (!one.ok) throw new Error(JSON.stringify(one.errors));
    expect(one.value.descriptor).toMatchObject({ columns: 1, count: 1 });
  });

  it('FR-902 shared flag keys share one slot and the first occurrence wins', () => {
    const otherRed = pngOf(64, 42, () => [10, 20, 30, 255]);
    const packed = packFlagAtlas([source('a', red), source('b', green), source('a', otherRed)], pngRgbaCodec);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    expect(packed.value.descriptor.count).toBe(2);
    expect([...packed.value.slots]).toStrictEqual([['a', 0], ['b', 1]]);
    const decoded = pngRgbaCodec.decode(packed.value.bytes);
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect(Array.from(decoded.value.rgba.subarray(0, 4))).toStrictEqual([255, 0, 0, 255]);
  });

  it('FR-910 packs non-3:2 flags with transparent padding inside their cell', () => {
    const square = pngOf(42, 42, () => [12, 34, 56, 255]);
    const packed = packFlagAtlas([source('square', square)], pngRgbaCodec);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    const decoded = pngRgbaCodec.decode(packed.value.bytes);
    if (!decoded.ok) throw new Error('atlas does not decode');
    // Left 11 columns transparent, center opaque.
    expect(decoded.value.rgba[3]).toBe(0);
    expect(Array.from(decoded.value.rgba.subarray((20 * 64 + 32) * 4, (20 * 64 + 32) * 4 + 4))).toStrictEqual([12, 34, 56, 255]);
  });
});

describe('FR-910 source validation: SVG, size and invalid PNG are refused', () => {
  it('FR-910 an SVG source is refused as flag-bad-format', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="42"></svg>');
    const got = packFlagAtlas([source('svg', svg)], pngRgbaCodec);
    expect(got).toStrictEqual({ ok: false, errors: [{ kind: 'flag-bad-format', flag: 'svg' }] });
    expect(decodeFlagSource('svg', svg, pngRgbaCodec)).toStrictEqual({ ok: false, errors: [{ kind: 'flag-bad-format', flag: 'svg' }] });
  });

  it('FR-910 a source over 2 MiB is refused as flag-too-large before any decode', () => {
    let decoded = 0;
    const codec = { ...pngRgbaCodec, decode: (bytes: Uint8Array) => (decoded++, pngRgbaCodec.decode(bytes)) };
    const huge = new Uint8Array(FLAG_SOURCE_MAX_BYTES + 1);
    const got = packFlagAtlas([source('big', huge)], codec);
    expect(got).toStrictEqual({ ok: false, errors: [{ kind: 'flag-too-large', flag: 'big', bytes: FLAG_SOURCE_MAX_BYTES + 1 }] });
    expect(decoded).toBe(0);
  });

  it('FR-910 bytes with a PNG signature that do not decode are flag-invalid-png', () => {
    const broken = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect(packFlagAtlas([source('broken', broken)], pngRgbaCodec)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'flag-invalid-png', flag: 'broken' }],
    });
  });

  it('FR-909 an empty flag list is refused instead of writing an empty atlas', () => {
    expect(packFlagAtlas([], pngRgbaCodec)).toStrictEqual({ ok: false, errors: [{ kind: 'empty-flag-atlas' }] });
  });
});
