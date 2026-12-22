import { describe, expect, it } from 'vitest';
import { decodeRing, encodeRing, gridToClosedLonLat, niceStep, quantizeRing } from '../src/library/encoding';

describe('spec 052 library geometry encoding', () => {
  it('quantizes a ring to the grid, drops repeated and closing points, and drops degenerate rings', () => {
    const step = 0.5;
    const q = quantizeRing([[0, 0], [0.1, 0.1], [1, 0], [1, 0], [1, 1], [0, 1], [0, 0]], step);
    expect(q).toStrictEqual([[0, 0], [2, 0], [2, 2], [0, 2]]);
    expect(quantizeRing([[0, 0], [0.1, 0.1], [0, 0]], step)).toStrictEqual([]);
    expect(quantizeRing([[0, 0], [1, 0], [1, 1], [0, 0]], step)).toStrictEqual([[0, 0], [2, 0], [2, 2]]);
  });

  it('keeps shared borders identical: two rings with extra rounded points on the same edge give the same grid vertices', () => {
    const step = 1;
    const left = quantizeRing([[0, 1], [0, 0.9], [0, 0.5], [0, 0.1], [0, 0], [-1, 0], [-1, 1], [0, 1]], step);
    const right = quantizeRing([[0, 0], [0.2, 0], [1, 0], [1, 1], [0.1, 1], [0, 1], [0, 0]], step);
    const edge = (ring: [number, number][], x: number): [number, number][] => ring.filter((p) => p[0] === x);
    expect(edge(left, 0)).toStrictEqual([[0, 1], [0, 0]]);
    expect(edge(right, 0)).toStrictEqual([[0, 0], [0, 1]]);
    expect(left).toContainEqual([0, 0]);
    expect(right).toContainEqual([0, 0]);
    expect(left).toContainEqual([0, 1]);
    expect(right).toContainEqual([0, 1]);
  });

  it('round-trips delta-encoded rings with positive and negative deltas', () => {
    const rings: [number, number][][] = [
      [[0, 0], [10, 0], [10, 5], [0, 5]],
      [[-1234, 567], [-1225, 570], [-1200, 560], [-1210, 550]],
      [[100, -200], [100, -100], [101, -100], [101, -200]],
    ];
    for (const ring of rings) {
      const text = encodeRing(ring);
      expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeRing(text)).toStrictEqual(ring);
    }
  });

  it('refuses malformed encoded rings', () => {
    expect(decodeRing('')).toBeNull();
    expect(decodeRing('A')).toBeNull();
    expect(decodeRing('!!!!')).toBeNull();
    expect(decodeRing('AAAA')).toBeNull();
    expect(decodeRing('AQ')).toBeNull();
  });

  it('closes a decoded ring in degrees without changing its grid vertices', () => {
    const pts = gridToClosedLonLat([[0, 0], [2, 0], [2, 2], [0, 2]], 0.25);
    expect(pts[0]).toStrictEqual([0, 0]);
    expect(pts.at(-1)).toStrictEqual([0, 0]);
    expect(pts).toHaveLength(5);
    expect(pts[2]).toStrictEqual([0.5, 0.5]);
  });

  it('picks a deterministic nice grid step at or below the target', () => {
    expect(niceStep(0.0066)).toBe(0.005);
    expect(niceStep(0.009)).toBe(0.005);
    expect(niceStep(0.019)).toBe(0.01);
    expect(niceStep(0.05)).toBe(0.05);
    expect(niceStep(0)).toBe(1e-4);
  });
});
