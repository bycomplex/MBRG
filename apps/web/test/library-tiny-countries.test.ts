import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convertMap } from '@mbrg/build-map/importer';
import { parseCuration } from '../../../tools/build-map/src/importer/curation';
import { rotateContextBytes } from '../../../tools/build-map/src/importer/rotate-context';
import { labelPieces } from '../../../tools/build-map/src/core/pieces';
import {
  libraryRegionRequest,
  parseLibraryRegion,
  regionLibraryMap,
  type LibraryRegion,
  type LibraryRegionMode,
} from '../src/core/map-library';

const LIBRARY = new URL('../public/library/', import.meta.url);
const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));
const contextBytes = readLibrary('context.geojson');
const blobOf = (bytes: Uint8Array): Blob => {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};

function readRegion(id: string): LibraryRegion {
  const parsed = parseLibraryRegion(JSON.parse(new TextDecoder().decode(readLibrary(`regions/${id}.json`))));
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  return parsed.value;
}

function regionWithParts(id: string): LibraryRegion[] {
  const target = readRegion(id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map(readRegion)];
}

interface Territory {
  id: number;
  owner?: number;
  neighbors: number[];
}

interface ConvertedRegion {
  map: { territories: Territory[] };
  presentation: { factions: { id: number; name: string }[] };
  pixels: Uint32Array;
  width: number;
  height: number;
}

async function convertRegion(id: string, mode: LibraryRegionMode): Promise<ConvertedRegion> {
  const regions = regionWithParts(id);
  const target = readRegion(id);
  const request = libraryRegionRequest(regions, id, { name: target.name, mode, context: blobOf(contextBytes) });
  const curation = parseCuration(new TextEncoder().encode(request.curation), 'curation.json');
  if (!curation.ok) throw new Error(`${id}-${mode}: ${JSON.stringify(curation.errors)}`);
  const source = new TextEncoder().encode(await request.file.text());
  const rotatedContext = rotateContextBytes(contextBytes, request.contextRotation ?? 0);
  if (!rotatedContext.ok) throw new Error(`${id}-${mode}: context rotation failed`);
  const context = request.context === undefined ? [] : [{ file: 'context.geojson', bytes: rotatedContext.value }];
  const outcome = convertMap({
    curation: curation.value,
    primary: { file: curation.value.primary, bytes: source },
    context,
  });
  if (!outcome.ok) throw new Error(`${id}-${mode}: ${outcome.stage} ${JSON.stringify(outcome.errors).slice(0, 500)}`);
  return outcome as unknown as ConvertedRegion;
}

function ownerIdsByName(converted: ConvertedRegion): Map<string, number> {
  return new Map(converted.presentation.factions.map((faction) => [faction.name, faction.id]));
}

function territoryOf(converted: ConvertedRegion, name: string): Territory {
  const owner = ownerIdsByName(converted).get(name);
  expect(owner, name).toBeDefined();
  const territories = converted.map.territories.filter((t) => t.owner === owner);
  expect(territories.length, `${name} territory count`).toBe(1);
  return territories[0]!;
}

function largestPiece(converted: ConvertedRegion, territoryId: number): number {
  let best = 0;
  for (const piece of labelPieces(converted.width, converted.pixels as Uint32Array).pieces) {
    if (piece.value === territoryId && piece.size > best) best = piece.size;
  }
  return best;
}

function neighbourNames(converted: ConvertedRegion, territory: Territory): { land: string[]; sea: boolean } {
  const byId = new Map(converted.map.territories.map((t) => [t.id, t]));
  const factionName = new Map(converted.presentation.factions.map((f) => [f.id, f.name]));
  const land = new Set<string>();
  let sea = false;
  for (const id of territory.neighbors) {
    const neighbor = byId.get(id);
    if (neighbor === undefined) continue;
    if (neighbor.owner === undefined) sea = true;
    else {
      const name = factionName.get(neighbor.owner);
      if (name !== undefined) land.add(name);
    }
  }
  return { land: [...land].sort(), sea };
}

const MIN = 40;

describe('spec 052 tiny territories grow to the minimum instead of being excluded', () => {
  it('keeps the enclaves San Marino and Vatican playable inside Italy, and Malta as an island', async () => {
    const south = readRegion('europe-south');
    expect(south.modes.countries.exclude).toStrictEqual([]);
    expect(south.modes.provinces!.exclude).toStrictEqual([]);
    const converted = await convertRegion('europe-south', 'countries');
    const italy = territoryOf(converted, 'Italia');
    for (const name of ['San Marino', 'Vaticano']) {
      const territory = territoryOf(converted, name);
      expect(largestPiece(converted, territory.id), name).toBeGreaterThanOrEqual(MIN);
      expect(neighbourNames(converted, territory).land, name).toContain('Italia');
    }
    const malta = territoryOf(converted, 'Malta');
    expect(largestPiece(converted, malta.id), 'Malta').toBeGreaterThanOrEqual(MIN);
    const maltaNeighbours = neighbourNames(converted, malta);
    expect(maltaNeighbours.sea, 'Malta touches sea').toBe(true);
    expect(maltaNeighbours.land, 'Malta has no land neighbour').toStrictEqual([]);
    expect(italy.neighbors.length).toBeGreaterThan(0);
  }, 240_000);

  it('keeps Monaco on the coast, still touching France and the sea', async () => {
    const west = readRegion('europe-west');
    expect(west.modes.countries.exclude).toStrictEqual([]);
    const converted = await convertRegion('europe-west', 'countries');
    const monaco = territoryOf(converted, 'Mónaco');
    expect(largestPiece(converted, monaco.id)).toBeGreaterThanOrEqual(MIN);
    const neighbours = neighbourNames(converted, monaco);
    expect(neighbours.land).toContain('Francia');
    expect(neighbours.sea).toBe(true);
  }, 240_000);

  it('grows the Maldives as an island without joining any land', async () => {
    const south = readRegion('asia-south');
    expect(south.modes.countries.exclude).toStrictEqual([]);
    const converted = await convertRegion('asia-south', 'countries');
    const maldives = territoryOf(converted, 'Maldivas');
    expect(largestPiece(converted, maldives.id)).toBeGreaterThanOrEqual(MIN);
    const neighbours = neighbourNames(converted, maldives);
    expect(neighbours.land).toStrictEqual([]);
    expect(neighbours.sea).toBe(true);
  }, 240_000);

  it('attaches European dependencies to their sovereign when it plays and hides them silently when it does not', async () => {
    const europe = readRegion('europe');
    const south = readRegion('europe-south');
    const north = readRegion('europe-north');
    for (const region of [europe, south, north]) {
      const ids = region.countries.map((c) => c.id);
      for (const dep of ['GI', 'GG', 'JE', 'AX']) expect(ids, `${region.id} countries`).not.toContain(dep);
      expect(region.modes.countries.exclude, `${region.id} exclude`).toStrictEqual([]);
    }
    // Europe (whole): Gibraltar belongs to the United Kingdom.
    const europeMap = regionLibraryMap(regionWithParts('europe'), 'europe', 'countries');
    const uk = europeMap.zones.find((zone) => zone.key === 'GB');
    expect(uk).toBeDefined();
    expect(
      uk!.polygons.some((polygon) => polygon.outer.some(([lon, lat]) => Math.abs(lon + 5.35) < 0.25 && Math.abs(lat - 36.13) < 0.25)),
      'Gibraltar geometry inside the United Kingdom',
    ).toBe(true);
    // Europe South: the United Kingdom does not play, so Gibraltar is absent without a warning.
    expect(south.countries.some((c) => c.id === 'GI')).toBe(false);
    expect(south.zones.some((z) => z.key.startsWith('GI:'))).toBe(false);
    expect(south.modes.countries.leftOut.join(' ')).not.toContain('Gibraltar');
    expect(south.modes.provinces!.leftOut.join(' ')).not.toContain('Gibraltar');
    // Europe North: Guernsey/Jersey belong to the United Kingdom and Åland to Finland.
    expect(north.zones.some((z) => z.key.startsWith('GG:') && z.country === 'GB')).toBe(true);
    expect(north.zones.some((z) => z.key.startsWith('JE:') && z.country === 'GB')).toBe(true);
    expect(north.zones.some((z) => z.key.startsWith('AX:') && z.country === 'FI')).toBe(true);
    const converted = await convertRegion('europe', 'countries');
    const names = converted.presentation.factions.map((f) => f.name);
    expect(names).toContain('Reino Unido');
    expect(names).not.toContain('Gibraltar');
    expect(names).not.toContain('Guernsey');
    expect(names).not.toContain('Jersey');
    expect(names).not.toContain('Islas Aland');
  }, 240_000);

  it('keeps uninhabited territories out silently', () => {
    for (const id of ['europe', 'africa-east', 'africa-west', 'oceania']) {
      const region = readRegion(id);
      const ids = region.countries.map((c) => c.id);
      for (const iso of ['TF', 'IO', 'UM']) expect(ids, `${id}:${iso}`).not.toContain(iso);
      for (const zone of region.zones ?? []) expect(zone.key, `${id}:${zone.key}`).not.toMatch(/^(TF|IO|UM|BV):/);
      for (const mode of ['countries', 'provinces'] as const) {
        const plan = region.modes[mode];
        if (plan === undefined) continue;
        expect(plan.leftOut.join(' '), `${id}-${mode}`).not.toMatch(/Bouvet|Territorios Australes|Territorio Británico|Islas menores alejadas|Santa Elena/);
        expect(plan.exclude, `${id}-${mode}`).toStrictEqual([]);
      }
    }
  });
});
