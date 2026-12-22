import { describe, expect, it } from 'vitest';
import { isValidName } from '@mbrg/shared';
import { INVENTED_COUNTS, inventedMap } from '../src/core/invented-map';

function ringArea(ring: readonly [number, number][]): number {
  let area = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

describe('spec 052 invented maps', () => {
  it('offers counts 16, 24, 36, 48 and 64 and refuses anything else', () => {
    expect([...INVENTED_COUNTS]).toStrictEqual([16, 24, 36, 48, 64]);
    expect(() => inventedMap(1, 20 as never)).toThrow(RangeError);
    expect(() => inventedMap(Number.NaN, 16)).toThrow(RangeError);
  });

  it('is deterministic by seed and count, with unique names and valid closed polygons near the equator', () => {
    for (const count of INVENTED_COUNTS) {
      const a = inventedMap(4821, count);
      const b = inventedMap(4821, count);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(a.zones).toHaveLength(count);
      expect(a.exclude).toStrictEqual([]);
      expect(a.regions).toStrictEqual([]);
      expect(a.insets).toStrictEqual([]);
      expect(a.params).toMatchObject({ side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false });
      expect(new Set(a.zones.map((z) => z.key)).size).toBe(count);
      const names = a.zones.map((z) => z.name);
      expect(new Set(names).size).toBe(count);
      expect(names.every((name) => isValidName(name) && /^[A-Za-z ]+$/.test(name))).toBe(true);
      let vertices = 0;
      for (const zone of a.zones) {
        expect(zone.polygons.length).toBeGreaterThan(0);
        let area = 0;
        for (const polygon of zone.polygons) {
          expect(polygon.outer.length).toBeGreaterThanOrEqual(4);
          expect(polygon.outer[0]).toStrictEqual(polygon.outer.at(-1));
          expect(ringArea(polygon.outer)).toBeGreaterThan(0);
          area += ringArea(polygon.outer);
          vertices += polygon.outer.length;
          for (const [lon, lat] of polygon.outer) {
            expect(lon).toBeGreaterThanOrEqual(-8.01);
            expect(lon).toBeLessThanOrEqual(8.01);
            expect(lat).toBeGreaterThanOrEqual(-6.01);
            expect(lat).toBeLessThanOrEqual(6.01);
          }
          for (const hole of polygon.holes) {
            expect(hole[0]).toStrictEqual(hole.at(-1));
          }
        }
        expect(area).toBeGreaterThan(0.05);
      }
      expect(vertices).toBeGreaterThan(300);
    }
  });

  it('changes shape and names when the seed changes', () => {
    const a = inventedMap(4821, 36);
    const b = inventedMap(7331, 36);
    expect(JSON.stringify(a.zones)).not.toBe(JSON.stringify(b.zones));
    expect(a.id).not.toBe(b.id);
  });

  it('keeps every territory contiguous and the land one single mass across seeds and all counts', () => {
    const GRID_W = 200;
    const GRID_H = 150;
    const CELL = 0.08;
    const WEST = -8;
    const SOUTH = -6;
    const cellsOfZone = (polygons: readonly { outer: readonly [number, number][]; holes: readonly (readonly [number, number][])[] }[]): Set<number> => {
      const cells = new Set<number>();
      for (let gy = 0; gy < GRID_H; gy++) {
        const y = SOUTH + (gy + 0.5) * CELL;
        const crossings: number[] = [];
        for (const polygon of polygons) {
          for (const ring of [polygon.outer, ...polygon.holes]) {
            for (let i = 0; i + 1 < ring.length; i++) {
              const [x1, y1] = ring[i]!;
              const [x2, y2] = ring[i + 1]!;
              if ((y1 <= y && y < y2) || (y2 <= y && y < y1)) {
                crossings.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
              }
            }
          }
        }
        crossings.sort((a, b) => a - b);
        for (let k = 0; k + 1 < crossings.length; k += 2) {
          const gx0 = Math.round((crossings[k]! - WEST) / CELL);
          const gx1 = Math.round((crossings[k + 1]! - WEST) / CELL);
          for (let gx = gx0; gx < gx1; gx++) {
            if (gx >= 0 && gx < GRID_W) cells.add(gy * GRID_W + gx);
          }
        }
      }
      return cells;
    };
    const connected = (cells: ReadonlySet<number>): boolean => {
      if (cells.size === 0) return false;
      const first = cells.values().next().value as number;
      const seen = new Set<number>([first]);
      const stack = [first];
      while (stack.length > 0) {
        const cell = stack.pop()!;
        const x = cell % GRID_W;
        const y = (cell - x) / GRID_W;
        for (const [nx, ny] of [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ] as [number, number][]) {
          if (nx < 0 || nx >= GRID_W || ny < 0 || ny >= GRID_H) continue;
          const next = ny * GRID_W + nx;
          if (cells.has(next) && !seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      return seen.size === cells.size;
    };
    for (const seed of [7, 4821, 314159]) {
      for (const count of INVENTED_COUNTS) {
        const map = inventedMap(seed, count);
        const land = new Set<number>();
        let total = 0;
        for (const zone of map.zones) {
          const cells = cellsOfZone(zone.polygons);
          expect(cells.size, `${seed}/${count}/${zone.key} cells`).toBeGreaterThan(0);
          expect(connected(cells), `${seed}/${count}/${zone.key} contiguous`).toBe(true);
          for (const cell of cells) land.add(cell);
          total += cells.size;
        }
        expect(total, `${seed}/${count} no overlap`).toBe(land.size);
        expect(connected(land), `${seed}/${count} single land mass`).toBe(true);
      }
    }
  });

  it('keeps grid vertices shared: every vertex lies on the same 0.08 degree lattice', () => {
    const map = inventedMap(99, 24);
    for (const zone of map.zones) {
      for (const polygon of zone.polygons) {
        for (const [lon, lat] of polygon.outer) {
          const gx = (lon + 8) / 0.08;
          const gy = (lat + 6) / 0.08;
          expect(Math.abs(gx - Math.round(gx))).toBeLessThan(1e-9);
          expect(Math.abs(gy - Math.round(gy))).toBeLessThan(1e-9);
        }
      }
    }
  });
});
