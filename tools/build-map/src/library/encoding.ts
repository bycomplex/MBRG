// Spec 052 map library: compact geometry encoding shared by the generation tool.
// Coordinates are integer grid points. A ring is delta-encoded with zig-zag varints and written in
// base64url without padding. Pure and deterministic: same input, same text.

/** One point of the per-country integer grid. */
export type GridPoint = [number, number];

/** One coordinate in degrees. */
export type LonLat = [number, number];

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const REVERSE = new Map<string, number>([...ALPHABET].map((ch, i) => [ch, i]));

function zigzag(value: number): number {
  return value >= 0 ? value * 2 : -value * 2 - 1;
}

function unzigzag(value: number): number {
  return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
}

function pushVarint(bytes: number[], value: number): void {
  let v = zigzag(value);
  while (v >= 0x80) {
    bytes.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  bytes.push(v);
}

function toBase64Url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += ALPHABET[a >> 2]!;
    out += ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    if (c !== undefined) out += ALPHABET[c & 63]!;
  }
  return out;
}

/** Decodes base64url (no padding) to bytes; null when a character is outside the alphabet or the length is impossible. */
function fromBase64Url(text: string): number[] | null {
  if (text.length % 4 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    const values: number[] = [];
    for (const ch of chunk) {
      const v = REVERSE.get(ch);
      if (v === undefined) return null;
      values.push(v);
    }
    const a = values[0]!;
    const b = values[1] ?? 0;
    const c = values[2] ?? 0;
    const d = values[3] ?? 0;
    out.push((a << 2) | (b >> 4));
    if (values.length >= 3) out.push(((b & 15) << 4) | (c >> 2));
    if (values.length === 4) out.push(((c & 3) << 6) | d);
  }
  return out;
}

/**
 * Rounds a closed or open ring to the grid, removes consecutive repeated points and the closing duplicate.
 * Returns an open ring (no repeated first point at the end); fewer than three points means the ring vanished.
 */
export function quantizeRing(coords: readonly LonLat[], step: number): GridPoint[] {
  const out: GridPoint[] = [];
  for (const [lon, lat] of coords) {
    const x = Math.round(lon / step);
    const y = Math.round(lat / step);
    const last = out[out.length - 1];
    if (last !== undefined && last[0] === x && last[1] === y) continue;
    out.push([x, y]);
  }
  if (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (first[0] === last[0] && first[1] === last[1]) out.pop();
  }
  while (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) break;
    out.pop();
  }
  return out.length >= 3 ? out : [];
}

/** Encodes an open ring of grid points: the first point absolute, then delta pairs. */
export function encodeRing(points: readonly GridPoint[]): string {
  if (points.length === 0) return '';
  const bytes: number[] = [];
  const first = points[0]!;
  pushVarint(bytes, first[0]);
  pushVarint(bytes, first[1]);
  let px = first[0];
  let py = first[1];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    pushVarint(bytes, x - px);
    pushVarint(bytes, y - py);
    px = x;
    py = y;
  }
  return toBase64Url(bytes);
}

/** Decodes an encoded ring to its open list of grid points; null when malformed. */
export function decodeRing(text: string): GridPoint[] | null {
  if (text === '') return null;
  const bytes = fromBase64Url(text);
  if (bytes === null) return null;
  const values: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    let value = 0;
    let scale = 1;
    let terminated = false;
    while (i < bytes.length) {
      const byte = bytes[i++]!;
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) {
        terminated = true;
        break;
      }
      scale *= 0x80;
      if (scale > 2 ** 42) return null;
    }
    if (!terminated) return null;
    values.push(unzigzag(value));
  }
  if (values.length < 6 || values.length % 2 !== 0) return null;
  const points: GridPoint[] = [[values[0]!, values[1]!]];
  let px = values[0]!;
  let py = values[1]!;
  for (let k = 2; k < values.length; k += 2) {
    px += values[k]!;
    py += values[k + 1]!;
    points.push([px, py]);
  }
  return points.length >= 3 ? points : null;
}

/** Grid points to degrees, as an open ring. */
export function gridToLonLat(points: readonly GridPoint[], step: number): LonLat[] {
  return points.map(([x, y]) => [x * step, y * step]);
}

/** Grid points to degrees, closed (first point repeated at the end) for GeoJSON and drawing. */
export function gridToClosedLonLat(points: readonly GridPoint[], step: number): LonLat[] {
  const out = gridToLonLat(points, step);
  if (out.length > 0) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  }
  return out;
}

/** The positive nice step (1, 2 or 5 times a power of ten) not above `target`. */
export function niceStep(target: number): number {
  if (!Number.isFinite(target) || target <= 0) return 1e-4;
  const exponent = Math.floor(Math.log10(target));
  const base = 10 ** exponent;
  const mantissa = target / base;
  const mult = mantissa >= 5 ? 5 : mantissa >= 2 ? 2 : 1;
  return Number(`${mult}e${exponent}`);
}
