// Pixel values <-> raw RGB bytes. Its own module so that the browser bundle never reaches `png-check` (node:zlib).
import { decodePixel, encodePixel } from '@mbrg/shared';

/** Pixel values (FR-106 domain) -> raw RGB bytes, three per value. */
export function toRgb(values: ArrayLike<number>): Uint8Array {
  const rgb = new Uint8Array(3 * values.length);
  for (let i = 0; i < values.length; i++) {
    const c = encodePixel(values[i]);
    if (!c.ok) throw new RangeError('pixel value outside 0..16777215');
    rgb[3 * i] = c.value[0];
    rgb[3 * i + 1] = c.value[1];
    rgb[3 * i + 2] = c.value[2];
  }
  return rgb;
}

/** Raw RGB bytes -> pixel values (R * 65,536 + G * 256 + B). */
export function fromRgb(rgb: Uint8Array): Uint32Array {
  const values = new Uint32Array(rgb.length / 3);
  for (let i = 0; i < values.length; i++) {
    const v = decodePixel(rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]);
    if (!v.ok) throw new RangeError('channel outside 0..255');
    values[i] = v.value;
  }
  return values;
}
