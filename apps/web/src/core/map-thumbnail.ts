// Pure map thumbnail source selection, fast neighbor-aware coloring and RGBA rasterization.
// No DOM, no I/O, no ambient time or randomness. Designed to stay fast (< 5 ms) even on
// 8,778-territory maps like spain-municipios.
import type { Rgb } from '@mbrg/shared';
import { atlasPlates, type AtlasPlate } from './landing-atlas';
import type { MapCounts } from './map-catalog';
import { THEME } from './theme';

export interface ThumbnailTerritory {
  readonly id: number;
  readonly sea: boolean;
  readonly owner: number | undefined;
  readonly neighbors: readonly number[];
}

export interface ThumbnailMap {
  readonly territories: readonly ThumbnailTerritory[];
  readonly counts: MapCounts;
}

export interface ThumbnailSourceSelection {
  readonly url: string | undefined;
  readonly origin: 'rendered' | 'static' | 'none';
}

export interface ThumbnailColorLookup {
  readonly landColors: ReadonlyMap<number, Rgb>;
  readonly seaIds: ReadonlySet<number>;
  readonly ownerByTerritory: ReadonlyMap<number, number>;
}

export interface RasterResult {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

// Dark cartographic backdrop matching --hud-umber (#120e0b) so contained thumbnails blend seamlessly.
const OUTSIDE_RGB: Rgb = [18, 14, 11];
const SEA_RGB: Rgb = [24, 34, 42];
const SEA_BORDER_RGB: Rgb = [31, 44, 54];
const LAND_SCALE = 0.82;

/** Returns the static pre-rendered plate URL that belongs to `mapId`, or undefined if none matches. */
export function staticPlateForMap(mapId: string, plates: readonly AtlasPlate[] = atlasPlates()): string | undefined {
  for (const plate of plates) {
    if (plate.mapId === mapId) return plate.assetUrl;
  }
  return undefined;
}

/**
 * Chooses the thumbnail image source for a map card:
 * 1. Dynamically rendered preview from the map's own public package.
 * 2. Pre-rendered static plate ONLY if one exists for the exact same mapId.
 * 3. No image (clean cartographic fallback), never another map's asset.
 */
export function selectThumbnailSource(
  mapId: string,
  renderedUrl: string | undefined,
  plates: readonly AtlasPlate[] = atlasPlates(),
): ThumbnailSourceSelection {
  if (renderedUrl !== undefined && renderedUrl !== '') {
    return { url: renderedUrl, origin: 'rendered' };
  }
  const plate = staticPlateForMap(mapId, plates);
  if (plate !== undefined) {
    return { url: plate, origin: 'static' };
  }
  return { url: undefined, origin: 'none' };
}

/** Chooses the page background image for the selected map using the same strict per-map rule. */
export function selectBackgroundSource(
  mapId: string,
  renderedUrl: string | undefined,
  plates: readonly AtlasPlate[] = atlasPlates(),
): ThumbnailSourceSelection {
  return selectThumbnailSource(mapId, renderedUrl, plates);
}

/** Parses a public map.json object into lightweight territories and faction/territory counts. */
export function parseThumbnailMap(raw: unknown): ThumbnailMap | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.territories) || record.territories.length < 1) return undefined;

  const territories: ThumbnailTerritory[] = [];
  const owners = new Set<number>();
  let landCount = 0;

  for (const item of record.territories) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = item as Record<string, unknown>;
    const id = entry.id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) continue;
    const sea = entry.kind === 'sea';
    const owner = !sea && typeof entry.owner === 'number' && Number.isInteger(entry.owner) ? entry.owner : undefined;
    if (!sea && owner !== undefined) {
      owners.add(owner);
      landCount++;
    }
    const rawNeighbors = Array.isArray(entry.neighbors) ? entry.neighbors : [];
    const neighbors: number[] = [];
    for (const n of rawNeighbors) {
      if (typeof n === 'number' && Number.isInteger(n) && n >= 1) neighbors.push(n);
    }
    territories.push({ id, sea, owner, neighbors });
  }

  if (territories.length < 1 || owners.size < 1) return undefined;
  return {
    territories,
    counts: { factions: owners.size, territories: landCount > 0 ? landCount : territories.length },
  };
}

/** Computes target preview dimensions preserving aspect ratio without upscaling. */
export function fitPreviewDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
): { readonly width: number; readonly height: number } {
  const sw = Math.max(1, Math.trunc(srcWidth));
  const sh = Math.max(1, Math.trunc(srcHeight));
  const mw = Math.max(1, Math.trunc(maxWidth));
  const mh = Math.max(1, Math.trunc(maxHeight));
  const scale = Math.min(1, mw / sw, mh / sh);
  return {
    width: Math.max(1, Math.round(sw * scale)),
    height: Math.max(1, Math.round(sh * scale)),
  };
}

function scaleRgb(rgb: Rgb, factor: number): Rgb {
  return [
    Math.round(rgb[0] * factor),
    Math.round(rgb[1] * factor),
    Math.round(rgb[2] * factor),
  ];
}

/**
 * Fast O(V + E) greedy faction coloring using a 32-bit neighbor bitmask over the curated palette.
 * Keeps adjacent land factions visually distinct without building O(K^2) sea cliques.
 */
export function buildThumbnailColors(
  map: ThumbnailMap,
  palette: readonly Rgb[] = THEME.palette,
): ThumbnailColorLookup {
  const seaIds = new Set<number>();
  const ownerByTerritory = new Map<number, number>();
  const factionOrder: number[] = [];
  const seenFaction = new Set<number>();

  for (const t of map.territories) {
    if (t.sea) {
      seaIds.add(t.id);
    } else if (t.owner !== undefined) {
      ownerByTerritory.set(t.id, t.owner);
      if (!seenFaction.has(t.owner)) {
        seenFaction.add(t.owner);
        factionOrder.push(t.owner);
      }
    }
  }

  // Build compact land-only faction adjacency lists.
  const landAdj = new Map<number, number[]>();
  for (const t of map.territories) {
    if (t.sea || t.owner === undefined) continue;
    const owner = t.owner;
    let list = landAdj.get(owner);
    for (let i = 0; i < t.neighbors.length; i++) {
      const other = ownerByTerritory.get(t.neighbors[i]!);
      if (other !== undefined && other !== owner) {
        if (list === undefined) {
          list = [];
          landAdj.set(owner, list);
        }
        list.push(other);
      }
    }
  }

  const count = Math.min(palette.length, 30);
  const scaled = palette.slice(0, count).map((rgb) => scaleRgb(rgb, LAND_SCALE));
  const factionColorIdx = new Map<number, number>();

  for (let i = 0; i < factionOrder.length; i++) {
    const f = factionOrder[i]!;
    const neighbors = landAdj.get(f);
    let usedMask = 0;
    if (neighbors !== undefined) {
      for (let j = 0; j < neighbors.length; j++) {
        const c = factionColorIdx.get(neighbors[j]!);
        if (c !== undefined) usedMask |= 1 << c;
      }
    }
    const start = i % count;
    let chosen = start;
    for (let offset = 0; offset < count; offset++) {
      const candidate = (start + offset) % count;
      if ((usedMask & (1 << candidate)) === 0) {
        chosen = candidate;
        break;
      }
    }
    factionColorIdx.set(f, chosen);
  }

  const landColors = new Map<number, Rgb>();
  for (const [tid, owner] of ownerByTerritory) {
    const idx = factionColorIdx.get(owner) ?? 0;
    landColors.set(tid, scaled[idx]!);
  }

  return { landColors, seaIds, ownerByTerritory };
}

function quantileBounds(counts: Uint32Array, total: number, lowFrac: number, highFrac: number): [number, number] {
  const lowTarget = Math.max(1, Math.floor(total * lowFrac));
  const highTarget = Math.max(lowTarget, Math.ceil(total * highFrac));
  let acc = 0;
  let minIdx = 0;
  let maxIdx = counts.length - 1;
  let foundMin = false;
  for (let i = 0; i < counts.length; i++) {
    acc += counts[i]!;
    if (!foundMin && acc >= lowTarget) {
      minIdx = i;
      foundMin = true;
    }
    if (acc >= highTarget) {
      maxIdx = i;
      break;
    }
  }
  return [minIdx, maxIdx];
}

/**
 * Rasterizes nearest-neighbor sampled `ids.png` RGBA pixels into a land-focused framed preview
 * with real faction colors, muted cartographic sea and crisp 1px borders.
 * Framing follows the core land mass (2%..98% quantiles + margin) so distant tiny islands or
 * wide ocean margins do not shrink the map inside card thumbnails.
 */
export function rasterizeThumbnail(
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  lookup: ThumbnailColorLookup,
): RasterResult | undefined {
  if (srcWidth < 1 || srcHeight < 1 || srcRgba.length < srcWidth * srcHeight * 4) return undefined;

  const total = srcWidth * srcHeight;
  const ids = new Uint32Array(total);
  const landCol = new Uint32Array(srcWidth);
  const landRow = new Uint32Array(srcHeight);
  let landPixels = 0;
  let anyMinX = srcWidth;
  let anyMinY = srcHeight;
  let anyMaxX = -1;
  let anyMaxY = -1;

  for (let y = 0; y < srcHeight; y++) {
    const row = y * srcWidth;
    for (let x = 0; x < srcWidth; x++) {
      const idx = row + x;
      const p = idx * 4;
      const id = (srcRgba[p]! << 16) | (srcRgba[p + 1]! << 8) | srcRgba[p + 2]!;
      const isLand = id !== 0 && lookup.landColors.has(id);
      const isSea = !isLand && id !== 0 && lookup.seaIds.has(id);
      if (isLand || isSea) {
        ids[idx] = id;
        if (x < anyMinX) anyMinX = x;
        if (x > anyMaxX) anyMaxX = x;
        if (y < anyMinY) anyMinY = y;
        if (y > anyMaxY) anyMaxY = y;
        if (isLand) {
          landCol[x] = landCol[x]! + 1;
          landRow[y] = landRow[y]! + 1;
          landPixels++;
        }
      }
    }
  }

  if (anyMaxX < anyMinX || anyMaxY < anyMinY) return undefined;

  let minX = anyMinX;
  let maxX = anyMaxX;
  let minY = anyMinY;
  let maxY = anyMaxY;

  if (landPixels >= 64) {
    const [qMinX, qMaxX] = quantileBounds(landCol, landPixels, 0.02, 0.98);
    const [qMinY, qMaxY] = quantileBounds(landRow, landPixels, 0.02, 0.98);
    const spanX = Math.max(1, qMaxX - qMinX + 1);
    const spanY = Math.max(1, qMaxY - qMinY + 1);
    const marginX = Math.round(spanX * 0.08);
    const marginY = Math.round(spanY * 0.08);
    minX = Math.max(0, qMinX - marginX);
    maxX = Math.min(srcWidth - 1, qMaxX + marginX);
    minY = Math.max(0, qMinY - marginY);
    maxY = Math.min(srcHeight - 1, qMaxY + marginY);
  }

  const outW = maxX - minX + 1;
  const outH = maxY - minY + 1;
  const rgba = new Uint8ClampedArray(outW * outH * 4);

  // Fill backdrop with --hud-umber (#120e0b).
  for (let i = 0; i < outW * outH; i++) {
    const p = i * 4;
    rgba[p] = OUTSIDE_RGB[0];
    rgba[p + 1] = OUTSIDE_RGB[1];
    rgba[p + 2] = OUTSIDE_RGB[2];
    rgba[p + 3] = 255;
  }

  for (let y = minY; y <= maxY; y++) {
    const srcRow = y * srcWidth;
    const dstRow = (y - minY) * outW;
    for (let x = minX; x <= maxX; x++) {
      const id = ids[srcRow + x]!;
      if (id === 0) continue;

      const rightId = x + 1 < srcWidth ? ids[srcRow + x + 1]! : 0;
      const downId = y + 1 < srcHeight ? ids[srcRow + srcWidth + x]! : 0;
      const dst = (dstRow + (x - minX)) * 4;

      if (lookup.seaIds.has(id)) {
        const seaEdge =
          (rightId !== 0 && rightId !== id && lookup.seaIds.has(rightId)) ||
          (downId !== 0 && downId !== id && lookup.seaIds.has(downId));
        const rgb = seaEdge ? SEA_BORDER_RGB : SEA_RGB;
        rgba[dst] = rgb[0];
        rgba[dst + 1] = rgb[1];
        rgba[dst + 2] = rgb[2];
        continue;
      }

      const base = lookup.landColors.get(id);
      if (base === undefined) continue;
      const owner = lookup.ownerByTerritory.get(id);

      let factor = 1;
      if (rightId !== id || downId !== id) {
        const rightIsLand = rightId !== 0 && lookup.landColors.has(rightId);
        const downIsLand = downId !== 0 && lookup.landColors.has(downId);
        if (!rightIsLand || !downIsLand) {
          // Coastline or outer map edge.
          factor = 0.45;
        } else if (
          lookup.ownerByTerritory.get(rightId) !== owner ||
          lookup.ownerByTerritory.get(downId) !== owner
        ) {
          // Political faction border.
          factor = 0.52;
        } else {
          // Internal territory line within the same faction.
          factor = 0.86;
        }
      }

      rgba[dst] = Math.round(base[0] * factor);
      rgba[dst + 1] = Math.round(base[1] * factor);
      rgba[dst + 2] = Math.round(base[2] * factor);
    }
  }

  return { width: outW, height: outH, rgba };
}
