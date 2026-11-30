// Spec 043: the per-entry and faction tables are 2-D textures TABLE_WIDTH wide, so a map with more entries than the device's
// maximum texture size can still be drawn (SwiftShader reports 8192; `spain-municipios` has 8778 territories).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RGBAFormat, RGFormat, RedFormat } from 'three';
import { checkCapabilities } from '../src/core/capabilities';
import { MAX_ENTRIES, MAX_FACTIONS, TABLE_SHIFT, TABLE_WIDTH, tableCell, tableRows } from '../src/core/entries';
import type { EntryIndex } from '../src/core/entries';
import { createMapScene } from '../src/render/map-scene';
import { FRAGMENT_SHADER } from '../src/render/shader';
import { THEME, toMapTheme } from '../src/core/theme';

describe('FR-770 table cell math', () => {
  it('FR-770 the width is 256 = 2^shift, so a cell is a mask and a shift', () => {
    expect(TABLE_WIDTH).toBe(256);
    expect(2 ** TABLE_SHIFT).toBe(TABLE_WIDTH);
  });

  it('FR-770 entry i is at (i mod 256, floor(i / 256)), row-major', () => {
    expect(tableCell(0)).toStrictEqual({ x: 0, y: 0 });
    expect(tableCell(255)).toStrictEqual({ x: 255, y: 0 });
    expect(tableCell(256)).toStrictEqual({ x: 0, y: 1 });
    expect(tableCell(8778)).toStrictEqual({ x: 8778 % 256, y: Math.floor(8778 / 256) });
    expect(tableCell(65535)).toStrictEqual({ x: 255, y: 255 });
  });

  it('FR-770 a cell read back is the index it came from, and its texel offset is the index itself', () => {
    for (const i of [0, 1, 255, 256, 257, 4095, 8191, 8192, 8777, 8778, 65535]) {
      const { x, y } = tableCell(i);
      expect(y * TABLE_WIDTH + x).toBe(i);
    }
  });

  it('FR-770 rows cover the count: ceil(count / 256), never fewer than one', () => {
    expect(tableRows(0)).toBe(1);
    expect(tableRows(1)).toBe(1);
    expect(tableRows(256)).toBe(1);
    expect(tableRows(257)).toBe(2);
    expect(tableRows(8779)).toBe(35);
    expect(tableRows(MAX_ENTRIES + 1)).toBe(256);
    expect(tableRows(MAX_FACTIONS + 1)).toBe(256);
  });
});

function fakeIndex(entries: number): EntryIndex {
  const ids = new Uint32Array(entries);
  for (let i = 1; i < entries; i++) ids[i] = i;
  const fills: EntryIndex['fills'] = Array.from({ length: entries }, (_, i) => (i === 0 ? 'outside' : i % 5 === 0 ? 'sea' : 'land'));
  return { ids, fills, width: 2, height: 1, indexPixels: new Uint8Array([1, 0, 2, 0]) } as unknown as EntryIndex;
}

describe('FR-770 the tables are 256 x rows textures', () => {
  const entries = 8779;
  const factions = 300;
  const colorList = Array.from({ length: factions + 1 }, (_, i) => [i & 255, (i * 7) & 255, (i * 13) & 255] as [number, number, number]);

  it('FR-770 kinds, owners, before and marked are 256 wide, padded to whole rows, and the colours too', () => {
    const scene = createMapScene(fakeIndex(entries), colorList, toMapTheme(THEME));
    const rows = tableRows(entries);
    const t = scene.textures;
    for (const [tex, format, bytes] of [
      [t.kinds, RedFormat, 1],
      [t.owners, RGFormat, 2],
      [t.before, RGFormat, 2],
      [t.marked, RedFormat, 1],
    ] as const) {
      expect(tex.format).toBe(format);
      expect(tex.image.width).toBe(TABLE_WIDTH);
      expect(tex.image.height).toBe(rows);
      expect((tex.image.data as Uint8Array).length).toBe(TABLE_WIDTH * rows * bytes);
    }
    expect(t.colors.format).toBe(RGBAFormat);
    expect(t.colors.image.width).toBe(TABLE_WIDTH);
    expect(t.colors.image.height).toBe(tableRows(colorList.length));
    expect((t.colors.image.data as Uint8Array).length).toBe(TABLE_WIDTH * tableRows(colorList.length) * 4);
  });

  it('FR-770 an entry lands at its own texel: owner, kind and colour of the last entry are read at (x, y)', () => {
    const scene = createMapScene(fakeIndex(entries), colorList, toMapTheme(THEME));
    const table = new Uint16Array(entries);
    table[8778] = 0x1234;
    table[256] = 7;
    scene.setOwners(table);
    const owners = scene.textures.owners.image.data as Uint8Array;
    const at = (i: number): number => {
      const { x, y } = tableCell(i);
      const o = (y * TABLE_WIDTH + x) * 2;
      return owners[o]! + 256 * owners[o + 1]!;
    };
    expect(at(8778)).toBe(0x1234);
    expect(at(256)).toBe(7);
    expect(at(0)).toBe(0);
    expect(at(8779)).toBe(0); // padding stays empty
    const kinds = scene.textures.kinds.image.data as Uint8Array;
    expect(kinds[8778]).toBe(1);
    expect(kinds[8775]).toBe(2); // 8775 % 5 === 0: sea
    const colors = scene.textures.colors.image.data as Uint8Array;
    const c = tableCell(300);
    const o = (c.y * TABLE_WIDTH + c.x) * 4;
    expect([...colors.slice(o, o + 4)]).toStrictEqual([300 & 255, (300 * 7) & 255, (300 * 13) & 255, 255]);
  });

  it('FR-770 the earlier owners and the marks use the same cells', () => {
    const scene = createMapScene(fakeIndex(entries), colorList, toMapTheme(THEME));
    const before = new Uint16Array(entries);
    before[8700] = 513;
    scene.setFront({ before, field: { x0: 0, y0: 0, width: 1, height: 1, values: new Float32Array([0]) }, forward: 0.5 });
    const held = scene.textures.before.image.data as Uint8Array;
    expect([held[8700 * 2], held[8700 * 2 + 1]]).toStrictEqual([1, 2]);
    scene.setMarked(new Set([8778, 8700]));
    const marks = scene.textures.marked.image.data as Uint8Array;
    expect([marks[8778], marks[8700], marks[8701], marks[8779]]).toStrictEqual([1, 1, 0, 0]);
  });
});

describe('FR-771 one lookup helper', () => {
  const source = readFileSync(new URL('../src/render/shader.ts', import.meta.url), 'utf8');

  it('FR-771 every table is read through tableCell(): no texelFetch of a table with a row of 0 remains', () => {
    expect(FRAGMENT_SHADER).toContain('ivec2 tableCell(int i)');
    expect(FRAGMENT_SHADER).toContain('i & 255');
    expect(FRAGMENT_SHADER).toContain('i >> 8');
    expect(FRAGMENT_SHADER).not.toMatch(/ivec2\([^)]*,\s*0\)/);
    const tableReads = FRAGMENT_SHADER.match(/texelFetch\((?:table|uColors),/g) ?? [];
    expect(tableReads.length).toBeGreaterThan(0);
    for (const read of FRAGMENT_SHADER.match(/texelFetch\((?:table|uColors),[^;]*;/g) ?? []) expect(read).toContain('tableCell(');
  });

  it('FR-771 the shader constants come from core/entries, never written inline', () => {
    expect(source).toContain('TABLE_SHIFT');
    expect(source).toContain('TABLE_WIDTH');
  });
});

describe('FR-772 / FR-773 the capability check no longer looks at the tables', () => {
  it('FR-773 8778 territories under maxTextureSize 8192 (SwiftShader) and 2048 (the WebGL2 minimum) pass', () => {
    expect(checkCapabilities({ webgl2: true, maxTextureSize: 8192 }, 4096, 4096)).toStrictEqual([]);
    expect(checkCapabilities({ webgl2: true, maxTextureSize: 2048 }, 2048, 2048)).toStrictEqual([]);
  });

  it('FR-772 an id image larger than the device allows is still refused, naming the size', () => {
    expect(checkCapabilities({ webgl2: true, maxTextureSize: 8192 }, 8193, 100)).toStrictEqual([
      { kind: 'texture-too-small', maxTextureSize: 8192, required: 8193 },
    ]);
    expect(checkCapabilities({ webgl2: false, maxTextureSize: 0 }, 100, 100)).toStrictEqual([{ kind: 'no-webgl2' }]);
  });

  it('FR-772 the callers pass the image size only', () => {
    for (const file of ['ui/capture-main.ts', 'ui/main.ts', 'ui/live-main.ts']) {
      const code = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      expect(code).toMatch(/checkCapabilities\(probeCapabilities\(\), pkg\.width, pkg\.height\)/);
    }
  });
});
