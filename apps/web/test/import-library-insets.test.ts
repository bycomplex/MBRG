import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Unit } from '@mbrg/build-map/importer';
import { buildViews } from '../../../tools/build-map/src/importer/views';
import { readLibraryCountry } from '../src/core/map-library';
import { placeLibraryMap } from '../src/ui/import-library';

const COUNTRIES_DIR = path.resolve(process.cwd(), 'apps/web/public/library/countries');

describe('map library preview inset placement matches buildViews', () => {
  it('matches every library country with insets within 1 px over 2048', () => {
    const files = fs.readdirSync(COUNTRIES_DIR).filter((f) => f.endsWith('.json')).sort();
    let tested = 0;

    for (const file of files) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(COUNTRIES_DIR, file)));
      const parsed = readLibraryCountry(bytes);
      expect(parsed.ok, file).toBe(true);
      if (!parsed.ok) continue;
      const map = parsed.value;
      if (map.insets.length === 0) continue;

      const excluded = new Set(map.exclude);
      const selected: Unit[] = map.zones
        .filter((z) => !excluded.has(z.key))
        .map((z, idx) => {
          const polygons = z.polygons.map((p) => ({
            outer: { coords: p.outer },
            holes: p.holes.map((h) => ({ coords: h })),
          }));
          return {
            key: z.key,
            features: [
              {
                index: idx,
                props: { key: z.key, name: z.name, ...(z.region === undefined ? {} : { region: z.region }) },
                polygons,
              },
            ],
            firstFeature: idx,
            polygons,
            sourceName: z.name,
            name: z.name,
            kind: 'land',
            territory: z.key,
            faction: z.region ?? z.key,
            layer: undefined,
          };
        });

      const built = buildViews({
        selected,
        params: {
          side: map.params.side,
          margin: map.params.margin,
          minPieceSize: map.params.minPieceSize,
          projection: map.params.projection,
          tiling: map.params.tiling === false ? false : undefined,
        },
        insets: map.insets.map((inset) => ({ select: inset.select, at: inset.at, ...(inset.scale === undefined ? {} : { scale: inset.scale }) })),
      });
      expect(built.ok, `${map.id} buildViews`).toBe(true);
      if (!built.ok) continue;

      const placed = placeLibraryMap(map);
      expect(placed, `${map.id} placeLibraryMap`).not.toBeNull();
      if (placed === null) continue;

      expect(placed.insetRects.length, `${map.id} inset count`).toBe(built.value.insets.length);
      for (let i = 0; i < built.value.insets.length; i++) {
        const expected = built.value.insets[i]!.rect;
        const side = map.params.side;
        const crop = map.params.crop ?? { x: 0, y: 0, width: side, height: side };
        const border = Math.min(
          expected.x - crop.x,
          expected.y - crop.y,
          crop.x + crop.width - (expected.x + expected.w),
          crop.y + crop.height - (expected.y + expected.h),
        );
        expect(
          border >= 0 && border <= Math.round(side * 0.06),
          `${map.id}[${i}] within the cropped map border or margin`,
        ).toBe(true);
        const actual = placed.insetRects[i]!;
        expect(Math.abs(actual.x - expected.x), `${map.id}[${i}].x`).toBeLessThanOrEqual(1);
        expect(Math.abs(actual.y - expected.y), `${map.id}[${i}].y`).toBeLessThanOrEqual(1);
        expect(Math.abs(actual.w - expected.w), `${map.id}[${i}].w`).toBeLessThanOrEqual(1);
        expect(Math.abs(actual.h - expected.h), `${map.id}[${i}].h`).toBeLessThanOrEqual(1);
      }
      tested++;
    }

    expect(tested).toBeGreaterThanOrEqual(20);
  });
});
