import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isValidName } from '@mbrg/shared';
import { runLibrary } from '../src/cli/library';
import {
  MAX_SHORT_NAME_LETTERS,
  buildHistoricalMap,
  clipPolygonsToFrame,
  clipRingToFrame,
  dropFarPiecesFromFrame,
  generousClipFrame,
  parseHistoricalTable,
  prepareHistoricalZones,
  readCliopatria,
  shortNameLetterCount,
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

/** Writes a temp copy of the sample source and a table whose pinned GeoJSON hash matches it. */
function sampleCliInputs(dir: string): { source: string; table: string } {
  const sourceBytes = readFileSync(SAMPLE_SOURCE);
  const source = join(dir, 'cliopatria-sample.geojson');
  writeFileSync(source, sourceBytes);
  const raw = JSON.parse(readFileSync(SAMPLE_TABLE, 'utf8')) as { source: Record<string, unknown> };
  raw.source.geojsonSha256 = createHash('sha256').update(sourceBytes).digest('hex');
  const table = join(dir, 'historical-sample.json');
  writeFileSync(table, JSON.stringify(raw));
  return { source, table };
}

describe('spec 052 historical maps: reviewed table and Cliopatria source rules', () => {
  it('has the ten approved year+zone maps with Spanish names, short labels, frames and CC BY 4.0 Cliopatria source', () => {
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
      '1850-germany',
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
      '1850-germany': 34,
    };
    for (const map of table.maps) {
      expect(map.name).toBe(`${map.zoneName} ${map.year}`);
      expect(Object.keys(map.names), map.id).toHaveLength(expectedNames[map.id]!);
      const fullNames = new Set(Object.values(map.names));
      const seenShorts = new Set<string>();
      for (const [source, spanish] of Object.entries(map.names)) {
        expect(source.trim(), map.id).not.toBe('');
        expect(isValidName(spanish), `${map.id}: ${source}`).toBe(true);
      }
      for (const [source, short] of Object.entries(map.shortNames)) {
        expect(Object.hasOwn(map.names, source), `${map.id}: short for unnamed ${source}`).toBe(true);
        expect(isValidName(short), `${map.id}: ${source} short`).toBe(true);
        expect(shortNameLetterCount(short), `${map.id}: ${source} short length`).toBeLessThanOrEqual(MAX_SHORT_NAME_LETTERS);
        expect(short, `${map.id}: ${source} short repeats its full name`).not.toBe(map.names[source]);
        expect(fullNames.has(short), `${map.id}: ${short} equals a full name`).toBe(false);
        expect(seenShorts.has(short), `${map.id}: duplicate short ${short}`).toBe(false);
        seenShorts.add(short);
      }
      for (const [source, full] of Object.entries(map.names)) {
        if (shortNameLetterCount(full) > 15) {
          expect(map.shortNames[source], `${map.id}: long name ${full} needs a short label`).toBeDefined();
        }
      }
      expect(new Set(Object.values(map.names)).size, `${map.id} duplicate Spanish names`).toBe(Object.keys(map.names).length);
      expect(map.frame[0]).toBeLessThan(map.frame[2]);
      expect(map.frame[1]).toBeLessThan(map.frame[3]);
    }
    const germany = table.maps.find((map) => map.id === '1850-germany')!;
    expect(germany.names['Kingdom of Hanover']).toBe('Reino de Hannover');
    expect(germany.shortNames['Kingdom of Hanover']).toBe('Hannover');
    expect(germany.names['German Confederation']).toBe('Prusia');
    expect(germany.names['Free City of Lübeck']).toBe('Mecklemburgo-Strelitz');
    expect(germany.names['Duchy of Mecklenburg']).toBe('Mecklemburgo-Schwerin');
    expect(germany.names['Duchy of Holstein']).toBe('Schleswig-Holstein');
    expect(germany.names['Hungarian Nationalists']).toBe('Hungría');
    expect(germany.ignore).toStrictEqual(['Kingdom of Greece']);
    expect(germany.mergeInto).toStrictEqual({ 'Free City of Frankfurt': 'Grand Duchy of Hesse' });
    expect(Object.keys(germany.notes)).toEqual(
      expect.arrayContaining(['German Confederation', 'Free City of Lübeck', 'Duchy of Mecklenburg', 'Duchy of Holstein', 'Free City of Frankfurt', 'Kingdom of Greece']),
    );
    const europe1500 = table.maps.find((map) => map.id === '1500-europe')!;
    expect(europe1500.names['House of Habsburg']).toBe('Austria de los Habsburgo');
    expect(europe1500.shortNames['House of Habsburg']).toBe('Austria');
    expect(europe1500.names['Habsburg Monarchy']).toBe('Países Bajos de los Habsburgo');
    expect(europe1500.shortNames['Habsburg Monarchy']).toBe('Países Bajos');
    expect(table.maps.find((map) => map.id === '1100-south-asia')!.shortNames['Western Chalukya Empire']).toBe('Chalukya');
    expect(table.maps.find((map) => map.id === '1700-south-asia')!.shortNames['Dutch East India Company']).toBe('VOC');
  });

  it('rejects invalid short labels, ignores, merges and notes in the table', () => {
    const base = JSON.parse(readFileSync(SAMPLE_TABLE, 'utf8')) as { maps: Record<string, unknown>[] };
    const copy = (): { maps: Record<string, any>[] } => JSON.parse(JSON.stringify(base)) as { maps: Record<string, any>[] };
    const dropFar = (raw: { maps: Record<string, any>[] }): void => {
      delete raw.maps[0]!.names.Far;
      delete raw.maps[0]!.shortNames.Far;
    };
    const cases: ((raw: { maps: Record<string, any>[] }) => void)[] = [
      (raw) => (raw.maps[0]!.shortNames.Unknown = 'X'),
      (raw) => (raw.maps[0]!.shortNames.Gamma = 'Unaetiquetamuyylarga'),
      (raw) => (raw.maps[0]!.shortNames.Gamma = 'Gamma'),
      (raw) => (raw.maps[0]!.shortNames.Gamma = 'Alfa'),
      (raw) => (raw.maps[0]!.shortNames.Gamma = 'Dim'),
      (raw) => (raw.maps[0]!.ignore = ['Alfa']),
      (raw) => (raw.maps[0]!.ignore = ['Tiny', 'Tiny']),
      (raw) => (raw.maps[0]!.mergeInto = { Alfa: 'Beta' }),
      (raw) => {
        dropFar(raw);
        raw.maps[0]!.mergeInto = { Far: 'Unknown' };
      },
      (raw) => {
        dropFar(raw);
        raw.maps[0]!.ignore = ['Far'];
        raw.maps[0]!.mergeInto = { Far: 'Alfa' };
      },
      (raw) => {
        dropFar(raw);
        raw.maps[0]!.notes = { Far: 'Note' };
      },
      (raw) => (raw.maps[0]!.notes = { Unknown: 'Note' }),
      (raw) => (raw.maps[0]!.notes = { Alfa: '' }),
    ];
    for (const mutate of cases) {
      const raw = copy();
      mutate(raw);
      expect(() => parseHistoricalTable(raw), JSON.stringify(raw.maps[0])).toThrow();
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

  it('ignores listed source rows and merges listed source polygons into their target zone', () => {
    const table = parseHistoricalTable(JSON.parse(readFileSync(SAMPLE_TABLE, 'utf8')));
    const data = readCliopatria(JSON.parse(readFileSync(SAMPLE_SOURCE, 'utf8')));
    const base = prepareHistoricalZones(data, table.maps[0]!);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const dropFar = parseHistoricalTable(
      (() => {
        const raw = JSON.parse(readFileSync(SAMPLE_TABLE, 'utf8')) as { maps: Record<string, any>[] };
        delete raw.maps[0]!.names.Far;
        return raw;
      })(),
    );
    // Merge Beta (same rectangle width as Alfa) into Alfa and ignore Tiny; Far drops out of the table.
    const mergedSpec = {
      ...dropFar.maps[0]!,
      names: { Alfa: 'Alfa', Gamma: 'Gamma' },
      shortNames: {},
      mergeInto: { Beta: 'Alfa' },
      ignore: ['Tiny'],
      notes: {},
    };
    const merged = prepareHistoricalZones(data, mergedSpec);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.value.zones.map((zone) => zone.key)).toStrictEqual(['Alfa', 'Gamma']);
    const baseAlfa = base.value.zones.find((zone) => zone.key === 'Alfa')!;
    const baseBeta = base.value.zones.find((zone) => zone.key === 'Beta')!;
    const alfa = merged.value.zones.find((zone) => zone.key === 'Alfa')!;
    expect(alfa.polygons).toHaveLength(baseAlfa.polygons.length + baseBeta.polygons.length);
    expect(merged.value.reference.get('Alfa')).toHaveLength(
      (base.value.reference.get('Alfa')?.length ?? 0) + (base.value.reference.get('Beta')?.length ?? 0),
    );
    expect(merged.value.sourceFactions).toBe(base.value.sourceFactions);
    expect(merged.value.outsideFrame).toStrictEqual([]);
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

  it('keeps every reviewed table name and short label in its map and no name that never appears in a map', () => {
    const table = parseHistoricalTable(JSON.parse(readFileSync(TABLE, 'utf8')));
    for (const map of table.maps) {
      const saved = JSON.parse(readFileSync(new URL(`historical/${map.id}.json`, LIBRARY), 'utf8')) as {
        zones: { k: string; n: string; sn?: string }[];
        params: { absorbContextSlivers?: boolean };
      };
      expect(saved.params.absorbContextSlivers, `${map.id} historical context slivers option`).toBe(true);
      const stored = new Set(saved.zones.map((zone) => zone.k));
      expect(Object.keys(map.names).sort(), `${map.id} unused table names`).toStrictEqual([...stored].sort());
      for (const zone of saved.zones) {
        expect(zone.n, `${map.id}: ${zone.k} full name`).toBe(map.names[zone.k]);
        expect(zone.sn, `${map.id}: ${zone.k} short label`).toBe(map.shortNames[zone.k]);
      }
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

  it('prints a clear error and exits non-zero for an unknown historical map id', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-historical-ids-'));
    dirs.push(dir);
    const { source, table } = sampleCliInputs(dir);
    const out = join(dir, 'out');
    let stdout = '';
    let stderr = '';
    const status = await runLibrary(
      ['historical', `--source=${source}`, `--table=${table}`, `--out=${out}`, '--ids=999-nowhere'],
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
    expect(status).toBe(2);
    expect(stderr).toContain('unknown historical map id: 999-nowhere');
    expect(stdout).toBe('');
    expect(existsSync(join(out, 'historical', 'index.json'))).toBe(false);
  });

  it('keeps the other maps in historical/index.json when rebuilding a subset with --ids', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrg-historical-partial-'));
    dirs.push(dir);
    const { source, table } = sampleCliInputs(dir);
    const out = join(dir, 'out');
    mkdirSync(join(out, 'historical', 'thumbs'), { recursive: true });
    const existing = {
      v: 1,
      maps: [
        { id: '999-other', name: 'Otra 999', year: 999, zone: 'Otra', zones: 5, bytes: 123 },
        { id: '1000-test', name: 'Prueba 1000', year: 1000, zone: 'Prueba', zones: 99, bytes: 1 },
      ],
    };
    writeFileSync(join(out, 'historical', 'index.json'), JSON.stringify(existing) + '\n');
    writeFileSync(join(out, 'historical', '999-other.json'), '{"keep":true}');
    let stdout = '';
    let stderr = '';
    const status = await runLibrary(
      ['historical', `--source=${source}`, `--table=${table}`, `--out=${out}`, '--ids=1000-test'],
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
    const saved = JSON.parse(readFileSync(join(out, 'historical', 'index.json'), 'utf8')) as {
      v: number;
      maps: { id: string; name: string; year: number; zone: string; zones: number; bytes: number }[];
    };
    expect(saved.v).toBe(1);
    expect(saved.maps.map((entry) => entry.id)).toStrictEqual(['999-other', '1000-test']);
    expect(saved.maps[0]).toStrictEqual(existing.maps[0]);
    expect(saved.maps[1]).toMatchObject({
      id: '1000-test',
      name: 'Prueba 1000',
      year: 1000,
      zone: 'Prueba',
      bytes: readFileSync(join(out, 'historical', '1000-test.json')).length,
    });
    expect(saved.maps[1]!.zones).toBeGreaterThan(0);
    expect(saved.maps[1]!.zones).not.toBe(99);
    expect(readFileSync(join(out, 'historical', '999-other.json'), 'utf8')).toBe('{"keep":true}');
  }, 60_000);

  const fullSource = process.env.MBRG_CLIOPATRIA_SOURCE;
  it.skipIf(fullSource === undefined || !existsSync(fullSource))(
    'rebuilds the ten committed historical maps, index and thumbnails byte-identically from the Cliopatria source (set MBRG_CLIOPATRIA_SOURCE)',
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
