// Theme constants (FR-139, FR-142, FR-143). Pure data: values proposed in plan section 6,
// confirmed at the screenshot review (NFR-27); the territory line values are tuned in T9.
import type { Rgb } from '@mbrg/shared';

export type FillClass = 'land' | 'sea' | 'outside';
export type BorderClass = 'faction' | 'territory' | 'coast' | 'sea-zone' | 'outer' | 'shore';

/** Line widths in screen (CSS) pixels that exist (thin lines on every map and screen, user 2026-12-23; were 1, 2 and 4). */
export type BorderWidth = 1 | 1.5;

/** Territory line parameters (spec Definitions): S0, S1, Amax, D. */
export interface TerritoryLineParams {
  fadeStart: number;
  fadeFull: number;
  maxOpacity: number;
  darken: number;
}

export interface Theme {
  palette: readonly Rgb[];
  /** When true, colour assignment falls back to the deterministic procedural palette as a last resort (FR-642). */
  procedural?: boolean;
  sea: Rgb;
  background: Rgb;
  /** Opaque colour of every class except `territory` (its colour comes from the owner). */
  border: Readonly<Record<Exclude<BorderClass, 'territory'>, Rgb>>;
  /** Width in screen (CSS) pixels. */
  width: Readonly<Record<BorderClass, BorderWidth>>;
  territoryLine: TerritoryLineParams;
}

/** Colour from a `#rrggbb` literal. */
function hex(text: string): Rgb {
  return [parseInt(text.slice(1, 3), 16), parseInt(text.slice(3, 5), 16), parseInt(text.slice(5, 7), 16)];
}

/**
 * Curated viewer palette, in assignment order (FR-141, FR-142, spec 033 FR-641): the original 12
 * colours first verbatim, followed by 8 cartographic colours matching the Spec 031 viewer aesthetic.
 */
export const PALETTE: readonly Rgb[] = [
  hex('#c0504d'), // red
  hex('#e8b04b'), // ochre
  hex('#6aa84f'), // green
  hex('#8e6bbf'), // purple
  hex('#e07b39'), // orange
  hex('#4bb3a7'), // teal
  hex('#d16fa6'), // pink
  hex('#a3c24a'), // lime
  hex('#8b5a3c'), // brown
  hex('#f2d65c'), // yellow
  hex('#c98fd6'), // lilac
  hex('#d4a373'), // tan
  // Spec 033 FR-641: 8 additional curated cartographic colours
  hex('#2e856e'), // deep emerald
  hex('#e67e88'), // coral rose
  hex('#4d60ad'), // Prussian blue
  hex('#9e436d'), // imperial burgundy
  hex('#82c9a0'), // verdigris mint
  hex('#768532'), // antique olive
  hex('#c4962c'), // antique brass
  hex('#5f5296'), // slate indigo
];

export const SEA: Rgb = hex('#9cc0dc');
/** Outside the image, other land and lakes (FR-143): a warm grey, not a water colour. */
export const BACKGROUND: Rgb = hex('#bdb8aa');

export const BORDER_COLORS: Readonly<Record<Exclude<BorderClass, 'territory'>, Rgb>> = {
  faction: hex('#4a3b2c'),
  outer: hex('#6b655a'),
  coast: hex('#2f5573'),
  shore: hex('#46708f'),
  'sea-zone': hex('#7fa6c6'),
};

export const BORDER_WIDTHS: Readonly<Record<BorderClass, BorderWidth>> = {
  faction: 1.5,
  outer: 1.5,
  coast: 1,
  'sea-zone': 1,
  shore: 1,
  territory: 1.5,
};

/** Initial territory line values (tuned in T9). */
export const TERRITORY_LINE: TerritoryLineParams = { fadeStart: 1.5, fadeFull: 2, maxOpacity: 0.3, darken: 0.65 };

export const THEME: Theme = {
  palette: PALETTE,
  procedural: true,
  sea: SEA,
  background: BACKGROUND,
  border: BORDER_COLORS,
  width: BORDER_WIDTHS,
  territoryLine: TERRITORY_LINE,
};

/**
 * What the rendering part needs of a theme. The backdrop colour (outside the image, other land, lakes)
 * is called `outside` here: the same fill class name the entry index uses.
 */
export interface MapTheme {
  sea: Rgb;
  outside: Rgb;
  border: Theme['border'];
  width: Theme['width'];
  territoryLine: TerritoryLineParams;
}

/** The theme as the rendering part reads it. */
export function toMapTheme(theme: Theme): MapTheme {
  return {
    sea: theme.sea,
    outside: theme.background,
    border: theme.border,
    width: theme.width,
    territoryLine: theme.territoryLine,
  };
}

/** Whether a fill-class table contains at least one sea zone entry. */
export function hasSeaEntries(fills: readonly FillClass[]): boolean {
  return fills.includes('sea');
}

/**
 * The theme as the rendering part reads it for a specific map. When a map has no sea entries
 * (for example map-library maps where water is entry kind `outside`), `outside` uses the sea
 * colour and its `outer` border matches a coast. Maps with sea zones stay unchanged.
 */
export function mapThemeFor(theme: Theme, fills: readonly FillClass[]): MapTheme {
  if (hasSeaEntries(fills)) return toMapTheme(theme);
  return {
    sea: theme.sea,
    outside: theme.sea,
    border: { ...theme.border, outer: theme.border.coast },
    width: { ...theme.width, outer: theme.width.coast },
    territoryLine: theme.territoryLine,
  };
}
