import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convertMap, parseCuration, rotateContextBytes } from '@mbrg/build-map/importer';
import {
  libraryRegionRequest,
  libraryRequest,
  readLibraryCountry,
  readLibraryIndex,
  readLibraryRegion,
  regionLibraryMap,
  type LibraryRegion,
} from '../src/core/map-library';
import { placeLibraryMap } from '../src/ui/import-library';
import { convertedTouching, okLabDistance, touchingAdjacency, type ColorFaction } from '../../../tools/build-map/src/library/colors';

const LIBRARY = new URL('../public/library/', import.meta.url);
const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));
const contextBytes = readLibrary('context.geojson');
const blobOf = (bytes: Uint8Array): Blob => {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};
const rotateContext = (bytes: Uint8Array, shift: number): Uint8Array => {
  const rotated = rotateContextBytes(bytes, shift);
  if (!rotated.ok) throw new Error(JSON.stringify(rotated.errors));
  return rotated.value;
};

function readRegion(id: string): LibraryRegion {
  const parsed = readLibraryRegion(readLibrary(`regions/${id}.json`));
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  return parsed.value;
}

function regionWithParts(id: string): LibraryRegion[] {
  const target = readRegion(id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map(readRegion)];
}

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  count: number;
}

function addPoint(acc: Box | undefined, x: number, y: number): Box {
  if (acc === undefined) return { minX: x, maxX: x, minY: y, maxY: y, cx: x, cy: y, count: 1 };
  acc.minX = Math.min(acc.minX, x);
  acc.maxX = Math.max(acc.maxX, x);
  acc.minY = Math.min(acc.minY, y);
  acc.maxY = Math.max(acc.maxY, y);
  acc.cx += x;
  acc.cy += y;
  acc.count++;
  return acc;
}

type Mode = 'countries' | 'provinces';

describe('spec 052 region map shapes', () => {
  it(
    'checks every region map: visible pixels, relative directions and no half-frame wrapped piece',
    async () => {
      const index = readLibraryIndex(readLibrary('index.json'));
      if (!index.ok) throw new Error(index.error);
      const problems: string[] = [];
      const centres: Record<string, Record<string, [number, number]>> = {};
      const candidateNames = new Map<string, Record<string, string[]>>();
      let maps = 0;
      for (const entry of index.value.regions) {
        const target = readRegion(entry.id);
        const regions = regionWithParts(entry.id);
        const modes: Mode[] = entry.modes.provinces === undefined ? ['countries'] : ['countries', 'provinces'];
        for (const mode of modes) {
          maps++;
          const map = regionLibraryMap(regions, entry.id, mode);
          const placed = placeLibraryMap(map);
          if (placed === null) {
            problems.push(`${entry.id}-${mode}: no placement`);
            continue;
          }
          const side = map.params.side;
          const excluded = new Set(map.exclude);
          const playable = map.zones.filter((z) => !excluded.has(z.key));
          const geo = new Map<string, Box>();
          let rMinLon = Infinity, rMaxLon = -Infinity, rMinLat = Infinity, rMaxLat = -Infinity;
          for (const zone of playable) {
            let box: Box | undefined;
            for (const polygon of zone.polygons) {
              for (const [lon, lat] of polygon.outer) {
                box = addPoint(box, lon, lat);
                rMinLon = Math.min(rMinLon, lon);
                rMaxLon = Math.max(rMaxLon, lon);
                rMinLat = Math.min(rMinLat, lat);
                rMaxLat = Math.max(rMaxLat, lat);
              }
            }
            if (box !== undefined) geo.set(zone.key, box);
          }
          const rSpanLon = Math.max(1e-6, rMaxLon - rMinLon);
          const rSpanLat = Math.max(1e-6, rMaxLat - rMinLat);
          const placedPolys = new Map<string, { minX: number; maxX: number; minY: number; maxY: number; inset: boolean; box: Box }[]>();
          for (const poly of placed.polygons) {
            let bbox: Box | undefined;
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const [x, y] of poly.outer) {
              bbox = addPoint(bbox, x, y);
              minX = Math.min(minX, x);
              maxX = Math.max(maxX, x);
              minY = Math.min(minY, y);
              maxY = Math.max(maxY, y);
            }
            if (bbox === undefined) continue;
            const mx = (minX + maxX) / 2;
            const my = (minY + maxY) / 2;
            const inset = placed.insetRects.some((r) => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h);
            const list = placedPolys.get(poly.key) ?? [];
            list.push({ minX, maxX, minY, maxY, inset, box: bbox });
            placedPolys.set(poly.key, list);
          }
          for (const zone of playable) {
            const g = geo.get(zone.key);
            const pieces = placedPolys.get(zone.key);
            if (g === undefined || pieces === undefined || pieces.length === 0) {
              problems.push(`${entry.id}-${mode}: zone without drawn polygons ${zone.name}`);
              continue;
            }
            for (const piece of pieces) {
              const pw = piece.maxX - piece.minX;
              const ph = piece.maxY - piece.minY;
              const geoW = g.maxX - g.minX;
              const geoH = g.maxY - g.minY;
              if ((pw > side / 2 && geoW <= rSpanLon / 2) || (ph > side / 2 && geoH <= rSpanLat / 2)) {
                problems.push(`${entry.id}-${mode}: ${zone.name} piece ${pw.toFixed(0)}x${ph.toFixed(0)} but geo ${geoW.toFixed(1)}x${geoH.toFixed(1)} of ${rSpanLon.toFixed(1)}x${rSpanLat.toFixed(1)}`);
                break;
              }
            }
          }
          // Relative directions per country (provinces grouped by their country prefix; insets skipped).
          const countries = new Map<string, { gx: number; gy: number; gn: number; px: number; py: number; pn: number }>();
          for (const zone of playable) {
            const g = geo.get(zone.key);
            const pieces = placedPolys.get(zone.key);
            if (g === undefined || pieces === undefined) continue;
            const mainPieces = pieces.filter((p) => !p.inset);
            if (mainPieces.length === 0) continue;
            const iso = mode === 'countries' ? zone.key : zone.key.split(':')[0]!;
            const record = countries.get(iso) ?? { gx: 0, gy: 0, gn: 0, px: 0, py: 0, pn: 0 };
            record.gx += g.cx;
            record.gy += g.cy;
            record.gn += g.count;
            for (const piece of mainPieces) {
              record.px += piece.box.cx;
              record.py += piece.box.cy;
              record.pn += piece.box.count;
            }
            countries.set(iso, record);
          }
          const centreMap: Record<string, [number, number]> = {};
          const mainCountries: { iso: string; gx: number; gy: number; px: number; py: number }[] = [];
          for (const [iso, c] of countries) {
            if (c.gn === 0 || c.pn === 0) continue;
            const gx = c.gx / c.gn;
            const gy = c.gy / c.gn;
            const px = c.px / c.pn;
            const py = c.py / c.pn;
            centreMap[iso] = [px, py];
            mainCountries.push({ iso, gx, gy, px, py });
          }
          centres[`${entry.id}-${mode}`] = centreMap;
          for (let i = 0; i < mainCountries.length; i++) {
            for (let j = i + 1; j < mainCountries.length; j++) {
              const a = mainCountries[i]!, b = mainCountries[j]!;
              const dxg = b.gx - a.gx;
              const dyg = b.gy - a.gy;
              const gLen = Math.hypot(dxg, dyg);
              if (gLen < 2) continue;
              const dxp = b.px - a.px;
              const dyp = -(b.py - a.py);
              const pLen = Math.hypot(dxp, dyp);
              if (pLen < 1) continue;
              const dot = (dxg * dxp + dyg * dyp) / (gLen * pLen);
              const xSignBad = Math.abs(dxg) > 0.35 * gLen && Math.abs(dxp) > 0.35 * pLen && Math.sign(dxg) !== Math.sign(dxp);
              const ySignBad = Math.abs(dyg) > 0.35 * gLen && Math.abs(dyp) > 0.35 * pLen && Math.sign(dyg) !== Math.sign(dyp);
              if (dot <= 0 || xSignBad || ySignBad) {
                problems.push(`${entry.id}-${mode}: direction ${a.iso}->${b.iso} geo(${dxg.toFixed(1)},${dyg.toFixed(1)}) drawn(${dxp.toFixed(0)},${dyp.toFixed(0)})`);
                break;
              }
            }
          }
          // Every playable zone converts through the real map pipeline (with grey context and rotation) and
          // has visible pixels; no bridge lines, every territory reachable, every faction has absorption candidates.
          const request = libraryRegionRequest(regions, entry.id, { name: target.name, mode, context: blobOf(contextBytes) });
          const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
          if (!curation.ok) throw new Error(`${entry.id}-${mode}: ${JSON.stringify(curation.errors)}`);
          const source = new TextEncoder().encode(await request.file.text());
          const rotatedContext = rotateContext(contextBytes, request.contextRotation ?? 0);
          const outcome = convertMap({
            curation: curation.value,
            primary: { file: curation.value.primary, bytes: source },
            context: request.context === undefined ? [] : [{ file: 'context.geojson', bytes: rotatedContext }],
          });
          if (!outcome.ok) {
            problems.push(`${entry.id}-${mode}: conversion failed ${JSON.stringify(outcome.errors).slice(0, 300)}`);
            continue;
          }
          if (outcome.details.bridges.length > 0) problems.push(`${entry.id}-${mode}: ${outcome.details.bridges.length} bridges`);
          const fullSide = map.params.side;
          const crop = map.params.crop ?? { x: 0, y: 0, width: fullSide, height: fullSide };
          for (const inset of outcome.details.views.insets) {
            const { x, y, w, h } = inset.rect;
            const border = Math.min(
              x - crop.x,
              y - crop.y,
              crop.x + crop.width - (x + w),
              crop.y + crop.height - (y + h),
            );
            if (!(border >= 0 && border <= Math.round(fullSide * 0.06))) {
              problems.push(`${entry.id}-${mode}: inset [${x},${y},${w},${h}] not at the cropped map border`);
            }
          }
          // Stored colours are unique and touching factions stay at least 0.11 OKLab units apart.
          const colors = playable.map((z) => z.color);
          if (colors.some((color) => color === undefined)) problems.push(`${entry.id}-${mode}: playable zone without stored colour`);
          if (new Set(colors).size !== colors.length) problems.push(`${entry.id}-${mode}: repeated stored colour`);
          const coloredFactions: ColorFaction[] = playable.map((z) => ({
            key: z.key,
            polygons: z.polygons.map((p) => ({ outer: p.outer })),
          }));
          const touchAdjacency = touchingAdjacency(coloredFactions, convertedTouching(outcome));
          let minColorDistance = Infinity;
          for (let a = 0; a < playable.length; a++) {
            for (const b of touchAdjacency[a]!) {
              if (b > a && playable[a]!.color !== undefined && playable[b]!.color !== undefined) {
                minColorDistance = Math.min(minColorDistance, okLabDistance(playable[a]!.color!, playable[b]!.color!));
              }
            }
          }
          if (minColorDistance < 0.11) problems.push(`${entry.id}-${mode}: touching colours too close ${minColorDistance.toFixed(3)}`);
          const landTerritories = outcome.map.territories.filter((t) => 'owner' in t).length;
          if (outcome.presentation.factions.length !== playable.length) {
            problems.push(`${entry.id}-${mode}: factions ${outcome.presentation.factions.length} != playable ${playable.length}`);
          }
          if (landTerritories !== playable.length) {
            problems.push(`${entry.id}-${mode}: land territories ${landTerritories} != playable ${playable.length}`);
          }
          const present = new Set<number>();
          for (const value of outcome.pixels) if (value !== 0) present.add(value);
          for (const territory of outcome.map.territories) {
            if (!present.has(territory.id)) problems.push(`${entry.id}-${mode}: territory ${territory.id} has no visible pixels`);
          }
          if (present.size !== outcome.map.territories.length) problems.push(`${entry.id}-${mode}: visible entries ${present.size} != territories ${outcome.map.territories.length}`);
          // Mutual-adjacency connectivity of the whole map.
          const byId = new Map(outcome.map.territories.map((t) => [t.id, t]));
          const seen = new Set<number>([outcome.map.territories[0]!.id]);
          const queue = [outcome.map.territories[0]!.id];
          while (queue.length > 0) {
            const cur = queue.shift()!;
            for (const n of byId.get(cur)!.neighbors) if (!seen.has(n)) { seen.add(n); queue.push(n); }
          }
          if (seen.size !== outcome.map.territories.length) problems.push(`${entry.id}-${mode}: map not connected ${seen.size}/${outcome.map.territories.length}`);
          if (mode === 'countries') {
            // Absorption candidates (FR-76): land neighbours and land sharing a sea zone, widening through sea hops.
            const seaIds = new Set(outcome.map.territories.filter((t) => !('owner' in t)).map((t) => t.id));
            const mutual = new Map<number, Set<number>>();
            for (const t of outcome.map.territories) {
              const set = new Set<number>();
              for (const n of t.neighbors) {
                const other = byId.get(n);
                if (other !== undefined && other.neighbors.includes(t.id)) set.add(n);
              }
              mutual.set(t.id, set);
            }
            const factionName = new Map(outcome.presentation.factions.map((f) => [f.id, f.name]));
            const landOwner = (id: number): number | undefined => {
              const t = byId.get(id);
              return t !== undefined && 'owner' in t ? t.owner : undefined;
            };
            const candidatesOf = (fid: number): string[] => {
              const coast = new Set<number>();
              const found = new Set<number>();
              for (const t of outcome.map.territories) {
                if (!('owner' in t) || t.owner !== fid) continue;
                for (const n of mutual.get(t.id) ?? []) {
                  if (seaIds.has(n)) coast.add(n);
                  else {
                    const owner = landOwner(n);
                    if (owner !== undefined && owner !== fid) found.add(owner);
                  }
                }
              }
              const touchers = (z: number): void => {
                for (const n of mutual.get(z) ?? []) {
                  if (seaIds.has(n)) continue;
                  const owner = landOwner(n);
                  if (owner !== undefined && owner !== fid) found.add(owner);
                }
              };
              for (const z of coast) touchers(z);
              if (found.size === 0) {
                const visited = new Set<number>([...coast]);
                let frontier = [...coast];
                for (;;) {
                  const next = new Set<number>();
                  for (const z of frontier) for (const n of mutual.get(z) ?? []) if (seaIds.has(n) && !visited.has(n)) { visited.add(n); next.add(n); }
                  if (next.size === 0) break;
                  for (const z of next) touchers(z);
                  if (found.size > 0) break;
                  frontier = [...next];
                }
              }
              return [...found].map((id) => factionName.get(id) ?? String(id)).sort();
            };
            const record: Record<string, string[]> = {};
            for (const faction of outcome.presentation.factions) record[faction.name ?? String(faction.id)] = candidatesOf(faction.id);
            for (const [name, list] of Object.entries(record)) if (list.length === 0) problems.push(`${entry.id}-countries: ${name} has no candidates`);
            candidateNames.set(entry.id, record);
          }
        }
      }
      expect(maps).toBeGreaterThanOrEqual(45);
      expect(problems).toStrictEqual([]);
      // Named adjacency checks on the converted maps.
      const north = candidateNames.get('europe-north')!;
      expect(north['Islandia']).toEqual(expect.arrayContaining(['Noruega', 'Reino Unido']));
      expect(north['Islandia']).not.toContain('Alemania');
      expect(north['Irlanda']).toContain('Reino Unido');
      expect(candidateNames.get('europe-south')!['Malta']).toContain('Italia');
      expect(candidateNames.get('asia-west')!['Chipre']).toContain('Turquía');
      expect(candidateNames.get('asia-south')!['Sri Lanka']).toContain('India');
      expect(candidateNames.get('asia-east')!['Japón']).toEqual(expect.arrayContaining(['Corea del Sur', 'Corea del Norte']));
      expect(candidateNames.get('america-caribbean')!['Cuba']).toEqual(expect.arrayContaining(['Haití', 'Jamaica', 'Bahamas']));
      expect(candidateNames.get('africa-east')!['Madagascar']).toContain('Comoras');
      expect(candidateNames.get('africa-east')!['Comoras']).toContain('Mozambique');
      expect(candidateNames.get('africa-east')!['Mauricio']).toContain('Madagascar');
      // Enclosed waters stay lakes or their own sea, never crossing the continent.
      const asiaCentral = candidateNames.get('asia-central')!;
      expect(Object.values(asiaCentral).flat()).not.toContain('Rusia');
      const america = centres['america-countries']!;
      expect(america.CA![1]).toBeLessThan(america.US![1]);
      expect(america.US![1]).toBeLessThan(america.MX![1]);
      const americaNorth = centres['america-north-countries']!;
      expect(americaNorth.CA![1]).toBeLessThan(americaNorth.US![1]);
      expect(americaNorth.US![1]).toBeLessThan(americaNorth.MX![1]);
      const europe = centres['europe-countries']!;
      expect(europe.FR![0]).toBeLessThan(europe.DE![0]);
      expect(europe.ES![1]).toBeGreaterThan(europe.FR![1]);
      const asia = centres['asia-countries']!;
      expect(asia.RU![1]).toBeLessThan(asia.CN![1]);
      expect(asia.MN![1]).toBeLessThan(asia.CN![1]);
    },
    1_800_000,
  );

  it(
    'gives single-country island and rotated maps (RU, US, FJ, NZ) sea, grey neighbours and no bridges, compact and visible',
    async () => {
    const index = readLibraryIndex(readLibrary('index.json'));
    if (!index.ok) throw new Error(index.error);
    // Kiribati (KI) has a single source zone, so it is not in the single-country library; it is checked in Oceania above.
    expect(index.value.countries.some((c) => c.id === 'KI')).toBe(false);
    for (const id of ['RU', 'US', 'FJ', 'NZ']) {
      const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
      expect(parsed.ok, id).toBe(true);
      if (!parsed.ok) continue;
      const map = parsed.value;
      expect(map.seas?.length ?? 0, id).toBeGreaterThan(0);
      expect(map.rotation, id).toBeDefined();
      const request = libraryRequest(map, { name: id, grouping: 'zones', context: blobOf(contextBytes) });
      expect(request.contextRotation, `${id} rotation in request`).toBe(map.rotation);
      const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
      if (!curation.ok) throw new Error(`${id}: ${JSON.stringify(curation.errors)}`);
      expect(curation.value.context).toStrictEqual(['context.geojson']);
      const source = new TextEncoder().encode(await request.file.text());
      const outcome = convertMap({
        curation: curation.value,
        primary: { file: curation.value.primary, bytes: source },
        context: [{ file: 'context.geojson', bytes: rotateContext(contextBytes, request.contextRotation ?? 0) }],
      });
      expect(outcome.ok, id).toBe(true);
      if (!outcome.ok) continue;
      expect(outcome.details.bridges.length, `${id} bridges`).toBe(0);
      const playable = map.zones.filter((z) => !map.exclude.includes(z.key));
      expect(outcome.map.territories.filter((t) => 'owner' in t).length, id).toBe(playable.length);
      expect(outcome.presentation.factions.length, id).toBe(playable.length);
      expect(outcome.map.territories.length, id).toBeGreaterThan(playable.length);
      const present = new Set<number>();
      for (const value of outcome.pixels) if (value !== 0) present.add(value);
      for (const territory of outcome.map.territories) expect(present.has(territory.id), `${id}:${territory.id}`).toBe(true);
      // No zone polygon wraps the antimeridian into a stripe: each zone's stored longitude span stays under 180 degrees.
      for (const zone of playable) {
        let minLon = Infinity, maxLon = -Infinity;
        for (const polygon of zone.polygons) for (const [lon] of polygon.outer) { minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon); }
        expect(maxLon - minLon, `${id}:${zone.name}`).toBeLessThan(180);
      }
    }
    // Russia is stored unrotated within one contiguous range (the single-country rotation keeps its shape).
    const ru = readLibraryCountry(readLibrary('countries/RU.json'));
    if (!ru.ok) throw new Error(ru.error);
    expect(ru.value.zones.some((z) => z.name === 'Chukotka')).toBe(true);
    expect(ru.value.zones.some((z) => z.name === 'Moscú (región)')).toBe(true);
    },
    180_000,
  );
});
