import { describe, expect, it } from 'vitest';
import { decodeIdPng } from '../src/core/png';
import { inflateStream } from '../src/ui/load';
import { concat, ihdr, chunk, SIGNATURE, zlib } from './helpers/png-builder';

describe('spec 052 T1.1 the viewer inflate step honours the bound', () => {
  it('inflates exactly as before when no bound is given, or when the bound is met', async () => {
    const data = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) & 255);
    const packed = await zlib(data);
    expect(Array.from(await inflateStream(packed))).toStrictEqual(Array.from(data));
    expect(Array.from(await inflateStream(packed, 5000))).toStrictEqual(Array.from(data));
  });

  it('rejects a stream that inflates past the bound without producing it', async () => {
    const bomb = await zlib(new Uint8Array(30 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(60 * 1024);
    await expect(inflateStream(bomb, 1000)).rejects.toThrow(RangeError);
  });

  it('decodeIdPng with the viewer inflate refuses a small file whose stream is a bomb', async () => {
    const bomb = await zlib(new Uint8Array(30 * 1024 * 1024));
    const png = concat([SIGNATURE, ihdr({ width: 2, height: 2 }), chunk('IDAT', bomb), chunk('IEND', new Uint8Array(0))]);
    expect(await decodeIdPng(png, inflateStream)).toStrictEqual({ ok: false, errors: [{ kind: 'invalid-png' }] });
  });
});
