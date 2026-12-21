// Synthetic PNG files for the shared decoder tests. Written independently of `src/png.ts`: its own CRC, chunk writer
// and forward row filters, and node's own zlib for compression and for the bounded inflate.
import { deflateSync, inflateSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (v: number): Uint8Array => Uint8Array.from([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat([Uint8Array.from(type, (c) => c.charCodeAt(0)), data]);
  return concat([u32(data.length), body, u32(crc32(body))]);
}

export const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function ihdr(width: number, height: number, colorType: number): Uint8Array {
  return chunk('IHDR', concat([u32(width), u32(height), Uint8Array.from([8, colorType, 0, 0, 0])]));
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Filtered scanlines of `bytes` (`bpp` bytes per pixel); `filters[y % filters.length]` is the filter type of row y. */
export function scanlines(bytes: Uint8Array, width: number, height: number, bpp: number, filters: number[]): Uint8Array {
  const stride = width * bpp;
  const out = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const type = filters[y % filters.length]!;
    out[y * (stride + 1)] = type;
    for (let x = 0; x < stride; x++) {
      const cur = bytes[y * stride + x]!;
      const left = x >= bpp ? bytes[y * stride + x - bpp]! : 0;
      const up = y > 0 ? bytes[(y - 1) * stride + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? bytes[(y - 1) * stride + x - bpp]! : 0;
      const predicted = type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : type === 4 ? paeth(left, up, upLeft) : 0;
      out[y * (stride + 1) + 1 + x] = (cur - predicted) & 255;
    }
  }
  return out;
}

/** A PNG made of IHDR, one IDAT with the given zlib bytes, IEND. */
export function pngWith(width: number, height: number, colorType: number, zlibBytes: Uint8Array): Uint8Array {
  return concat([SIGNATURE, ihdr(width, height, colorType), chunk('IDAT', zlibBytes), chunk('IEND', new Uint8Array(0))]);
}

/** 8-bit RGB PNG of 24-bit values (the id image). */
export function idPng(width: number, height: number, values: number[], filters: number[] = [0]): Uint8Array {
  const rgb = new Uint8Array(values.length * 3);
  values.forEach((v, i) => {
    rgb[i * 3] = (v >> 16) & 255;
    rgb[i * 3 + 1] = (v >> 8) & 255;
    rgb[i * 3 + 2] = v & 255;
  });
  return pngWith(width, height, 2, new Uint8Array(deflateSync(scanlines(rgb, width, height, 3, filters))));
}

/** 8-bit RGBA PNG of raw RGBA bytes (the flag atlas). */
export function rgbaPng(width: number, height: number, rgba: Uint8Array, filters: number[] = [0]): Uint8Array {
  return pngWith(width, height, 6, new Uint8Array(deflateSync(scanlines(rgba, width, height, 4, filters))));
}

/** Inflate that honours the bound like the server's will (`maxOutputLength` stops node's zlib early). */
export const boundedInflate = async (zlib: Uint8Array, maxOutput: number): Promise<Uint8Array> =>
  new Uint8Array(inflateSync(zlib, { maxOutputLength: Math.max(1, maxOutput) }));
