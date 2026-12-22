import { describe, expect, it } from 'vitest';
import { WATER } from '../src/core/rasterize';
import { assignWater, isolateEnclosed, type SeaZone } from '../src/importer/sea-sources';

// Spec 052 NFR-285: the enclosed water sets still join the zone a search of every pair of pixels gives: the smallest
// squared distance between pixel centres to a pixel of a zone or reached from one, ties to the first zone, within the
// reach. Random grids from a fixed integer generator.
function generator(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state >>> 8) % n;
  };
}

const ZONES: SeaZone[] = [{ id: 11 }, { id: 12 }, { id: 13 }];
const LAND = 1;

function grid(random: (n: number) => number, width: number, waterShare: number, sources: number): Uint32Array {
  const pixels = new Uint32Array(width * width).map(() => (random(100) < waterShare ? WATER : LAND));
  for (let i = 0; i < sources; i++) pixels[random(width * width)] = ZONES[random(ZONES.length)]!.id;
  return pixels;
}

/** The expected result, by search of every pair: the water reached takes its zone first (the breadth-first search). */
function bruteForce(width: number, input: Uint32Array, reach: number): Uint32Array {
  const enclosed = isolateEnclosed(width, input, [...input.keys()].filter((i) => input[i]! >= 11 && input[i]! <= 13));
  const inSet = new Set(enclosed.flatMap((set) => set.pixels));
  // with no reach to enclose them, every set stays apart, so the reached water is what the full pass gives outside them
  const full = assignWater(width, input.slice(), ZONES).pixels;
  const out = full.slice();
  const labelled = [...input.keys()].filter((i) => !inSet.has(i) && full[i]! >= 11 && full[i]! <= 13);
  for (const set of enclosed) {
    let bestD2 = Infinity;
    let bestId = Infinity;
    for (const p of set.pixels) {
      for (const q of labelled) {
        const d2 = ((p % width) - (q % width)) ** 2 + (Math.floor(p / width) - Math.floor(q / width)) ** 2;
        if (d2 < bestD2 || (d2 === bestD2 && full[q]! < bestId)) {
          bestD2 = d2;
          bestId = full[q]!;
        }
      }
    }
    const value = bestD2 === Infinity || (reach > 0 && bestD2 > reach * reach) ? 0 : bestId;
    for (const p of set.pixels) out[p] = value;
  }
  return out;
}

describe('NFR-285 the nearest zone of an enclosed water set', () => {
  it('equals the search of every pair of pixels, ties and reach included', () => {
    const random = generator(52_032);
    let sets = 0;
    let lakes = 0;
    for (let run = 0; run < 600; run++) {
      const width = 3 + random(14);
      const input = grid(random, width, 25 + random(50), 1 + random(6));
      const reach = run % 2 === 0 ? 0 : 1 + random(5);
      const result = assignWater(width, input.slice(), ZONES, undefined, [], reach);
      expect(result.pixels, `run ${run}`).toStrictEqual(bruteForce(width, input, reach));
      sets += result.enclosed.length;
      lakes += result.lakes.length;
    }
    // not vacuous
    expect(sets).toBeGreaterThan(100);
    expect(lakes).toBeGreaterThan(50);
  }, 60_000);

  it('counts a zone that ties at one point of a row only, between two others', () => {
    // (5,1) is 5 pixels from all three: (0,1), (1,4) and (2,5); the middle one belongs to the first zone
    const width = 9;
    const pixels = new Uint32Array(width * width).fill(LAND);
    pixels[1 * width + 0] = 13;
    pixels[4 * width + 1] = 11;
    pixels[5 * width + 2] = 13;
    pixels[1 * width + 5] = WATER;
    const result = assignWater(width, pixels, ZONES);
    expect(result.pixels[1 * width + 5]).toBe(11);
  });
});
