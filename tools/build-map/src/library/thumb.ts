// Spec 052 map library: region thumbnails rendered from the real converted raster, with flat viewer
// palette fills, dark borders between countries, dark sea and grey neighbours. Pure and deterministic.
import { VIEWER_PALETTE_HEX } from './colors';

export { VIEWER_PALETTE_HEX };

export type Rgb = [number, number, number];

export const THUMB_WIDTH = 480;
export const THUMB_HEIGHT = 300;
/** Wider main margin used only for the thumbnail conversion so grey neighbours fill the 16:10 crop. */
export const THUMB_CONVERSION_MARGIN = 0.4;
export const THUMB_SEA: Rgb = [0x24, 0x41, 0x4d];
export const THUMB_GREY: Rgb = [0xbd, 0xb8, 0xaa];
export const THUMB_BORDER: Rgb = [0x1e, 0x27, 0x2b];

export function hexRgb(text: string | undefined): Rgb | undefined {
  if (text === undefined || !/^#[0-9a-fA-F]{6}$/.test(text)) return undefined;
  return [parseInt(text.slice(1, 3), 16), parseInt(text.slice(3, 5), 16), parseInt(text.slice(5, 7), 16)];
}

export interface ThumbTerritory {
  readonly id: number;
  readonly owner?: number;
}

export interface ThumbFaction {
  readonly id: number;
  readonly color?: string;
}

export interface ThumbInput {
  width: number;
  pixels: Uint32Array;
  territories: readonly ThumbTerritory[];
  factions: readonly ThumbFaction[];
  outWidth?: number;
  outHeight?: number;
  /** Optional source-pixel rectangle (continuous coordinates) to frame instead of cropping around selected land. */
  crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

export interface ThumbResult {
  width: number;
  height: number;
  /** RGB rows, three bytes per pixel. */
  rgb: Uint8Array;
  /** Indexed-colour form of the same image for the palette PNG encoder. */
  indices: Uint8Array;
  palette: Rgb[];
  /** Fraction of output pixels filled with a selected country colour (before the dark border pass). */
  landShare: number;
  /** Fraction of the source crop whose area is selected country land (area weighted before majority vote). */
  sourceLandShare: number;
  /** Distinct RGB colours in the output. */
  distinctColors: number;
}

/** Renders one region thumbnail (480 x 300 by default) from the converted raster. Pure and deterministic. */
export function renderRegionThumb(input: ThumbInput): ThumbResult {
  const { width, pixels, territories, factions } = input;
  const outW = input.outWidth ?? THUMB_WIDTH;
  const outH = input.outHeight ?? THUMB_HEIGHT;
  const palette = VIEWER_PALETTE_HEX.map((hex) => hexRgb(hex)!);

  // Class 0 = sea, class 1 = other land / grey neighbours, class 2+ = one owner (country).
  const ownerClass = new Map<number, number>();
  const colors: Rgb[] = [THUMB_SEA, THUMB_GREY];
  factions.forEach((faction, index) => {
    ownerClass.set(faction.id, colors.length);
    colors.push(hexRgb(faction.color) ?? palette[index % palette.length]!);
  });
  let maxValue = 0;
  for (const territory of territories) if (territory.id > maxValue) maxValue = territory.id;
  const classOf = new Int32Array(maxValue + 1).fill(-1);
  classOf[0] = 1;
  for (const territory of territories) {
    if (territory.id < 0 || territory.id > maxValue) continue;
    if (territory.owner === undefined) {
      classOf[territory.id] = 0;
      continue;
    }
    let cls = ownerClass.get(territory.owner);
    if (cls === undefined) {
      cls = colors.length;
      ownerClass.set(territory.owner, cls);
      colors.push(palette[(cls - 2) % palette.length]!);
    }
    classOf[territory.id] = cls;
  }
  const classAt = (value: number): number => (value >= 0 && value < classOf.length ? classOf[value]! : 0);

  const height = pixels.length / width;
  let cropX: number;
  let cropY: number;
  let cropW: number;
  let cropH: number;
  if (input.crop !== undefined) {
    const crop = input.crop;
    if (
      !Number.isFinite(crop.x) ||
      !Number.isFinite(crop.y) ||
      !Number.isFinite(crop.width) ||
      !Number.isFinite(crop.height) ||
      crop.width <= 0 ||
      crop.height <= 0 ||
      crop.x < 0 ||
      crop.y < 0 ||
      crop.x + crop.width > width + 1e-9 ||
      crop.y + crop.height > height + 1e-9
    ) {
      throw new Error('thumb:crop');
    }
    cropX = crop.x;
    cropY = crop.y;
    cropW = crop.width;
    cropH = crop.height;
  } else {
    // Crop to the selected countries' land plus a small margin, in a 16:10 frame.
    let minX = width;
    let maxX = -1;
    let minY = width;
    let maxY = -1;
    for (let p = 0; p < pixels.length; p++) {
      if (classAt(pixels[p]!) < 2) continue;
      const x = p % width;
      const y = (p - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxX < minX) {
      minX = 0;
      minY = 0;
      maxX = width - 1;
      maxY = width - 1;
    }
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    const margin = 0.04 * Math.max(boxW, boxH);
    cropW = boxW + 2 * margin;
    cropH = boxH + 2 * margin;
    const aspect = outW / outH;
    if (cropW / cropH < aspect) {
      const next = cropH * aspect;
      cropW = next;
    } else {
      const next = cropW / aspect;
      cropH = next;
    }
    const centerX = (minX + maxX + 1) / 2;
    const centerY = (minY + maxY + 1) / 2;
    cropX = centerX - cropW / 2;
    cropY = centerY - cropH / 2;
  }

  const classes = new Uint32Array(outW * outH);
  const classVotes = new Map<number, number>();
  let landArea = 0;
  let totalArea = 0;
  const sx = cropW / outW;
  const sy = cropH / outH;
  for (let oy = 0; oy < outH; oy++) {
    const y0 = cropY + oy * sy;
    const y1 = y0 + sy;
    const iy0 = Math.max(0, Math.floor(y0));
    const iy1 = Math.min(height - 1, Math.ceil(y1) - 1);
    for (let ox = 0; ox < outW; ox++) {
      const x0 = cropX + ox * sx;
      const x1 = x0 + sx;
      const ix0 = Math.max(0, Math.floor(x0));
      const ix1 = Math.min(width - 1, Math.ceil(x1) - 1);
      classVotes.clear();
      let inside = 0;
      for (let iy = iy0; iy <= iy1; iy++) {
        const wy = Math.min(y1, iy + 1) - Math.max(y0, iy);
        if (wy <= 0) continue;
        for (let ix = ix0; ix <= ix1; ix++) {
          const wx = Math.min(x1, ix + 1) - Math.max(x0, ix);
          if (wx <= 0) continue;
          const weight = wx * wy;
          const cls = classAt(pixels[iy * width + ix]!);
          classVotes.set(cls, (classVotes.get(cls) ?? 0) + weight);
          inside += weight;
          if (cls >= 2) landArea += weight;
        }
      }
      totalArea += sx * sy;
      // Outside the source raster counts as sea.
      const outside = sx * sy - inside;
      if (outside > 0) classVotes.set(0, (classVotes.get(0) ?? 0) + outside);
      let bestClass = 0;
      let bestWeight = -1;
      for (const [cls, weight] of classVotes) {
        if (weight > bestWeight || (weight === bestWeight && cls > bestClass)) {
          bestClass = cls;
          bestWeight = weight;
        }
      }
      classes[oy * outW + ox] = bestClass;
    }
  }

  const rgb = new Uint8Array(outW * outH * 3);
  let landPixels = 0;
  const border = new Uint8Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const i = y * outW + x;
      const cls = classes[i]!;
      if (cls >= 2) {
        landPixels++;
        // A thin dark line on the left/top side of a country border (selected country or grey neighbour).
        const right = x + 1 < outW ? classes[i + 1]! : -1;
        const down = y + 1 < outH ? classes[i + outW]! : -1;
        if ((right >= 1 && right !== cls) || (down >= 1 && down !== cls)) border[i] = 1;
      }
    }
  }
  const paletteIndex = new Map<number, number>();
  const outPalette: Rgb[] = [];
  const paletteOf = (color: Rgb): number => {
    const key = (color[0] << 16) | (color[1] << 8) | color[2];
    let index = paletteIndex.get(key);
    if (index === undefined) {
      index = outPalette.length;
      paletteIndex.set(key, index);
      outPalette.push(color);
    }
    return index;
  };
  const indices = new Uint8Array(outW * outH);
  const distinct = new Set<number>();
  for (let i = 0; i < outW * outH; i++) {
    const color = border[i] === 1 ? THUMB_BORDER : colors[classes[i]!] ?? THUMB_SEA;
    rgb[3 * i] = color[0];
    rgb[3 * i + 1] = color[1];
    rgb[3 * i + 2] = color[2];
    indices[i] = paletteOf(color);
    distinct.add((color[0] << 16) | (color[1] << 8) | color[2]);
  }
  return {
    width: outW,
    height: outH,
    rgb,
    indices,
    palette: outPalette,
    landShare: landPixels / (outW * outH),
    sourceLandShare: totalArea > 0 ? landArea / totalArea : 0,
    distinctColors: distinct.size,
  };
}
