// Spec 052 historical maps: small coastal pieces of shared context land are source-coast noise (Natural Earth
// land peeking out around a coarser Cliopatria coastline). Small coastal context components touching or near a
// faction go to that faction; large unowned land, inland lakes and far islands stay grey. Pure and deterministic.

/** Largest context component (km²) absorbed into a faction. */
export const MAX_CONTEXT_SLIVER_AREA_KM2 = 1500;
/** Largest gap (km) between a coastal context component and the faction that absorbs it. */
export const MAX_CONTEXT_SLIVER_GAP_KM = 15;

export interface ContextSliverInput {
  side: number;
  pixels: Uint32Array;
  /** 1 where the pixel is covered by the shared context land (not by an excluded/unselected primary unit or lake). */
  contextMask: Uint8Array;
  /** Land territory ids are 1..landCount; sea ids are greater than landCount; 0 is other land. */
  landCount: number;
  /** Map kilometres per pixel. */
  pixelKm: number;
}

export interface ContextSliverResult {
  components: number;
  pixels: number;
}

interface Offset {
  dx: number;
  dy: number;
  d2: number;
}

function gapOffsets(pixelKm: number): Offset[] {
  const maxGapPixels = MAX_CONTEXT_SLIVER_GAP_KM / pixelKm;
  if (!(maxGapPixels > 0) || !Number.isFinite(maxGapPixels)) return [];
  const radius = Math.ceil(maxGapPixels);
  const limit = maxGapPixels * maxGapPixels + 1e-9;
  const out: Offset[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx === 0 && dy === 0) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 <= limit) out.push({ dx, dy, d2 });
    }
  }
  out.sort((a, b) => a.d2 - b.d2 || a.dy - b.dy || a.dx - b.dx);
  return out;
}

/** Reassigns small coastal context components that touch or lie near a faction to the nearest/dominant faction. */
export function absorbContextSlivers(input: ContextSliverInput): ContextSliverResult {
  const { side, pixels, contextMask, landCount, pixelKm } = input;
  if (!(pixelKm > 0) || !Number.isFinite(pixelKm) || landCount < 1) return { components: 0, pixels: 0 };
  const maxPixels = Math.floor(MAX_CONTEXT_SLIVER_AREA_KM2 / (pixelKm * pixelKm));
  if (maxPixels < 1) return { components: 0, pixels: 0 };
  const offsets = gapOffsets(pixelKm);
  const total = side * side;
  const seen = new Uint8Array(total);
  const stack: number[] = [];
  let reassignedComponents = 0;
  let reassignedPixels = 0;
  for (let start = 0; start < total; start++) {
    if (pixels[start] !== 0 || seen[start] === 1) continue;
    seen[start] = 1;
    stack.push(start);
    let size = 0;
    let tooLarge = false;
    let hasContext = false;
    let touchesSea = false;
    let componentPixels: number[] = [];
    const contact = new Map<number, number>();
    while (stack.length > 0) {
      const p = stack.pop()!;
      size++;
      if (!tooLarge && size > maxPixels) {
        tooLarge = true;
        componentPixels = [];
        contact.clear();
      }
      if (!tooLarge) {
        componentPixels.push(p);
        if (contextMask[p] === 1) hasContext = true;
      }
      const x = p % side;
      const y = (p - x) / side;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= side) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= side) continue;
          const q = ny * side + nx;
          const value = pixels[q]!;
          if (value === 0) {
            if (seen[q] === 0) {
              seen[q] = 1;
              stack.push(q);
            }
          } else if (!tooLarge) {
            if (value >= 1 && value <= landCount) contact.set(value, (contact.get(value) ?? 0) + 1);
            else if (value > landCount) touchesSea = true;
          }
        }
      }
    }
    if (tooLarge || !hasContext || !touchesSea) continue;
    let target = 0;
    if (contact.size > 0) {
      let bestCount = -1;
      for (const [id, count] of contact) {
        if (count > bestCount || (count === bestCount && (target === 0 || id < target))) {
          bestCount = count;
          target = id;
        }
      }
    } else if (offsets.length > 0) {
      let bestD2 = Infinity;
      for (const p of componentPixels) {
        const x = p % side;
        const y = (p - x) / side;
        for (const off of offsets) {
          if (off.d2 > bestD2) break;
          const nx = x + off.dx;
          const ny = y + off.dy;
          if (nx < 0 || ny < 0 || nx >= side || ny >= side) continue;
          const value = pixels[ny * side + nx]!;
          if (value < 1 || value > landCount) continue;
          if (off.d2 < bestD2 || (off.d2 === bestD2 && (target === 0 || value < target))) {
            bestD2 = off.d2;
            target = value;
          }
          break;
        }
      }
    }
    if (target === 0) continue;
    for (const p of componentPixels) pixels[p] = target;
    reassignedComponents++;
    reassignedPixels += size;
  }
  return { components: reassignedComponents, pixels: reassignedPixels };
}
