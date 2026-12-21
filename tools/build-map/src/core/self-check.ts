import { checkIdImage, checkPresentation, validateMap, type Result } from '@mbrg/shared';
import { fromRgb } from './rgb';
import type { BuildError, PngCodec } from './types';

/** The checks of `selfCheck` that need no encoded image: the map, then the presentation and the id image values. */
export function checkData(map: unknown, presentation: unknown, width: number, pixels: Uint32Array, height: number = width): BuildError[] {
  const mapResult = validateMap(map);
  if (!mapResult.ok) return [...mapResult.errors];

  const errors: BuildError[] = [];
  const named = checkPresentation(map, presentation);
  if (!named.ok) errors.push(...named.errors);
  const image = checkIdImage(map, width, height, pixels);
  if (!image.ok) errors.push(...image.errors);
  return errors;
}

/** The round trip of the encoded image, given what a decoder read back from it. */
export function checkRoundTrip(
  decoded: Result<{ width: number; height: number; values: Uint32Array }, BuildError>,
  width: number,
  height: number,
  pixels: Uint32Array,
): BuildError[] {
  if (!decoded.ok) return [...decoded.errors];
  const { value } = decoded;
  return value.width === width && value.height === height && sameValues(value.values, pixels) ? [] : [{ kind: 'png-round-trip-mismatch' }];
}

/**
 * FR-122: the checks on the in-memory outputs, in this order. An invalid map reports its errors
 * once and nothing else (the presentation and id image checks would only repeat them). Otherwise:
 * the presentation errors, then the id image errors, then the round trip of the encoded image:
 * `invalid-png` when it does not read back, `png-round-trip-mismatch` when it reads back to other
 * values or another size. An empty list means the package is valid. Pure (NFR-14).
 */
export function selfCheck(
  map: unknown,
  presentation: unknown,
  width: number,
  pixels: Uint32Array,
  png: Uint8Array,
  codec: PngCodec,
  height: number = width,
): BuildError[] {
  const errors = checkData(map, presentation, width, pixels, height);
  if (!validateMap(map).ok) return errors;

  const decoded = codec.decode(png);
  const read: Parameters<typeof checkRoundTrip>[0] = !decoded.ok
    ? decoded
    : { ok: true, value: { width: decoded.value.width, height: decoded.value.height, values: fromRgb(decoded.value.rgb) } };
  errors.push(...checkRoundTrip(read, width, height, pixels));
  return errors;
}

function sameValues(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
