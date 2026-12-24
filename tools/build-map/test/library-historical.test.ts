import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isValidName } from '@mbrg/shared';
import { runLibrary } from '../src/cli/library';
import {
  buildHistoricalMap,
  clipPolygonsToFrame,
  clipRingToFrame,
  dropFarPiecesFromFrame,
  generousClipFrame,
  parseHistoricalTable,
  prepareHistoricalZones,
  readCliopatria,
  type HistoricalSource,
  type HistoricalTable,
} from '../src/library/historical';
import type { RawPolygon } from '../src/library/zones';

const TABLE = new URL('../data/library/historical.json', import.meta.url);
const SAMPLE_TABLE = new URL('./fixtures/historical/historical-sample.json', import.meta.url);
const SAMPLE_SOURCE = new URL('./fixtures/historical/cliopatria-sample.geojson', import.meta.url);
const SAMPLE_MAP = new URL('./fixtures/historical/1000-test.json', import.meta.url);
const SAMPLE_THUMB = new URL('./fixtures/historical/1000-test.png', import.meta.url);
const LIBRARY = new URL('../../../apps/web/public/library/', import.meta.url);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sampleSquare(west: number, south: number, east: number, north: number): RawPolygon {
  return {
    outer: [[west, south], [east, south], [east, north], [west, north], [west, south]],
    holes: [],
  };
}

function tableWith(patch: Partial<HistoricalSource>): unknown {
  const raw = JSON.parse(readFileSync(TABLE, 'utf8')) as { source: Record<string, unknown> };
  return { ...raw, source: { ...raw.source, ...patch } };
}

describe('spec 052 historical maps: reviewed table and Cliopatria source rules', () => {
  it('has the nine approved year+zone maps with Spanish names, frames and CC BY 4.0 Cliopatria source', () => {
    const table = parseHistoricalTable(JSON.parse(readFileSync(TABLE, 'utf8')));
    expect(table.source).toMatchObject({
      id: 'cliopatria',
      commit: '04b4e06b',
      downloadUrl: 'https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/04b4e06b/cliopatria.geojson.zip',
      licence: 'CC BY 4.0',
      licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
      doi: '10.1038/s41597-025-04516-9',
      credit: 'Cliopatria, Seshat Global History Databank (CC BY 4.0, doi:10.1038/s41597-025-04516-9); filtered and simplified.',
    });
    expect(table.maps.map((map) => map.id)).toStrictEqual([
      '1200-europe',
      '1500-europe',
      '1900-europe',
      '700-mediterranean',
      '1100-south-asia',
      '1700-south-asia',
      '1500-east-asia',
      '1300-southeast-asia',
      '1900-south-america',
    ]);
    const expectedNames: Record<string, number> = {
      '1200-europe': 78,
      '1500-europe': 62,
      '1900-europe': 27,
      '700-mediterranean': 16,
      '1100-south-asia': 20,
      '1700-south-asia': 19,
      '1500-east-asia': 16,
      '1300-southeast-asia': 18,
      '1900-south-america': 13,
    };
    for (const map of table.maps) {
      expect(map.name).toBe(`${map.zoneName} ${map.year}`);
      expect(Object.keys(map.names), map.id).toHaveLength(expectedNames[map.id]!);
      for (const [source, spanish] of Object.entries(map.names)) {
        expect(source.trim(), map.id).not.toBe('');
        expect(isValidName(spanish), `${map.id}: ${source}`).toBe(true);
      }
      expect(new Set(Object.values(map.names)).size, `${map.id} duplicate Spanish names`).toBe(Object.keys(map.names).length);
      expect(map.frame[0]).toBeLessThan(map.frame[2]);
      expect(map.frame[1]).toBeLessThan(map.frame[3]);
    }
  });

  it('rejects any other source, commit, licence, licence URL, DOI or credit', () => {
    for (const patch of [
      { id: 'historical-basemaps' },
      { repository: 'other/repo' },
      { url: 'https://example.com/other' },
      {
        downloadUrl:
          'https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/main/cliopatria.geojson.zip',
      },
      { commit: 'deadbeef' },
      { licence: 'CC BY-SA 4.0' },
      { licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
      { doi: '10.0000/other' },
      { credit: 'Other source' },
      { zipSha256: 'not-a-hash' },
    ]) {
      expect(() => parseHistoricalTable(tableWith(patch)), JSON.stringify(patch)).toThrow();
    }
  });

  it('omits RELATION rows and parent aggregate POLITY rows in parentheses targeted by MemberOf', () => {
    const data = readCliopatria(JSON.parse(readFileSync(SAMPLE_SOURCE, 'utf8')));
    expect(data.relationRows).toBe(1);
    expect(data.aggregateRows).toBe(1);
    expect(data.leafRows).toBe(5);
    expect(data.polities.map((polity) => polity.name)).toStrictEqual(['Alfa', 'Beta', 'Gamma', 'Tiny', 'Far']);
    // A leaf name with parentheses in the middle is kept (real data: "Kingdom of Italy (Napoleonic)").
    const internal = readCliopatria({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { Name: 'Kingdom of Italy (Napoleonic)', FromYear: 1800, ToYear: 1815, Type: 'POLITY', MemberOf: '' },
          geometry: { type: 'Polygon', coordinates: [sampleSquare(0, 0, 1, 1).outer] },
        },
      ],
    });
    expect(internal.polities.map((polity) => polity.name)).toStrictEqual(['Kingdom of Italy (Napoleonic)']);
    expect(internal.aggregateRows).toBe(0);
  });

  it('clips polygons and holes to the frame and drops what falls outside', () => {
    const clipped = clipPolygonsToFrame([sampleSquare(-2, -2, 2, 2), sampleSquare(10, 10, 12, 12)], [0, 0, 1, 1]);
    expect(clipped).toHaveLength(1);
    const ring = clipped[0]!.outer;
    expect(ring[0]).toStrictEqual(ring[ring.length - 1]);
    for (const [lon, lat] of ring) {
      expect(lon).toBeGreaterThanOrEqual(0);
      expect(lon).toBeLessThanOrEqual(1);
      expect(lat).toBeGreaterThanOrEqual(0);
      expect(lat).toBeLessThanOrEqual(1);
    }
    // Polygon that contains the whole frame becomes the frame.
    expect(clipRingToFrame(sampleSquare(-5, -5, 5, 5).outer, [0, 0, 2, 3])).not.toBeNull();
    // Polygon fully inside keeps its shape; outside returns null.
    expect(clipPolygonsToFrame([sampleSquare(0.2, 0.2, 0.4, 0.4)], [0, 0, 2, 2])[0]!.outer).toStrictEqual(
      sampleSquare(0.2, 0.2, 0.4, 0.4).outer,
    );
    expect(clipRingToFrame(sampleSquare(3, 3, 4, 4).outer, [0, 0, 2, 2])).toBeNull();
  });

  it('fails when a selected polity has no reviewed Spanish name or repeats a Spanish name', () => {
    const table = parseHistoricalTable(JSON.parse(readFileSync(SAMPLE_TABLE, 'utf8')));
    const data = readCliopatria(JSON.parse(readFileSync(SAMPLE_SOURCE, 'utf8')));
    const missing: HistoricalTable = {
      ...table,
      maps: [{ ...table.maps[0]!, names: { Alfa: 'Alfa', Beta: 'Beta', Gamma: 'Gamma', Far: 'Lejana' } }],
    };
    expect(prepareHistoricalZones(data, missing.maps[0]!)).toEqual({ ok: false, error: 'name-not-in-table:Tiny' });
    const duplicated: HistoricalTable = {
      ...table,
      maps: [{ ...table.maps[0]!, names: { ...table.maps[0]!.names, Far: 'Alfa' } }],
    };
    expect(prepareHistoricalZones(data, duplicated.maps[0]!)).toEqual({ ok: false, error: 'duplicate-table-name:Alfa' });
  });

  it('builds the committed small sample map and thumbnail byte-identically from the sample source', () => {
    const table = parseHistoricalTable(JSON.parse(readFileSync(SAMPLE_TABLE, 'utf8')));
    const data = readCliopatria(JSON.parse(readFileSync(SAMPLE_SOURCE, 'utf8')));
    const first = buildHistoricalMap(data, table.maps[0]!, { side: 256, margin: 0.05, minPieceSize: 20 });
    const second = buildHistoricalMap(data, table.maps[0]!, { side: 256, margin: 0.05, minPieceSize: 20 });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    expect(first.report).toMatchObject({
      id: '1000-test',
      name: 'Prueba 1000',
      factions: 4,
      playable: 3,
      lostSmall: ['Diminuta'],
      excluded: [{ key: 'Tiny', name: 'Diminuta' }],
      outsideFrame: [],
    });
    expect(Buffer.from(first.bytes).equals(readFileSync(SAMPLE_MAP))).toBe(true);
    expect(Buffer.from(first.thumb!).equals(readFileSync(SAMPLE_THUMB))).toBe(true);
  });

  it('keeps every reviewed table name in its map and no name that never appears in a map', () => {
    const table = parseHistoricalTable(JSON.parse(readFileSync(TABLE, 'utf8')));
    for (const map of table.maps) {
      const saved = JSON.parse(readFileSync(new URL(`historical/${map.id}.json`, LIBRARY), 'utf8')) as {
        zones: { k: string }[];
      };
      const stored = new Set(saved.zones.map((zone) => zone.k));
      expect(Object.keys(map.names).sort(), `${map.id} unused table names`).toStrictEqual([...stored].sort());
      expect(Object.hasOwn(map.names, 'United States of America'), map.id).toBe(false);
    }
  });

  it('clips with an ample margin and drops only pieces far from the reviewed frame', () => {
    const generous = generousClipFrame([-25, 34, 45, 72]);
    expect(generous[0]).toBeLessThan(-25);
    expect(generous[1]).toBeLessThan(34);
    expect(generous[2]).toBeGreaterThan(45);
    expect(generous[3]).toBeGreaterThan(72);
    // Cyprus and Iceland are inside the Europe frame; India is a far piece of the same worldwide empire.
    const frame: [number, number, number, number] = [-25, 34, 45, 72];
    const cyprus = sampleSquare(32.2, 34.5, 34.5, 35.7);
    const iceland = sampleSquare(-24.4, 63.4, -13.5, 66.5);
    const india = sampleSquare(68, 8, 97, 35);
    const kept = dropFarPiecesFromFrame([cyprus, iceland, india], frame);
    expect(kept.dropped).toBe(1);
    expect(kept.polygons).toStrictEqual([cyprus, iceland]);
  });

  it('rejects another source file and prints usage for bad historical options', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-historical-cli-'));
    dirs.push(dir);
    const other = join(dir, 'other.geojson');
    writeFileSync(other, JSON.stringify({ type: 'FeatureCollection', features: [] }));
    let stdout = '';
    let stderr = '';
    const deps = {
      root: process.cwd(),
      stdout: (text: string) => {
        stdout += text;
      },
      stderr: (text: string) => {
        stderr += text;
      },
    };
    expect(await runLibrary(['historical'], deps)).toBe(2);
    expect(stderr).toContain('the --source file is required');
    stderr = '';
    expect(await runLibrary(['historical', `--source=${other}`, `--out=${join(dir, 'out')}`], deps)).toBe(1);
    expect(stderr).toContain('source-rejected');
    expect(stdout).toBe('');
  });

  const fullSource = process.env.MBRG_CLIOPATRIA_SOURCE;
  it.skipIf(fullSource === undefined || !existsSync(fullSource))(
    'rebuilds the nine committed historical maps, index and thumbnails byte-identically from the Cliopatria source (set MBRG_CLIOPATRIA_SOURCE)',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'mbrg-historical-full-'));
      dirs.push(dir);
      // Copy the committed shared context so the temporary output behaves like the real library folder.
      writeFileSync(join(dir, 'context.geojson'), readFileSync(new URL('context.geojson', LIBRARY)));
      let stdout = '';
      let stderr = '';
      const status = await runLibrary(
        ['historical', `--source=${fullSource!}`, `--out=${dir}`],
        {
          root: process.cwd(),
          stdout: (text) => {
            stdout += text;
          },
          stderr: (text) => {
            stderr += text;
          },
        },
      );
      expect(stderr).toBe('');
      expect(status, stdout).toBe(0);
      const savedIndex = readFileSync(new URL('historical/index.json', LIBRARY));
      expect(Buffer.from(readFileSync(join(dir, 'historical', 'index.json'))).equals(savedIndex)).toBe(true);
      const savedFiles = readdirSync(new URL('historical/', LIBRARY)).filter((name) => name.endsWith('.json')).sort();
      const builtFiles = readdirSync(join(dir, 'historical')).filter((name) => name.endsWith('.json')).sort();
      expect(builtFiles).toStrictEqual(savedFiles);
      for (const name of savedFiles) {
        expect(
          Buffer.from(readFileSync(join(dir, 'historical', name))).equals(readFileSync(new URL(`historical/${name}`, LIBRARY))),
          `historical/${name}`,
        ).toBe(true);
      }
      const table = parseHistoricalTable(JSON.parse(readFileSync(TABLE, 'utf8')));
      for (const map of table.maps) {
        expect(
          Buffer.from(readFileSync(join(dir, 'historical', 'thumbs', `${map.id}.png`))).equals(
            readFileSync(new URL(`historical/thumbs/${map.id}.png`, LIBRARY)),
          ),
          `historical/thumbs/${map.id}.png`,
        ).toBe(true);
      }
      const provenance = readFileSync(join(dir, 'PROVENANCE.md'), 'utf8');
      expect(provenance).toContain('## Historical maps (Cliopatria)');
      expect(provenance).toContain(table.source.credit);
    },
    900_000,
  );
});
