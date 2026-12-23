// Territory line mathematics (FR-138, FR-140). Pure.
import type { Rgb } from '@mbrg/shared';
import type { TerritoryLineParams } from './theme';

/** Spec Definitions: 0 for s <= a, 1 for s >= b, 3t^2 - 2t^3 with t = (s - a) / (b - a) between. */
export function smoothstep(a: number, b: number, s: number): number {
  if (s <= a) return 0;
  if (s >= b) return 1;
  const t = (s - a) / (b - a);
  return 3 * t * t - 2 * t * t * t;
}

/** Opacity of `territory` lines at a scale: Amax x smoothstep(S0, S1, s). Depends on the scale only (FR-140). */
export function territoryOpacity(scale: number, params: TerritoryLineParams): number {
  return params.maxOpacity * smoothstep(params.fadeStart, params.fadeFull, scale);
}

/** Colour of a `territory` line: each 8-bit channel c of the owner colour becomes floor(c x D). */
export function territoryLineColor(owner: Rgb, darken: number): Rgb {
  return [Math.floor(owner[0] * darken), Math.floor(owner[1] * darken), Math.floor(owner[2] * darken)];
}

/** Line width cap in CSS pixels: never thinner than `min`, never wider than `max`, on every map and screen. */
export const LINE_CAP = { min: 1, max: 1.5, perSide: 1 / 8 } as const;

/**
 * Widest line drawn at a scale: an eighth of the side, on screen, of the typical starting faction (`factionSide`,
 * in map units), clamped to `LINE_CAP`. Continuous in the scale. Without a size there is no cap. Every border
 * class is drawn at the smaller of its theme width and this. In float32, as the shader holds it.
 */
export function lineCap(factionSide: number | undefined, scale: number): number {
  if (factionSide === undefined || !(factionSide > 0)) return LINE_CAP.max;
  return Math.fround(Math.min(LINE_CAP.max, Math.max(LINE_CAP.min, factionSide * scale * LINE_CAP.perSide)));
}

/**
 * Side (square root of the area, map units) of the typical faction: the area-weighted median of the faction
 * areas, so half of the land is in factions at least that big and many tiny islands do not drag it down.
 */
export function typicalSide(areas: Iterable<number>): number | undefined {
  const sorted = [...areas].filter((a) => a > 0).sort((a, b) => a - b);
  const total = sorted.reduce((sum, a) => sum + a, 0);
  let sum = 0;
  for (const area of sorted) {
    sum += area;
    if (sum * 2 >= total) return Math.sqrt(area);
  }
  return undefined;
}
