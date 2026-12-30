import { expect } from 'vitest';
import { rasterize } from '../../../../tools/build-map/src/core/rasterize';
import { polygonsOf } from '../../../../tools/build-map/src/importer/pixels';
import { convertRegion } from './region-converted';
import { readRegion } from './library-files';

/** Provinces mode: no territory-sized grey holes inside the named selected countries. */
export async function expectNoGreyHolesInProvinces(regionId: string, isos: readonly string[]): Promise<void> {
  const { map, outcome } = await convertRegion('current', regionId, 'provinces');
  const excluded = new Set(map.exclude);
  for (const iso of isos) {
    const zones = map.zones.filter((z) => z.key.startsWith(`${iso}:`) && !excluded.has(z.key));
    expect(zones.length, `${regionId}:${iso} playable zones`).toBeGreaterThan(0);
    const polygons = zones.flatMap((z) =>
      z.polygons.map((p) => ({ outer: { coords: p.outer }, holes: p.holes.map((h) => ({ coords: h })) })),
    );
    const view = outcome.details.views.main;
    const side = map.params.side;
    const crop = map.params.crop ?? { x: 0, y: 0, width: side, height: side };
    const raster = rasterize(side, [{ value: 1, polygons: polygons.flatMap((p) => polygonsOf(view, [p])) }]);
    const zeros: number[] = [];
    for (let cy = 0; cy < outcome.height; cy++) {
      for (let cx = 0; cx < outcome.width; cx++) {
        const full = (cy + crop.y) * side + cx + crop.x;
        const cropped = cy * outcome.width + cx;
        if (raster[full] === 1 && outcome.pixels[cropped] === 0) zeros.push(cropped);
      }
    }
    // Missing provinces would leave territory-sized grey areas; only tiny lake/shore pixels may stay other land.
    expect(zeros.length, `${regionId}:${iso} grey pixels inside country`).toBeLessThanOrEqual(10);
    const pending = new Set(zeros);
    let largest = 0;
    while (pending.size > 0) {
      const start = pending.values().next().value as number;
      pending.delete(start);
      const queue = [start];
      let size = 0;
      while (queue.length > 0) {
        const p = queue.pop()!;
        size++;
        const x = p % outcome.width;
        const y = (p - x) / outcome.width;
        for (const q of [
          x > 0 ? p - 1 : -1,
          x + 1 < outcome.width ? p + 1 : -1,
          y > 0 ? p - outcome.width : -1,
          y + 1 < outcome.height ? p + outcome.width : -1,
        ]) {
          if (q >= 0 && pending.has(q)) {
            pending.delete(q);
            queue.push(q);
          }
        }
      }
      if (size > largest) largest = size;
    }
    expect(largest, `${regionId}:${iso} largest grey component inside country`).toBeLessThanOrEqual(4);
  }
}

/** A region map draws no grey context land inside its inset rectangles. */
export async function expectNoContextInsideInsets(regionId: string, mode: 'countries' | 'provinces'): Promise<void> {
  const { outcome: withContext } = await convertRegion('current', regionId, mode);
  const { outcome: withoutContext } = await convertRegion('current', regionId, mode, { context: false });
  const target = readRegion(regionId);
  expect(withContext.details.views.insets.length, `${regionId}-${mode} insets`).toBe(target.modes[mode]!.insets.length);
  let differences = 0;
  const params = target.modes[mode]!.params;
  const crop = params.crop ?? { x: 0, y: 0, width: withContext.width, height: withContext.height };
  const inInset = new Uint8Array(withContext.pixels.length);
  for (const inset of withContext.details.views.insets) {
    const { x, y, w, h } = inset.rect;
    for (let row = 0; row < h; row++) {
      const cy = y + row - crop.y;
      if (cy < 0 || cy >= withContext.height) continue;
      for (let col = 0; col < w; col++) {
        const cx = x + col - crop.x;
        if (cx < 0 || cx >= withContext.width) continue;
        const i = cy * withContext.width + cx;
        inInset[i] = 1;
        if ((withContext.pixels[i] === 0) !== (withoutContext.pixels[i] === 0)) differences++;
      }
    }
  }
  let contextPixels = 0;
  for (let i = 0; i < withContext.pixels.length; i++) {
    if (inInset[i] === 0 && withContext.pixels[i] === 0 && withoutContext.pixels[i] !== 0) contextPixels++;
  }
  expect(differences, `${regionId}-${mode} context inside an inset`).toBe(0);
  expect(contextPixels, `${regionId}-${mode} grey context outside insets`).toBeGreaterThan(100);
}
