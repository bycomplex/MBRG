import { WATER } from '../../src/core/rasterize';

/** Builds a square pixel raster from rows of text: `W` = water, `.` = 0, digits = 1..9, lowercase letters = letterBase + (ch - 'a'). */
export function grid(rows: string[], letterBase = 11): { width: number; pixels: Uint32Array } {
  const width = rows.length;
  const pixels = new Uint32Array(width * width);
  rows.forEach((row, y) => {
    if (row.length !== width) throw new Error('the fixture must be square');
    [...row].forEach((ch, x) => {
      pixels[y * width + x] = ch === 'W' ? WATER : ch === '.' ? 0 : /\d/.test(ch) ? Number(ch) : letterBase + ch.charCodeAt(0) - 97;
    });
  });
  return { width, pixels };
}

/** Formats a square pixel raster back to text rows using the same encoding as `grid`. */
export function show(pixels: Uint32Array, width: number, letterBase = 11): string[] {
  const rows: string[] = [];
  for (let y = 0; y < width; y++) {
    rows.push(
      [...pixels.subarray(y * width, (y + 1) * width)]
        .map((v) => (v === WATER ? 'W' : v === 0 ? '.' : v >= letterBase ? String.fromCharCode(97 + v - letterBase) : String(v)))
        .join(''),
    );
  }
  return rows;
}
