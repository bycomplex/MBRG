// Spec 052 FR-979.3: the built-in stripe flag tool (own work, CC0). Pure: a simple stripe spec goes in, a full 64 x 42
// opaque RGBA cell comes out. No external dependency, no DOM and no randomness.
import { FLAG_CELL, type Result } from '@mbrg/shared';

export interface StripeBandsSpec {
  readonly pattern: 'bands';
  readonly direction: 'horizontal' | 'vertical';
  /** Two to five `#rrggbb` colours, in drawing order. */
  readonly colors: readonly string[];
}

export interface StripeCrossSpec {
  readonly pattern: 'cross';
  /** `#rrggbb` field colour. */
  readonly field: string;
  /** `#rrggbb` colour of the centred vertical and horizontal bars. */
  readonly cross: string;
}

export type StripeFlagSpec = StripeBandsSpec | StripeCrossSpec;
export type StripeFlagError = { readonly kind: 'invalid-stripe-flag' };

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MIN_BANDS = 2;
const MAX_BANDS = 5;
const fail = (): { ok: false; errors: StripeFlagError[] } => ({ ok: false, errors: [{ kind: 'invalid-stripe-flag' }] });

function rgbOf(color: string): readonly [number, number, number] | undefined {
  if (!HEX_COLOR.test(color)) return undefined;
  return [Number.parseInt(color.slice(1, 3), 16), Number.parseInt(color.slice(3, 5), 16), Number.parseInt(color.slice(5, 7), 16)];
}

function paint(out: Uint8Array, x: number, y: number, rgb: readonly [number, number, number]): void {
  const at = (y * FLAG_CELL.width + x) * 4;
  out[at] = rgb[0];
  out[at + 1] = rgb[1];
  out[at + 2] = rgb[2];
  out[at + 3] = 255;
}

/**
 * FR-979.3: draws horizontal or vertical equal bands (2 to 5) or a field with a centred cross whose bars are one third
 * of each side. The result is a row-major 64 x 42 RGBA cell, fully opaque and deterministic.
 */
export function stripeCell(spec: StripeFlagSpec): Result<Uint8Array, StripeFlagError> {
  const { width, height } = FLAG_CELL;
  const out = new Uint8Array(width * height * 4);
  if (spec.pattern === 'bands') {
    if (!Array.isArray(spec.colors) || spec.colors.length < MIN_BANDS || spec.colors.length > MAX_BANDS) return fail();
    if (spec.direction !== 'horizontal' && spec.direction !== 'vertical') return fail();
    const colors = spec.colors.map(rgbOf);
    if (colors.some((color) => color === undefined)) return fail();
    const palette = colors as readonly (readonly [number, number, number])[];
    const count = palette.length;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = spec.direction === 'horizontal' ? Math.min(count - 1, Math.floor((y * count) / height)) : Math.min(count - 1, Math.floor((x * count) / width));
        paint(out, x, y, palette[index]!);
      }
    }
    return { ok: true, value: out };
  }
  if (spec.pattern === 'cross') {
    const field = rgbOf(spec.field);
    const cross = rgbOf(spec.cross);
    if (field === undefined || cross === undefined) return fail();
    const barWidth = Math.max(1, Math.round(width / 3));
    const barHeight = Math.max(1, Math.round(height / 3));
    const left = Math.floor((width - barWidth) / 2);
    const top = Math.floor((height - barHeight) / 2);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inCross = (x >= left && x < left + barWidth) || (y >= top && y < top + barHeight);
        paint(out, x, y, inCross ? cross : field);
      }
    }
    return { ok: true, value: out };
  }
  return fail();
}
