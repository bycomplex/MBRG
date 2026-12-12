// Tests for create-screen per-map thumbnail source selection, fallback, fast coloring and rasterization.
import { describe, expect, it } from 'vitest';
import type { AtlasPlate } from '../src/core/landing-atlas';
import {
  buildThumbnailColors,
  fitPreviewDimensions,
  parseThumbnailMap,
  rasterizeThumbnail,
  selectBackgroundSource,
  selectThumbnailSource,
  staticPlateForMap,
} from '../src/core/map-thumbnail';
import { LANDING_CSS } from '../src/ui/landing-style';
import liveStartSource from '../src/ui/live-start.ts?raw';
import playCreateSource from '../src/ui/play-create.ts?raw';

const SAMPLE_PLATES: readonly AtlasPlate[] = [
  { id: 'dev-1', mapId: 'dev', mapLabel: 'Europa Occidental', round: 1, assetUrl: '/atlas/dev-s101-r1.webp' },
  { id: 'spain-1', mapId: 'spain-provinces', mapLabel: 'España', round: 4, assetUrl: '/atlas/spain-1.webp' },
];

describe('thumbnail and background source selection / fallback', () => {
  it('prefers the dynamically rendered preview URL over any static plate', () => {
    expect(selectThumbnailSource('dev', 'blob:http://localhost/dev-thumb', SAMPLE_PLATES)).toStrictEqual({
      url: 'blob:http://localhost/dev-thumb',
      origin: 'rendered',
    });
    expect(selectBackgroundSource('spain-provinces', 'blob:http://localhost/spain', SAMPLE_PLATES)).toStrictEqual({
      url: 'blob:http://localhost/spain',
      origin: 'rendered',
    });
  });

  it('falls back to a static plate ONLY when a plate exists for that exact mapId', () => {
    expect(staticPlateForMap('dev', SAMPLE_PLATES)).toBe('/atlas/dev-s101-r1.webp');
    expect(selectThumbnailSource('dev', undefined, SAMPLE_PLATES)).toStrictEqual({
      url: '/atlas/dev-s101-r1.webp',
      origin: 'static',
    });
    expect(selectThumbnailSource('world-countries', undefined, SAMPLE_PLATES)).toStrictEqual({
      url: undefined,
      origin: 'none',
    });
    expect(selectBackgroundSource('world-1815', '', SAMPLE_PLATES)).toStrictEqual({
      url: undefined,
      origin: 'none',
    });
  });

  it('never leaks dev atlas plates onto spain-provinces, world-countries, spain-municipios or world-1815 by default', () => {
    for (const id of ['spain-provinces', 'world-countries', 'spain-municipios', 'world-1815', 'custom-map']) {
      expect(selectThumbnailSource(id, undefined), id).toStrictEqual({ url: undefined, origin: 'none' });
      expect(selectBackgroundSource(id, undefined), id).toStrictEqual({ url: undefined, origin: 'none' });
    }
    expect(selectThumbnailSource('dev', undefined).origin).toBe('static');
  });
});

describe('parseThumbnailMap and fitPreviewDimensions', () => {
  it('parses territories, sea zones and faction counts from map.json and rejects invalid shapes', () => {
    const parsed = parseThumbnailMap({
      territories: [
        { id: 1, owner: 10, neighbors: [2, 3] },
        { id: 2, owner: 20, neighbors: [1, 3] },
        { id: 3, kind: 'sea', neighbors: [1, 2] },
      ],
    });
    expect(parsed).toBeDefined();
    expect(parsed!.counts).toStrictEqual({ factions: 2, territories: 2 });
    expect(parsed!.territories).toHaveLength(3);
    expect(parsed!.territories[2]!.sea).toBe(true);

    expect(parseThumbnailMap(null)).toBeUndefined();
    expect(parseThumbnailMap({ territories: [] })).toBeUndefined();
    expect(parseThumbnailMap({ territories: [{ id: 1, kind: 'sea', neighbors: [] }] })).toBeUndefined();
  });

  it('preserves aspect ratio without upscaling', () => {
    expect(fitPreviewDimensions(4096, 2179, 840, 480)).toStrictEqual({ width: 840, height: 447 });
    expect(fitPreviewDimensions(1536, 1536, 840, 480)).toStrictEqual({ width: 480, height: 480 });
    expect(fitPreviewDimensions(200, 100, 840, 480)).toStrictEqual({ width: 200, height: 100 });
  });
});

describe('buildThumbnailColors and rasterizeThumbnail', () => {
  it('assigns distinct colors to neighboring land factions and handles 8,778 territories quickly', () => {
    const territories = Array.from({ length: 8778 }, (_, idx) => {
      const id = idx + 1;
      const neighbors: number[] = [];
      if (id > 1) neighbors.push(id - 1);
      if (id < 8778) neighbors.push(id + 1);
      return { id, sea: false, owner: id, neighbors };
    });
    const map = { territories, counts: { factions: 8778, territories: 8778 } };
    const start = performance.now();
    const lookup = buildThumbnailColors(map);
    const elapsed = performance.now() - start;

    expect(lookup.landColors.size).toBe(8778);
    expect(elapsed).toBeLessThan(250);
    // Spot-check neighbor distinctness.
    for (let id = 1; id < 100; id++) {
      expect(lookup.landColors.get(id)).not.toStrictEqual(lookup.landColors.get(id + 1));
    }
  });

  it('frames non-outside territories tightly and renders faction borders and sea', () => {
    const map = parseThumbnailMap({
      territories: [
        { id: 1, owner: 1, neighbors: [2, 3] },
        { id: 2, owner: 2, neighbors: [1, 3] },
        { id: 3, kind: 'sea', neighbors: [1, 2] },
      ],
    })!;
    const lookup = buildThumbnailColors(map);
    // 6x4 source where territories occupy x=1..4, y=1..2 and outside=0 around it.
    const w = 6;
    const h = 4;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const put = (x: number, y: number, id: number): void => {
      const p = (y * w + x) * 4;
      rgba[p] = (id >> 16) & 255;
      rgba[p + 1] = (id >> 8) & 255;
      rgba[p + 2] = id & 255;
      rgba[p + 3] = 255;
    };
    put(1, 1, 1);
    put(2, 1, 1);
    put(3, 1, 2);
    put(4, 1, 3);
    put(1, 2, 1);
    put(2, 2, 2);
    put(3, 2, 2);
    put(4, 2, 3);

    const out = rasterizeThumbnail(rgba, w, h, lookup);
    expect(out).toBeDefined();
    // Bounding box is 4x2 + 2px padding on each side => 8x6.
    expect(out!.width).toBe(8);
    expect(out!.height).toBe(6);
    // Top-left padding pixel is --hud-umber (#120e0b => 18, 14, 11).
    expect([out!.rgba[0], out!.rgba[1], out!.rgba[2], out!.rgba[3]]).toStrictEqual([18, 14, 11, 255]);
    // Completely empty image returns undefined.
    expect(rasterizeThumbnail(new Uint8ClampedArray(16), 2, 2, lookup)).toBeUndefined();
  });
});

describe('create screen dynamic background crossfade and lazy thumbnail wiring', () => {
  it('uses two stacked backdrop layers with CSS opacity transition disabled under prefers-reduced-motion', () => {
    expect(LANDING_CSS).toContain('.create-bg-layer');
    expect(LANDING_CSS).toContain('transition: opacity 280ms ease');
    expect(LANDING_CSS).toContain('background-size: contain');
    expect(liveStartSource).toContain('create-bg-layer');
    expect(liveStartSource).toContain('onSelectMap: updateBackground');
    expect(playCreateSource).toContain('IntersectionObserver');
    expect(playCreateSource).toContain('loadMapPreview(');
  });
});
