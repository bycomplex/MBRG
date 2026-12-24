import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { isValidName } from '@mbrg/shared';
import { encodeUpload } from '@mbrg/protocol';
import { absorptionCandidatesOf, getState } from '@mbrg/sim';
import { okLabDistance } from '../../../tools/build-map/src/library/colors';
import { validatePackage } from '../../../apps/server/src/service/package-validation';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import {
  historicalLibraryRequest,
  libraryHistoricalThumbUrl,
  libraryHistoricalUrl,
  readHistoricalIndex,
  readHistoricalMap,
  searchHistoricalMaps,
  type HistoricalIndexEntry,
} from '../src/core/historical-library';
import type { LibraryMap } from '../src/core/map-library';

const LIBRARY = new URL('../public/library/', import.meta.url);
const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));
const blobOf = (bytes: Uint8Array): Blob => {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};

const EXPECTED_IDS = [
  '700-mediterranean',
  '1100-south-asia',
  '1200-europe',
  '1300-southeast-asia',
  '1500-east-asia',
  '1500-europe',
  '1700-south-asia',
  '1850-germany',
  '1900-europe',
  '1900-south-america',
];

const letterCount = (text: string): number => [...text].filter((ch) => /^\p{L}$/u.test(ch)).length;

function readMap(entry: HistoricalIndexEntry): LibraryMap {
  const parsed = readHistoricalMap(readLibrary(`historical/${entry.id}.json`));
  if (!parsed.ok) throw new Error(`${entry.id}: ${parsed.error}`);
  return parsed.value;
}

const SEA_RGB = [0x24, 0x41, 0x4d];
const GREY_RGB = [0xbd, 0xb8, 0xaa];

describe('spec 052 historical maps: index, files, thumbnails and real conversions', () => {
  it('indexes the ten historical maps and decodes every saved file with Spanish names, short labels, colours and crop', () => {
    const index = readHistoricalIndex(readLibrary('historical/index.json'));
    expect(index.ok).toBe(true);
    if (!index.ok) return;
    expect(index.value.maps.map((entry) => entry.id)).toStrictEqual(EXPECTED_IDS);
    expect(index.value.maps.every((entry) => entry.id.startsWith(`${entry.year}-`))).toBe(true);
    expect(searchHistoricalMaps(index.value.maps, 'sudamerica').map((entry) => entry.id)).toStrictEqual(['1900-south-america']);
    expect(searchHistoricalMaps(index.value.maps, 'alemania').map((entry) => entry.id)).toStrictEqual(['1850-germany']);
    expect(searchHistoricalMaps(index.value.maps, 'europa').map((entry) => entry.id)).toStrictEqual([
      '1200-europe',
      '1500-europe',
      '1900-europe',
    ]);
    expect(searchHistoricalMaps(index.value.maps, '1100').map((entry) => entry.id)).toStrictEqual(['1100-south-asia']);
    for (const entry of index.value.maps) {
      expect(libraryHistoricalUrl(entry.id)).toBe(`/library/historical/${entry.id}.json`);
      expect(libraryHistoricalThumbUrl(entry.id)).toBe(`/library/historical/thumbs/${entry.id}.png`);
      const bytes = readLibrary(`historical/${entry.id}.json`);
      expect(entry.bytes, `${entry.id} index bytes`).toBe(bytes.length);
      const map = readMap(entry);
      expect(map.id).toBe(entry.id);
      expect(map.name).toBe(entry.name);
      const excluded = new Set(map.exclude);
      const playable = map.zones.filter((zone) => !excluded.has(zone.key));
      expect(entry.zones, `${entry.id} playable factions`).toBe(playable.length);
      expect(playable.length).toBeGreaterThanOrEqual(2);
      expect(new Set(playable.map((zone) => zone.name)).size, `${entry.id} unique names`).toBe(playable.length);
      expect(playable.every((zone) => zone.color !== undefined && /^#[0-9a-f]{6}$/.test(zone.color)), `${entry.id} colours`).toBe(true);
      expect(new Set(playable.map((zone) => zone.color)).size, `${entry.id} distinct colours`).toBe(playable.length);
      const shortZones = map.zones.filter((zone) => zone.shortName !== undefined);
      expect(shortZones.length, `${entry.id} short labels`).toBeGreaterThan(0);
      expect(new Set(shortZones.map((zone) => zone.shortName)).size, `${entry.id} unique short labels`).toBe(shortZones.length);
      let minGlobalColor = Infinity;
      for (let a = 0; a < playable.length; a++) {
        for (let b = a + 1; b < playable.length; b++) {
          minGlobalColor = Math.min(minGlobalColor, okLabDistance(playable[a]!.color!, playable[b]!.color!));
        }
      }
      expect(minGlobalColor, `${entry.id} global colour separation`).toBeGreaterThanOrEqual(0.05);
      expect(map.params.absorbContextSlivers, `${entry.id} historical context slivers option`).toBe(true);
      for (const zone of shortZones) {
        const short = zone.shortName!;
        expect(isValidName(short), `${entry.id}: ${zone.key} short label`).toBe(true);
        expect(letterCount(short), `${entry.id}: ${short} short length`).toBeLessThanOrEqual(14);
        expect(short, `${entry.id}: ${short} repeats its full name`).not.toBe(zone.name);
        for (const other of map.zones) {
          if (other === zone) continue;
          expect(short, `${entry.id}: ${short} equals the full name of ${other.key}`).not.toBe(other.name);
        }
      }
      expect(map.params.crop, `${entry.id} crop`).toBeDefined();
      const crop = map.params.crop!;
      expect(crop.x + crop.width, `${entry.id} crop inside frame`).toBeLessThanOrEqual(map.params.side);
      expect(crop.y + crop.height, `${entry.id} crop inside frame`).toBeLessThanOrEqual(map.params.side);
      for (const zone of playable) expect(zone.polygons.length, `${entry.id}: ${zone.name}`).toBeGreaterThan(0);
    }
    // A few reviewed Spanish historical names and short labels from the table reached the saved files.
    const europe1200 = readMap(index.value.maps.find((entry) => entry.id === '1200-europe')!);
    expect(europe1200.zones.some((zone) => zone.name === 'Sacro Imperio Romano Germánico' && zone.shortName === 'Sacro Imperio')).toBe(true);
    expect(europe1200.zones.some((zone) => zone.name === 'Rus de Kiev')).toBe(true);
    expect(europe1200.zones.some((zone) => zone.name === 'Bizancio')).toBe(false);
    expect(europe1200.zones.some((zone) => zone.name === 'Imperio bizantino' && zone.shortName === 'Bizancio')).toBe(true);
    const southAmerica = readMap(index.value.maps.find((entry) => entry.id === '1900-south-america')!);
    expect(southAmerica.zones.some((zone) => zone.name === 'República de Brasil' && zone.shortName === 'Brasil')).toBe(true);
    expect(southAmerica.zones.some((zone) => zone.name === 'República Oriental del Uruguay')).toBe(true);
    const germany = readMap(index.value.maps.find((entry) => entry.id === '1850-germany')!);
    const germanyZone = (key: string) => germany.zones.find((zone) => zone.key === key);
    expect(germanyZone('Kingdom of Hanover')).toMatchObject({ name: 'Reino de Hannover', shortName: 'Hannover' });
    expect(germanyZone('German Confederation')).toMatchObject({ name: 'Prusia' });
    expect(germanyZone('German Confederation')?.shortName).toBeUndefined();
    expect(germanyZone('Free City of Lübeck')).toMatchObject({ name: 'Mecklemburgo-Strelitz', shortName: 'Strelitz' });
    expect(germanyZone('Duchy of Mecklenburg')).toMatchObject({ name: 'Mecklemburgo-Schwerin', shortName: 'Mecklemburgo' });
    expect(germanyZone('Duchy of Holstein')).toMatchObject({ name: 'Schleswig-Holstein', shortName: 'Schleswig' });
    expect(germanyZone('Hungarian Nationalists')).toMatchObject({ name: 'Hungría' });
    expect(germanyZone('Grand Duchy of Hesse')?.name).toBe('Hesse-Darmstadt');
    expect(germanyZone('Free City of Frankfurt')).toBeUndefined();
    expect(germanyZone('Kingdom of Greece')).toBeUndefined();
    const europe1500 = readMap(index.value.maps.find((entry) => entry.id === '1500-europe')!);
    expect(europe1500.zones.find((zone) => zone.key === 'House of Habsburg')).toMatchObject({
      name: 'Austria de los Habsburgo',
      shortName: 'Austria',
    });
    expect(europe1500.zones.find((zone) => zone.key === 'Habsburg Monarchy')).toMatchObject({
      name: 'Países Bajos de los Habsburgo',
      shortName: 'Países Bajos',
    });
    const southAsia1100 = readMap(index.value.maps.find((entry) => entry.id === '1100-south-asia')!);
    expect(southAsia1100.zones.find((zone) => zone.key === 'Western Chalukya Empire')?.shortName).toBe('Chalukya');
    const southAsia1700 = readMap(index.value.maps.find((entry) => entry.id === '1700-south-asia')!);
    expect(southAsia1700.zones.find((zone) => zone.key === 'Dutch East India Company')?.shortName).toBe('VOC');
  });

  it('has one 480x300 indexed PNG thumbnail per historical map, with sea, grey context and flat colours', () => {
    const index = readHistoricalIndex(readLibrary('historical/index.json'));
    if (!index.ok) throw new Error(index.error);
    for (const entry of index.value.maps) {
      const bytes = readLibrary(`historical/thumbs/${entry.id}.png`);
      expect(bytes.length, `${entry.id} thumbnail bytes`).toBeLessThanOrEqual(10 * 1024);
      const png = PNG.sync.read(Buffer.from(bytes));
      expect([png.width, png.height], `${entry.id} thumbnail size`).toStrictEqual([480, 300]);
      const distinct = new Set<number>();
      let hasSea = false;
      let grey = 0;
      for (let i = 0; i < png.width * png.height; i++) {
        const r = png.data[4 * i]!;
        const g = png.data[4 * i + 1]!;
        const b = png.data[4 * i + 2]!;
        distinct.add((r << 16) | (g << 8) | b);
        if (r === SEA_RGB[0] && g === SEA_RGB[1] && b === SEA_RGB[2]) hasSea = true;
        else if (r === GREY_RGB[0] && g === GREY_RGB[1] && b === GREY_RGB[2]) grey++;
      }
      expect(hasSea, `${entry.id} sea`).toBe(true);
      expect(distinct.size, `${entry.id} distinct colours`).toBeGreaterThanOrEqual(5);
      expect(grey, `${entry.id} grey context pixels`).toBeGreaterThan(0);
    }
  });

  it(
    'converts all ten saved maps with the real converter, passes the package validator and gives every faction an absorber',
    async () => {
      const index = readHistoricalIndex(readLibrary('historical/index.json'));
      if (!index.ok) throw new Error(index.error);
      const context = blobOf(readLibrary('context.geojson'));
      const limits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
      for (const entry of index.value.maps) {
        const map = readMap(entry);
        const request = historicalLibraryRequest(map, { name: map.name, context });
        let done: JobResults['convert'] | undefined;
        await runJob(request as Extract<JobRequest, { job: 'convert' }>, (message) => {
          if (message.type === 'done') done = message.result as JobResults['convert'];
        });
        expect(done, `${entry.id} convert finished`).toBeDefined();
        if (done === undefined) continue;
        expect(done.ok, `${entry.id} convert ok: ${done.ok ? '' : JSON.stringify(done).slice(0, 600)}`).toBe(true);
        if (!done.ok) continue;
        const files = done.package.files;
        // Spec 052 FR-987: the package the real converter writes names its source, and the validator below accepts it.
        expect((JSON.parse(new TextDecoder().decode(files['presentation.json'])) as { source?: string }).source, `${entry.id} source`).toBe('cliopatria');
        const frame = encodeUpload(
          map.name,
          (['map.json', 'ids.png', 'presentation.json'] as const).map((name) => ({ name, bytes: files[name] })),
        );
        const verdict = await validatePackage(frame, limits);
        expect(verdict.ok, `${entry.id} validator: ${verdict.ok ? '' : JSON.stringify(verdict).slice(0, 600)}`).toBe(true);
        if (!verdict.ok) continue;
        expect(verdict.factions, `${entry.id} factions`).toBe(entry.zones);
        const mapData = JSON.parse(new TextDecoder().decode(verdict.files['map.json'])) as {
          territories: { id: number; owner?: number; neighbors: number[] }[];
        };
        const presentation = JSON.parse(new TextDecoder().decode(verdict.files['presentation.json'])) as {
          factions: { id: number; name: string; shortName?: string; color?: string }[];
        };
        // Spec 052 FR-989: every short label of a playing zone reaches the package; none is dropped on the way.
        const written = map.zones
          .filter((zone) => !map.exclude.includes(zone.key) && zone.shortName !== undefined)
          .map((zone) => `${zone.name}=${zone.shortName}`);
        expect(written.length, `${entry.id} has short labels`).toBeGreaterThan(0);
        const carried = presentation.factions.filter((faction) => faction.shortName !== undefined).map((faction) => `${faction.name}=${faction.shortName}`);
        expect(carried.sort(), `${entry.id} short labels in the package`).toStrictEqual(written.sort());
        for (const territory of mapData.territories) {
          expect(territory.neighbors.length, `${entry.id} territory ${territory.id} has neighbours`).toBeGreaterThan(0);
        }
        const factionColor = new Map<number, string>();
        for (const faction of presentation.factions) {
          const color = faction.color ?? map.zones.find((zone) => zone.name === faction.name)?.color;
          if (color !== undefined) factionColor.set(faction.id, color);
        }
        const territoryById = new Map(mapData.territories.map((territory) => [territory.id, territory]));
        let minTouchColor = Infinity;
        for (const territory of mapData.territories) {
          if (territory.owner === undefined) continue;
          for (const neighborId of territory.neighbors) {
            const other = territoryById.get(neighborId);
            if (other === undefined || other.owner === undefined || other.owner === territory.owner) continue;
            const a = factionColor.get(territory.owner);
            const b = factionColor.get(other.owner);
            if (a !== undefined && b !== undefined) minTouchColor = Math.min(minTouchColor, okLabDistance(a, b));
          }
        }
        expect(minTouchColor, `${entry.id} touching colour contrast`).toBeGreaterThanOrEqual(0.119);
        const initial = getState(mapData, 1, 0);
        expect(initial.ok, `${entry.id} initial state`).toBe(true);
        if (!initial.ok) continue;
        const nameOf = new Map(presentation.factions.map((faction) => [faction.id, faction.name]));
        for (const faction of presentation.factions) {
          const candidates = absorptionCandidatesOf(mapData, initial.value, faction.id);
          expect(candidates.ok, `${entry.id} ${nameOf.get(faction.id)} candidates`).toBe(true);
          if (!candidates.ok) continue;
          expect(candidates.value.length, `${entry.id} ${nameOf.get(faction.id)} has at least one absorber`).toBeGreaterThan(0);
        }
      }
    },
    900_000,
  );
});
