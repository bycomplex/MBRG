import type { Result } from '@mbrg/shared';
import { rasterize, type RasterLayer } from '../core/rasterize';
import { normalizePolygon } from '../core/rings';
import type { SourcePolygon } from '../core/types';
import type { Unit } from './units';
import { insetHidesLand, visiblePolygons, type InsetError, type View, type ViewSet } from './views';

/** One value of the image and the selected units that make it up (a land territory, or the units of a sea zone). */
export interface PixelLayer {
  /** The map id of the entry (a land territory id, or the id of a sea zone). */
  value: number;
  units: readonly Unit[];
}

/** Internal marker for context-land pixels when the caller asks for a context mask; never kept in the output. */
export const CONTEXT_MARK = 0xfffffffe;

/** What the pixel step takes. */
export interface PixelInput {
  views: ViewSet;
  /** The land territories in map order (FR-605): a pixel in several goes to the first. */
  land: readonly PixelLayer[];
  /** The sea zones' units in the order of the zones (FR-605): they take only the water the land layers leave. */
  seas: readonly PixelLayer[];
  /** The polygons of every context feature, in list order (FR-589): other land, never units. */
  context: readonly (readonly SourcePolygon[])[];
  /** The excluded units and every unselected primary unit, in unit order: other land, never water. */
  other: readonly Unit[];
  /** Optional mask (side x side): set to 1 where the visible value 0 came from context land. */
  contextMask?: Uint8Array;
}

/**
 * One view's polygon conversion: the 003b ring normalisation (FR-115 rules 4 and 5, `normalizePolygon`), then the
 * view's ring mapping, `ringToUV`, the antimeridian fix (FR-600: an exactly-antimeridian vertex lies on its ring's
 * own side, so a ring split at the antimeridian rasterizes as the band it covers, never a stripe around the globe).
 * A hand-made view without the ring seam maps point by point through `toUV`, exactly as `toPixelPolygons` does.
 */
export function polygonsOf(view: View, polygons: readonly SourcePolygon[]): SourcePolygon[] {
  const ringUV: (coords: readonly (readonly [number, number])[]) => [number, number][] =
    view.ringToUV ?? ((coords) => coords.map(([lon, lat]) => view.toUV(lon, lat)));
  const out: SourcePolygon[] = [];
  for (const polygon of polygons) {
    const normalized = normalizePolygon(polygon);
    if (normalized === null) continue;
    out.push({
      outer: { coords: ringUV(normalized.outer.coords) },
      holes: normalized.holes.map((hole) => ({ coords: ringUV(hole.coords) })),
    });
  }
  return out;
}

/** The raster layers of one view: land in map order, then ONE value-0 layer of other land, then the sea units. */
function layersOf(view: View, members: ReadonlySet<Unit>, input: PixelInput): RasterLayer[] {
  const layer = (entry: PixelLayer): RasterLayer => ({
    value: entry.value,
    polygons: entry.units.filter((unit) => members.has(unit)).flatMap((unit) => polygonsOf(view, unit.polygons)),
  });
  const layers = input.land.map(layer);
  // other land: context features in list order (never inside an inset rectangle), then the excluded and unselected
  // units; a Lambert view ignores a polygon with a vertex beyond 90 degrees of arc from its centre
  const contextPolygons: SourcePolygon[] = [];
  if (view.kind !== 'inset') {
    for (const polygons of input.context) {
      for (const polygon of polygonsOf(view, visiblePolygons(view, polygons))) contextPolygons.push(polygon);
    }
  }
  const otherPolygons: SourcePolygon[] = [];
  for (const unit of input.other) {
    for (const polygon of polygonsOf(view, visiblePolygons(view, unit.polygons))) otherPolygons.push(polygon);
  }
  if (input.contextMask !== undefined) {
    if (contextPolygons.length > 0) layers.push({ value: CONTEXT_MARK, polygons: contextPolygons });
    layers.push({ value: 0, polygons: otherPolygons });
  } else {
    layers.push({ value: 0, polygons: [...contextPolygons, ...otherPolygons] });
  }
  for (const entry of input.seas) layers.push(layer(entry));
  return layers;
}

/**
 * FR-589, FR-602: assigns every pixel of the composed image by its centre (003b FR-115, `rasterize` unchanged), never
 * blending or inventing a value: the land territories in map order win, then other land (value 0: context features, the
 * excluded and the unselected primary units, never water), then the sea units, else water (`WATER`). Each view is
 * rasterized at its own side: the main view W x W, each inset its own square of side max(w, h), whose rectangle is
 * blitted to its place; no second W x W buffer exists. The pixels inside an inset rectangle come only from that inset's
 * projection. `inset-hides-land` fails when the main projection gives a pixel of a rectangle to a land territory.
 */
export function composePixels(input: PixelInput): Result<Uint32Array, InsetError> {
  const { views } = input;
  const main = rasterize(views.main.side, layersOf(views.main, new Set(views.mainUnits), input));
  if (input.contextMask !== undefined) {
    for (let i = 0; i < main.length; i++) {
      if (main[i] === CONTEXT_MARK) {
        input.contextMask[i] = 1;
        main[i] = 0;
      }
    }
  }
  const landValues = new Set(input.land.map((entry) => entry.value));
  const hidden = insetHidesLand(views, main, (value) => landValues.has(value));
  if (hidden.length > 0) return { ok: false, errors: hidden };
  for (const inset of views.insets) {
    const raster = rasterize(inset.side, layersOf(inset, new Set(inset.units), input));
    const { x, y, w, h } = inset.rect;
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const at = row * inset.side + col;
        if (raster[at] === CONTEXT_MARK) {
          if (input.contextMask !== undefined) input.contextMask[(y + row) * views.width + x + col] = 1;
          raster[at] = 0;
        }
      }
      main.set(raster.subarray(row * inset.side, row * inset.side + w), (y + row) * views.width + x);
    }
  }
  return { ok: true, value: main };
}
