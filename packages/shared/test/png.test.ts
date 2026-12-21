import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { checkPackage, decodeIdPng, decodeRgbaPng, readPngHeader, withinPngLimits } from '../src/index';
import { boundedInflate, chunk, concat, idPng, ihdr, pngWith, rgbaPng, SIGNATURE } from './helpers/png-files';

const INVALID = { ok: false, errors: [{ kind: 'invalid-png' }] };
const mapFile = (map: string, file: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../maps/${map}/${file}`, import.meta.url)));
const sha = (values: Uint32Array): string => createHash('sha256').update(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)).digest('hex');

describe('T1.1 hostile files are refused before any large allocation', () => {
  it('a 1 KB file that declares 30,000 px is refused from its header, the inflate step never runs', async () => {
    const hostile = pngWith(30_000, 30_000, 2, new Uint8Array(deflateSync(new Uint8Array(900))));
    expect(hostile.length).toBeLessThan(1024);
    const inflate = vi.fn(boundedInflate);
    expect(await decodeIdPng(hostile, inflate, { maxSide: 4096, maxPixels: 16_777_216 })).toStrictEqual(INVALID);
    expect(await decodeRgbaPng(pngWith(30_000, 30_000, 6, new Uint8Array(10)), inflate, { maxSide: 4096 })).toStrictEqual(INVALID);
    expect(inflate).not.toHaveBeenCalled();
  });

  it('with no limits given a header whose raw data cannot fit one array is still refused before inflating', async () => {
    const inflate = vi.fn(boundedInflate);
    expect(await decodeIdPng(pngWith(30_000, 30_000, 2, new Uint8Array(10)), inflate)).toStrictEqual(INVALID);
    expect(await decodeIdPng(pngWith(0x7fffffff, 0x7fffffff, 2, new Uint8Array(10)), inflate)).toStrictEqual(INVALID);
    expect(inflate).not.toHaveBeenCalled();
  });

  it('a side or a pixel count past the limits is refused, one at the limit is decoded', async () => {
    const inflate = vi.fn(boundedInflate);
    const wide = idPng(8, 1, [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await decodeIdPng(wide, inflate, { maxSide: 7 })).toStrictEqual(INVALID);
    expect(await decodeIdPng(wide, inflate, { maxPixels: 7 })).toStrictEqual(INVALID);
    expect(inflate).not.toHaveBeenCalled();
    const ok = await decodeIdPng(wide, inflate, { maxSide: 8, maxPixels: 8 });
    expect(ok.ok && Array.from(ok.value.values)).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('a stream that inflates past the size of the header is refused, and the inflate step is told the exact size', async () => {
    const bomb = new Uint8Array(deflateSync(new Uint8Array(20 * 1024 * 1024)));
    expect(bomb.length).toBeLessThan(40 * 1024);
    const png = pngWith(2, 2, 2, bomb);
    const inflate = vi.fn(boundedInflate);
    expect(await decodeIdPng(png, inflate)).toStrictEqual(INVALID);
    expect(inflate).toHaveBeenCalledTimes(1);
    expect(inflate.mock.calls[0]?.[1]).toBe(2 * (1 + 3 * 2));
  });

  it('an inflate step that ignores the bound and returns a different size is still refused', async () => {
    const png = idPng(2, 2, [1, 2, 3, 4]);
    expect(await decodeIdPng(png, async () => new Uint8Array(1000))).toStrictEqual(INVALID);
    expect(await decodeIdPng(png, async () => new Uint8Array(3))).toStrictEqual(INVALID);
    expect(await decodeIdPng(png, async () => { throw new Error('corrupt'); })).toStrictEqual(INVALID);
  });

  it('readPngHeader reads size and colour type from the first 33 bytes only', () => {
    expect(readPngHeader(idPng(5, 7, new Array(35).fill(1)))).toStrictEqual({ width: 5, height: 7, colorType: 2 });
    expect(readPngHeader(mapFile('world-countries', 'flags.png'))).toStrictEqual({ width: 1024, height: 546, colorType: 6 });
    const head = idPng(5, 7, new Array(35).fill(1)).subarray(0, 33);
    expect(readPngHeader(head)).toStrictEqual({ width: 5, height: 7, colorType: 2 });
    expect(readPngHeader(head.subarray(0, 32))).toBeUndefined();
    expect(readPngHeader(new Uint8Array(0))).toBeUndefined();
    const flipped = head.slice();
    flipped[20] = flipped[20]! ^ 1; // inside the IHDR data: the CRC no longer matches
    expect(readPngHeader(flipped)).toBeUndefined();
    expect(readPngHeader(concat([SIGNATURE, chunk('IHDR', new Uint8Array(12)), new Uint8Array(20)]))).toBeUndefined();
  });

  it('withinPngLimits treats an unset limit as no limit', () => {
    const h = { width: 9000, height: 2, colorType: 2 };
    expect(withinPngLimits(h)).toBe(true);
    expect(withinPngLimits(h, { maxSide: 8999 })).toBe(false);
    expect(withinPngLimits(h, { maxPixels: 18_000 })).toBe(true);
    expect(withinPngLimits(h, { maxPixels: 17_999 })).toBe(false);
  });
});

describe('T1.1 RGBA decoding (the flag atlas format)', () => {
  const pixels = (n: number): Uint8Array => Uint8Array.from({ length: n * 4 }, (_, i) => (i * 37 + (i >> 3) * 11) & 255);

  for (const filters of [[0], [1], [2], [3], [4], [4, 0, 3, 1, 2]]) {
    it(`decodes exactly with row filters ${filters.join(',')}`, async () => {
      const data = pixels(13 * 9);
      const r = await decodeRgbaPng(rgbaPng(13, 9, data, filters), boundedInflate);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect([r.value.width, r.value.height]).toStrictEqual([13, 9]);
        expect(Array.from(r.value.data)).toStrictEqual(Array.from(data));
      }
    });
  }

  it('the committed world-countries flag atlas decodes to 1024 x 546 RGBA', async () => {
    const r = await decodeRgbaPng(mapFile('world-countries', 'flags.png'), boundedInflate, { maxSide: 4096 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.data.length).toBe(1024 * 546 * 4);
  });

  it('an RGB file is not an atlas and an RGBA file is not an id image', async () => {
    expect(await decodeRgbaPng(idPng(2, 2, [1, 2, 3, 4]), boundedInflate)).toStrictEqual(INVALID);
    expect(await decodeIdPng(rgbaPng(2, 2, pixels(4)), boundedInflate)).toStrictEqual(INVALID);
  });

  it('colour types other than 2 and 6, and a bit depth other than 8, are refused', async () => {
    const z = new Uint8Array(deflateSync(new Uint8Array(40)));
    for (const colorType of [0, 3, 4]) {
      expect(await decodeIdPng(pngWith(2, 2, colorType, z), boundedInflate)).toStrictEqual(INVALID);
      expect(await decodeRgbaPng(pngWith(2, 2, colorType, z), boundedInflate)).toStrictEqual(INVALID);
    }
    const sixteen = concat([SIGNATURE, chunk('IHDR', concat([Uint8Array.from([0, 0, 0, 2, 0, 0, 0, 2, 16, 6, 0, 0, 0])])), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))]);
    expect(await decodeRgbaPng(sixteen, boundedInflate)).toStrictEqual(INVALID);
    expect(ihdr(2, 2, 6).length).toBe(25);
  });
});

describe('T1.1 regression: the move changes no decoded value and no error', () => {
  // SHA-256 of the 24-bit values (little-endian Uint32), taken with the viewer's decoder BEFORE the move.
  const PINNED: Record<string, { width: number; height: number; sha256: string }> = {
    dev: { width: 2048, height: 2048, sha256: '1ae06aa5ea238160d6bfebe4b13f1e462c6367ea8b5fcb91aa3a9ee776e5a45d' },
    'spain-provinces': { width: 1536, height: 1536, sha256: '78305e05cb4096e68e9d2900d2d884fe4c0b79c9a7ae5aa0c5f36fc2617411ba' },
    'world-countries': { width: 4096, height: 2179, sha256: '29f4cf3f744cc1d6b64b9778673a87a4b32e0df9c19945f8456b0521da8c1bb0' },
  };

  for (const [map, pin] of Object.entries(PINNED)) {
    it(`${map}/ids.png decodes to the pinned values, with and without the 052 limits, and passes the package check`, async () => {
      const bytes = mapFile(map, 'ids.png');
      const plain = await decodeIdPng(bytes, boundedInflate);
      const limited = await decodeIdPng(bytes, boundedInflate, { maxSide: 4096, maxPixels: 16_777_216 });
      for (const r of [plain, limited]) {
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect([r.value.width, r.value.height, sha(r.value.values)]).toStrictEqual([pin.width, pin.height, pin.sha256]);
      }
      if (!plain.ok) return;
      const text = (file: string): unknown => JSON.parse(Buffer.from(mapFile(map, file)).toString('utf8'));
      expect(checkPackage(text('map.json'), text('presentation.json'), plain.value.width, plain.value.height, plain.value.values)).toStrictEqual([]);
    });
  }

  it('the same files that failed before fail the same way', async () => {
    const dev = mapFile('dev', 'ids.png');
    expect(await decodeIdPng(mapFile('world-countries', 'flags.png'), boundedInflate)).toStrictEqual(INVALID);
    expect(await decodeIdPng(dev.subarray(0, 5000), boundedInflate)).toStrictEqual(INVALID);
    const flipped = dev.slice();
    flipped[100] = flipped[100]! ^ 1;
    expect(await decodeIdPng(flipped, boundedInflate)).toStrictEqual(INVALID);
  });

  it('checkPackage keeps its order: an invalid map alone, else presentation errors then image errors', () => {
    expect(checkPackage(null, null, 1, 1, [0]).map((e) => e.kind)).toStrictEqual(['invalid-map']);
    const map = JSON.parse(Buffer.from(mapFile('dev', 'map.json')).toString('utf8')) as unknown;
    const kinds = checkPackage(map, { factions: [], territories: [] }, 1, 1, [0]).map((e) => e.kind);
    expect(kinds.indexOf('missing-presentation')).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf('missing-presentation')).toBeLessThan(kinds.indexOf('missing-territory-pixels'));
  });
});
