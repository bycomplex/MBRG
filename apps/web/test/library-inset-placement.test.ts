import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convertMap, parseCuration, rotateContextBytes, type Curation } from '@mbrg/build-map/importer';
import { absorptionCandidatesOf, getState } from '@mbrg/sim';
import { rasterize } from '../../../tools/build-map/src/core/rasterize';
import { polygonsOf } from '../../../tools/build-map/src/importer/pixels';
import {
  libraryRegionRequest,
  libraryRequest,
  readLibraryCountry,
  readLibraryRegion,
  regionLibraryMap,
  type LibraryMap,
  type LibraryRegion,
} from '../src/core/map-library';

const LIBRARY = new URL('../public/library/', import.meta.url);
const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));

function readRegion(id: string): LibraryRegion {
  const parsed = readLibraryRegion(readLibrary(`regions/${id}.json`));
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  return parsed.value;
}
function regionWithParts(id: string): LibraryRegion[] {
  const target = readRegion(id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map(readRegion)];
}
const contextBlob = (): Blob => {
  const bytes = readLibrary('context.geojson');
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};

type Converted = {
  map: LibraryMap;
  outcome: Extract<ReturnType<typeof convertMap>, { ok: true }>;
};
const cache = new Map<string, Converted>();

async function loadConverted(spec: string, withoutCrop = false): Promise<Converted> {
  const key = `${spec}:${withoutCrop ? 'full' : 'cropped'}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const [id, mode] = spec.split(':') as [string, 'countries' | 'provinces' | 'c'];
  let map: LibraryMap;
  let request: ReturnType<typeof libraryRegionRequest> | ReturnType<typeof libraryRequest>;
  if (mode === 'c') {
    const parsed = readLibraryCountry(readLibrary(`countries/${id}.json`));
    if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
    map = parsed.value;
    request = libraryRequest(map, { name: id, grouping: 'zones', context: contextBlob() });
  } else {
    const parts = regionWithParts(id);
    map = regionLibraryMap(parts, id, mode);
    request = libraryRegionRequest(parts, id, { name: id, mode, context: contextBlob() });
  }
  const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
  if (!curation.ok) throw new Error(`${spec}: ${JSON.stringify(curation.errors)}`);
  let parsedCuration = curation.value as Curation;
  if (withoutCrop && parsedCuration.params.crop !== undefined) {
    const { crop: _crop, ...params } = parsedCuration.params;
    parsedCuration = { ...parsedCuration, params };
  }
  const rotated = rotateContextBytes(readLibrary('context.geojson'), request.contextRotation ?? 0);
  if (!rotated.ok) throw new Error(`${spec}: ${JSON.stringify(rotated.errors)}`);
  const outcome = convertMap({
    curation: parsedCuration,
    primary: { file: parsedCuration.primary, bytes: new TextEncoder().encode(await request.file.text()) },
    context: [{ file: 'context.geojson', bytes: rotated.value }],
  });
  if (!outcome.ok) throw new Error(`${spec}: conversion failed ${outcome.stage}`);
  const value = { map, outcome };
  cache.set(key, value);
  return value;
}

function insetKeys(map: LibraryMap): Set<string> {
  const keys = new Set<string>();
  for (const inset of map.insets) {
    for (const filter of inset.select) {
      if ('in' in filter) for (const value of filter.in) keys.add(String(value));
    }
  }
  return keys;
}

/** Absorption candidates by player-facing name; `dead` factions are transferred to `to` (or to the living one). */
function candidatesOf(converted: Converted, livingName: string, dead: readonly string[] = [], to?: string): string[] {
  const { map, outcome } = converted;
  const nameOf = new Map(outcome.presentation.factions.map((f) => [f.id, f.name]));
  const idOf = new Map(outcome.presentation.factions.map((f) => [f.name, f.id]));
  const living = idOf.get(livingName);
  if (living === undefined) throw new Error(`no faction ${livingName}`);
  const target = (to === undefined ? living : idOf.get(to))!;
  const deadIds = new Set(dead.map((name) => {
    const id = idOf.get(name);
    if (id === undefined) throw new Error(`no faction ${name}`);
    return id;
  }));
  const initial = getState(outcome.map, 1, 0);
  if (!initial.ok) throw new Error('state failed');
  const state = {
    ...initial.value,
    owners: initial.value.owners.map(([t, f]): [number, number] => [t, deadIds.has(f) ? target : f]),
  };
  const result = absorptionCandidatesOf(outcome.map, state, living);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value.map((id) => nameOf.get(id) ?? `#${id}`);
}

const zoneKeyByName = (map: LibraryMap): Map<string, string> => new Map(map.zones.map((z) => [z.name, z.key]));

const FORBIDDEN_ATLANTIC = /Balear|Mallorca|Menorca|Eivissa|Ibiza|Formentera|Gerona|Girona|Barcelona|Tarragona|Castellón|Valencia|Alicante|Murcia|Almería|Málaga|Granada|Cerde|Sardegna|Sassari|Nuoro|Oristano|Cagliari|Córcega|Corse|Alta Córcega|Córcega del Sur|Imperia|Savona|Liguria|Piamonte|Piemonte|Toscana|Toscane|Lazio|Lacio|Campania|Calabria|Sicilia|Sicily|Puglia|Apulia|Basilicata|Molise|Abruzzo|Umbria|Marche|Emilia|Romagna|Veneto|Trentino|Friuli|Lombard|Aosta/i;

function expectAtlanticCandidates(converted: Converted, names: readonly string[], allowedPrefixes: readonly string[]): void {
  const keys = zoneKeyByName(converted.map);
  for (const name of names) {
    const candidates = candidatesOf(converted, name);
    expect(candidates.length, `${name} candidates`).toBeGreaterThan(0);
    for (const candidate of candidates) {
      expect(candidate, `${name} -> ${candidate}`).not.toMatch(FORBIDDEN_ATLANTIC);
      const key = keys.get(candidate);
      expect(key, `${name} -> ${candidate} key`).toBeDefined();
      expect(allowedPrefixes.some((prefix) => key!.startsWith(prefix)), `${name} -> ${candidate} (${key})`).toBe(true);
    }
  }
}

function expectCandidatesAvoid(converted: Converted, names: readonly string[], forbidden: RegExp): void {
  for (const name of names) {
    const candidates = candidatesOf(converted, name);
    expect(candidates.length, `${name} candidates`).toBeGreaterThan(0);
    for (const candidate of candidates) expect(candidate, `${name} -> ${candidate}`).not.toMatch(forbidden);
  }
}

describe('library insets: real absorption and outer-edge placement', () => {
  it(
    'keeps Canary, Madeira and Azores on Atlantic seas, including the last surviving Canary',
    async () => {
      const converted = await loadConverted('europe-south:provinces');
      expectAtlanticCandidates(converted, ['Santa Cruz de Tenerife', 'Las Palmas', 'Madeira', 'Azores'], ['ES:', 'PT:']);
      // The other Canary has fallen and been absorbed by the survivor: the last one alive still only reaches
      // Atlantic coasts / Atlantic archipelagos.
      for (const [living, dead] of [
        ['Las Palmas', 'Santa Cruz de Tenerife'],
        ['Santa Cruz de Tenerife', 'Las Palmas'],
        ['Madeira', 'Santa Cruz de Tenerife'],
      ] as const) {
        const candidates = candidatesOf(converted, living, [dead], living);
        expect(candidates.length, `${living} last alive`).toBeGreaterThan(0);
        const keys = zoneKeyByName(converted.map);
        for (const candidate of candidates) {
          expect(candidate, `${living} -> ${candidate}`).not.toMatch(FORBIDDEN_ATLANTIC);
          const key = keys.get(candidate)!;
          expect(key.startsWith('ES:') || key.startsWith('PT:'), `${living} -> ${candidate}`).toBe(true);
        }
      }
    },
    240_000,
  );

  it(
    'keeps Spain, Portugal and France insets on their real sides with Atlantic or eastern seas',
    async () => {
      const spain = await loadConverted('ES:c');
      expectAtlanticCandidates(spain, ['Santa Cruz de Tenerife', 'Las Palmas'], ['ESP']);
      for (const [living, dead] of [
        ['Las Palmas', 'Santa Cruz de Tenerife'],
        ['Santa Cruz de Tenerife', 'Las Palmas'],
      ] as const) {
        const candidates = candidatesOf(spain, living, [dead], living);
        expect(candidates.length, `ES ${living} last alive`).toBeGreaterThan(0);
        for (const candidate of candidates) expect(candidate).not.toMatch(FORBIDDEN_ATLANTIC);
      }
      const portugal = await loadConverted('PT:c');
      expectAtlanticCandidates(portugal, ['Azores', 'Madeira'], ['PRT']);
      const france = await loadConverted('FR:c');
      expectCandidatesAvoid(
        france,
        ['Guayana Francesa', 'Martinica', 'Guadalupe'],
        /Córcega|Corse|Alta Córcega|Córcega del Sur|Bocas del Ródano|Var|Gard|Hérault|Aude|Alpes Marítimos|Pirineos Orientales/,
      );
      // Réunion and Mayotte stay in the south-east open sea (not an inset next to Corsica); report actual absorbers.
      for (const name of ['Reunión', 'Mayotte']) {
        expect(candidatesOf(france, name).length, `FR ${name} candidates`).toBeGreaterThan(0);
      }
    },
    300_000,
  );

  it(
    'places Europe West and France overseas insets on the Atlantic side and the south-east open sea',
    async () => {
      const west = await loadConverted('europe-west:provinces');
      expectCandidatesAvoid(
        west,
        ['Guayana Francesa', 'Martinica', 'Guadalupe', 'Bonaire'],
        /Córcega|Corse|Alta Córcega|Córcega del Sur|Baleares|Balear|Cerdeña|Sardegna|Gerona|Girona|Bocas del Ródano|Var|Gard|Hérault|Aude|Alpes Marítimos|Pirineos Orientales/,
      );
      for (const name of ['Reunión', 'Mayotte']) {
        expect(candidatesOf(west, name).length, `europe-west ${name} candidates`).toBeGreaterThan(0);
      }
      for (const [spec, names] of [
        ['FR:c', ['Guayana Francesa', 'Martinica', 'Guadalupe']],
        ['europe-west:provinces', ['Guayana Francesa', 'Martinica', 'Guadalupe', 'Bonaire']],
      ] as const) {
        const converted = await loadConverted(spec);
        const keys = zoneKeyByName(converted.map);
        const crop = converted.map.params.crop!;
        for (const name of names) {
          const rect = insetRectOf(converted, keys.get(name)!);
          expect(rect.x - crop.x, `${spec} ${name} left border distance`).toBeLessThanOrEqual(
            Math.round(converted.map.params.side * 0.06),
          );
        }
      }
    },
    300_000,
  );

  it(
    'keeps every absorption candidate before and after the final crop (all factions of the named maps and both Europe regions)',
    async () => {
      const specs = [
        'ES:c',
        'PT:c',
        'EC:c',
        'FR:c',
        'africa-south:provinces',
        'oceania-australia:countries',
        'europe-south:provinces',
        'europe-west:provinces',
      ];
      for (const spec of specs) {
        const cropped = await loadConverted(spec);
        const full = await loadConverted(spec, true);
        expect(cropped.map.params.crop, `${spec} stored crop`).toBeDefined();
        expect([full.outcome.width, full.outcome.height], `${spec} full frame`).toStrictEqual([
          full.map.params.side,
          full.map.params.side,
        ]);
        const crop = cropped.map.params.crop!;
        expect([cropped.outcome.width, cropped.outcome.height], `${spec} cropped size`).toStrictEqual([
          crop.width,
          crop.height,
        ]);
        const landIds = new Set(full.outcome.details.numbering.land.map((entry) => entry.id));
        let mismatches = 0;
        for (let y = 0; y < crop.height; y++) {
          for (let x = 0; x < crop.width; x++) {
            const expected = full.outcome.pixels[(y + crop.y) * full.outcome.width + x + crop.x]!;
            const got = cropped.outcome.pixels[y * crop.width + x]!;
            if (got === expected) continue;
            // Cropping may cut off stray sea-only pieces (removed as 0); chosen land and kept sea keep their pixels.
            if (got === 0 && !landIds.has(expected)) continue;
            mismatches++;
          }
        }
        expect(mismatches, `${spec} cropped pixels equal the full-frame pixels (apart from stripped stray sea)`).toBe(0);
        for (const entry of cropped.outcome.map.territories) {
          expect(entry.neighbors.length, `${spec} entry ${entry.id} has neighbours`).toBeGreaterThan(0);
        }
        const before = allCandidates(full);
        const after = allCandidates(cropped);
        expect([...after.keys()].sort(), `${spec} faction names`).toStrictEqual([...before.keys()].sort());
        for (const [name, list] of before) expect(after.get(name), `${spec} ${name} candidates`).toStrictEqual(list);
      }
    },
    600_000,
  );

  it('compacts Europe West and Europe South insets to the measured final crop heights (<= 2450 and <= 1110 px)', () => {
    const cropHeight = (id: string): number => {
      const raw = JSON.parse(
        readFileSync(new URL(`../public/library/regions/${id}.json`, import.meta.url), 'utf8'),
      ) as { modes: { provinces: { params: { crop: { height: number } } } } };
      return raw.modes.provinces.params.crop.height;
    };
    expect(cropHeight('europe-west')).toBeLessThanOrEqual(2450);
    expect(cropHeight('europe-south')).toBeLessThanOrEqual(1110);
  });

  it(
    'puts every inset over open water next to the cropped map border with insetGap between insets, without covering chosen land',
    async () => {
      const specs = ['europe-south:provinces', 'ES:c', 'PT:c', 'FR:c', 'europe-west:provinces'];
      for (const spec of specs) {
        const converted = await loadConverted(spec);
        const { map, outcome } = converted;
        const side = map.params.side;
        const insets = insetKeys(map);
        const mainZones = map.zones.filter((z) => !map.exclude.includes(z.key) && !insets.has(z.key));
        const mainView = outcome.details.views.main;
        const land = [{
          value: 1,
          polygons: mainZones.flatMap((z) => z.polygons.map((p) => ({ outer: { coords: p.outer }, holes: p.holes.map((h) => ({ coords: h })) }))).flatMap((p) => polygonsOf(mainView, [p])),
        }];
        const raster = rasterize(side, land);
        const stride = side + 1;
        const prefix = new Uint32Array(stride * stride);
        for (let y = 0; y < side; y++) {
          let rowSum = 0;
          for (let x = 0; x < side; x++) {
            if (raster[y * side + x] === 1) rowSum++;
            prefix[(y + 1) * stride + x + 1] = prefix[y * stride + x + 1]! + rowSum;
          }
        }
        const landIn = (x: number, y: number, w: number, h: number): number =>
          prefix[(y + h) * stride + x + w]! - prefix[y * stride + x + w]! - prefix[(y + h) * stride + x]! + prefix[y * stride + x]!;
        expect(outcome.details.views.insets.length, `${spec} inset count`).toBe(map.insets.length);
        const crop = map.params.crop!;
        for (const inset of outcome.details.views.insets) {
          const { x, y, w, h } = inset.rect;
          // After the final crop every inset sits inside the new rectangle at its outer border (or the crop margin).
          const cx = x - crop.x;
          const cy = y - crop.y;
          expect(cx, `${spec} inset left inside crop`).toBeGreaterThanOrEqual(0);
          expect(cy, `${spec} inset top inside crop`).toBeGreaterThanOrEqual(0);
          expect(cx + w, `${spec} inset right inside crop`).toBeLessThanOrEqual(crop.width);
          expect(cy + h, `${spec} inset bottom inside crop`).toBeLessThanOrEqual(crop.height);
          const border = Math.min(cx, cy, crop.width - (cx + w), crop.height - (cy + h));
          expect(border, `${spec} inset [${x},${y},${w},${h}] border distance`).toBeLessThanOrEqual(Math.round(side * 0.06));
          expect(landIn(x, y, w, h), `${spec} inset [${x},${y},${w},${h}] covers chosen land`).toBe(0);
        }
        const gap = Math.max(6, Math.round(side * 0.04));
        const rects = outcome.details.views.insets.map((inset) => inset.rect);
        for (let a = 0; a < rects.length; a++) {
          for (let b = a + 1; b < rects.length; b++) {
            const p = rects[a]!;
            const q = rects[b]!;
            const overlap =
              p.x < q.x + q.w + gap && q.x < p.x + p.w + gap && p.y < q.y + q.h + gap && q.y < p.y + p.h + gap;
            expect(overlap, `${spec} insets ${a} and ${b} keep insetGap`).toBe(false);
          }
        }
      }
    },
    300_000,
  );
});

/** Absorption candidates by player-facing name for every faction at round 0. */
function allCandidates(converted: Converted): Map<string, string[]> {
  const { outcome } = converted;
  const nameOf = new Map(outcome.presentation.factions.map((f) => [f.id, f.name]));
  const initial = getState(outcome.map, 1, 0);
  if (!initial.ok) throw new Error('state failed');
  const result = new Map<string, string[]>();
  for (const faction of outcome.presentation.factions) {
    const candidates = absorptionCandidatesOf(outcome.map, initial.value, faction.id);
    if (!candidates.ok) throw new Error(JSON.stringify(candidates.errors));
    result.set(
      faction.name ?? `#${faction.id}`,
      candidates.value.map((id) => nameOf.get(id) ?? `#${id}`).sort(),
    );
  }
  return result;
}

function insetRectOf(converted: Converted, zoneKey: string): { x: number; y: number; w: number; h: number } {
  const index = converted.map.insets.findIndex((inset) =>
    inset.select.some((filter) => 'in' in filter && filter.in.map(String).includes(zoneKey)),
  );
  if (index < 0) throw new Error(`no inset containing ${zoneKey}`);
  return converted.outcome.details.views.insets[index]!.rect;
}
