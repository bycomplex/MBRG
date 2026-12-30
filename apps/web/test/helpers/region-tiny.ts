import { expect } from 'vitest';
import { labelPieces } from '../../../../tools/build-map/src/core/pieces';
import type { LibraryRegion } from '../../src/core/map-library';
import { readRegion } from './library-files';
import { convertRegion } from './region-converted';

type Outcome = Awaited<ReturnType<typeof convertRegion>>['outcome'];
type Territory = { id: number; owner?: number; neighbors: number[] };

function ownerIdsByName(outcome: Outcome): Map<string, number> {
  return new Map(outcome.presentation.factions.flatMap((faction) => (faction.name === undefined ? [] : [[faction.name, faction.id] as const])));
}

function territoryOf(outcome: Outcome, name: string): Territory {
  const owner = ownerIdsByName(outcome).get(name);
  expect(owner, name).toBeDefined();
  const territories = (outcome.map.territories as Territory[]).filter((t) => t.owner === owner);
  expect(territories.length, `${name} territory count`).toBe(1);
  return territories[0]!;
}

function largestPiece(outcome: Outcome, territoryId: number): number {
  let best = 0;
  for (const piece of labelPieces(outcome.width, outcome.pixels).pieces) {
    if (piece.value === territoryId && piece.size > best) best = piece.size;
  }
  return best;
}

function neighbourNames(outcome: Outcome, territory: Territory): { land: string[]; sea: boolean } {
  const byId = new Map((outcome.map.territories as Territory[]).map((t) => [t.id, t]));
  const factionName = new Map(outcome.presentation.factions.flatMap((f) => (f.name === undefined ? [] : [[f.id, f.name] as const])));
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

export async function expectEuropeanTinyTerritories(): Promise<void> {
  const south = readRegion('europe-south');
  expect(south.modes.countries.exclude).toStrictEqual([]);
  expect(south.modes.provinces!.exclude).toStrictEqual([]);
  const { outcome } = await convertRegion('current', 'europe-south', 'countries');
  const italy = territoryOf(outcome, 'Italia');
  for (const name of ['San Marino', 'Vaticano']) {
    const territory = territoryOf(outcome, name);
    expect(largestPiece(outcome, territory.id), name).toBeGreaterThanOrEqual(MIN);
    expect(neighbourNames(outcome, territory).land, name).toContain('Italia');
  }
  const malta = territoryOf(outcome, 'Malta');
  expect(largestPiece(outcome, malta.id), 'Malta').toBeGreaterThanOrEqual(MIN);
  const maltaNeighbours = neighbourNames(outcome, malta);
  expect(maltaNeighbours.sea, 'Malta touches sea').toBe(true);
  expect(maltaNeighbours.land, 'Malta has no land neighbour').toStrictEqual([]);
  expect(italy.neighbors.length).toBeGreaterThan(0);
}

export async function expectMonaco(): Promise<void> {
  const west = readRegion('europe-west');
  expect(west.modes.countries.exclude).toStrictEqual([]);
  const { outcome } = await convertRegion('current', 'europe-west', 'countries');
  const monaco = territoryOf(outcome, 'Mónaco');
  expect(largestPiece(outcome, monaco.id)).toBeGreaterThanOrEqual(MIN);
  const neighbours = neighbourNames(outcome, monaco);
  expect(neighbours.land).toContain('Francia');
  expect(neighbours.sea).toBe(true);
}

export async function expectMaldives(): Promise<void> {
  const south = readRegion('asia-south');
  expect(south.modes.countries.exclude).toStrictEqual([]);
  const { outcome } = await convertRegion('current', 'asia-south', 'countries');
  const maldives = territoryOf(outcome, 'Maldivas');
  expect(largestPiece(outcome, maldives.id)).toBeGreaterThanOrEqual(MIN);
  const neighbours = neighbourNames(outcome, maldives);
  expect(neighbours.land).toStrictEqual([]);
  expect(neighbours.sea).toBe(true);
}

export async function expectEuropeanDependencies(): Promise<void> {
  const europe: LibraryRegion = readRegion('europe');
  const south = readRegion('europe-south');
  const north = readRegion('europe-north');
  for (const region of [europe, south, north]) {
    const ids = region.countries.map((c) => c.id);
    for (const dep of ['GI', 'GG', 'JE', 'AX']) expect(ids, `${region.id} countries`).not.toContain(dep);
    expect(region.modes.countries.exclude, `${region.id} exclude`).toStrictEqual([]);
  }
  const { outcome, map: europeMap } = await convertRegion('current', 'europe', 'countries');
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
  const names = outcome.presentation.factions.map((f) => f.name);
  expect(names).toContain('Reino Unido');
  expect(names).not.toContain('Gibraltar');
  expect(names).not.toContain('Guernsey');
  expect(names).not.toContain('Jersey');
  expect(names).not.toContain('Islas Aland');
}
