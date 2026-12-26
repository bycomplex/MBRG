import { encodeError, encodeOwnMap, encodeUpload, errorReply } from '@mbrg/protocol';
import type { OwnMap, UploadFile } from '@mbrg/protocol';
import { checkPackage, decodeIdPng, type MapData, type PresentationData } from '@mbrg/shared';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { curationJson, loadCurationText, type ImportState } from '../src/core/import-curation';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults, PreparedMap } from '../src/core/import-messages';
import { addFaction, prepareErrors, prepareState, renameFaction } from '../src/core/import-prepare';
import { emptyImportState } from '../src/core/import-curation';
import { abbreviateName } from '../src/core/label-abbreviate';
import { isSubordinateTerritory } from '../src/core/label-context';
import { labelTexts } from '../src/core/label-input';
import { allCandidateTexts } from '../src/core/label-readable';
import { libraryRegionRequest, libraryRequest, type LibraryMap, type LibraryRegion, type LibraryZone } from '../src/core/map-library';
import { mapReadout } from '../src/core/map-readout';
import { createPlayNet, type FetchLike } from '../src/ui/live-net';

// Spec 052 FR-989 (web): a library zone may name its faction shortly. Only the labels on the map change; a map without the
// field is as before; a bad value never stops a map; a rename drops it; an older server still takes the upload.

const HRE = 'Sacro Imperio Romano Germánico';
const BYZ = 'Imperio bizantino';
const ROSTOV = 'Principado de Rostov-Súzdal';

const square = (west: number): LibraryZone['polygons'] => [
  { outer: [[west, 40], [west + 5, 40], [west + 5, 45], [west, 45], [west, 40]], holes: [] },
];

const zone = (key: string, name: string, west: number, shortName?: string): LibraryZone => ({
  key,
  name,
  ...(shortName === undefined ? {} : { shortName }),
  polygons: square(west),
});

const libraryMap = (shorts: readonly (string | undefined)[] = []): LibraryMap => ({
  id: 'ZZ',
  name: 'Ejemplo',
  zones: [zone('hre', HRE, 0, shorts[0]), zone('byz', BYZ, 5, shorts[1]), zone('ros', ROSTOV, 10, shorts[2])],
  exclude: [],
  regions: [],
  params: { side: 128, margin: 0.02, minPieceSize: 4, projection: 'laea', tiling: false },
  insets: [],
});

type ConvertRequest = Extract<JobRequest, { job: 'convert' }>;

async function convert(request: ConvertRequest): Promise<Readonly<Record<'map.json' | 'presentation.json' | 'ids.png', Uint8Array>>> {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined || !done.ok) throw new Error(JSON.stringify(done));
  return done.package.files;
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const curationFactions = (request: ConvertRequest): { name: string; shortName?: string }[] =>
  (JSON.parse(request.curation) as { factions: { name: string; shortName?: string }[] }).factions;

describe('spec 052 FR-989 from the library to the package', () => {
  const plain = libraryRequest(libraryMap(), { name: 'Ejemplo', grouping: 'zones' });
  const named = libraryRequest(libraryMap(['Sacro Imperio', 'Bizancio', 'Súzdal']), { name: 'Ejemplo', grouping: 'zones' });

  it('FR-989 the request writes the short name of each zone that has one, and nothing without', () => {
    expect(curationFactions(named).map((f) => f.shortName)).toStrictEqual(['Sacro Imperio', 'Bizancio', 'Súzdal']);
    expect(curationFactions(plain).some((f) => Object.hasOwn(f, 'shortName'))).toBe(false);
  });

  it('FR-989 map.json and ids.png (what decides the rounds) are the same bytes; only the presentation gains the field', async () => {
    const before = await convert(plain);
    const after = await convert(named);
    for (const file of ['map.json', 'ids.png'] as const) expect(Buffer.from(after[file]).equals(Buffer.from(before[file])), file).toBe(true);
    const old = JSON.parse(text(before['presentation.json'])) as PresentationData;
    expect(old.factions.every((f) => Object.keys(f).join() === 'id,name,color')).toBe(true);
    const next = JSON.parse(text(after['presentation.json'])) as PresentationData;
    expect(next.factions.map((f) => f.shortName).sort()).toStrictEqual(['Bizancio', 'Sacro Imperio', 'Súzdal']);
    const stripped = { ...next, factions: next.factions.map(({ shortName: _, ...rest }) => rest) };
    expect(`${JSON.stringify(stripped, null, 2)}\n`).toBe(text(before['presentation.json']));
    const image = await decodeIdPng(after['ids.png'], (zlib, max) => Promise.resolve(inflateSync(zlib, { maxOutputLength: max })));
    if (!image.ok) throw new Error('ids.png');
    expect(checkPackage(JSON.parse(text(after['map.json'])), next, image.value.width, image.value.height, image.value.values)).toStrictEqual([]);
  }, 30_000);

  it('FR-989 library data that cannot be drawn is left out of that faction, so the upload is never refused over it', () => {
    const request = libraryRequest(libraryMap(['Bizancio', ' con espacios', 'Súzdal']), { name: 'Ejemplo', grouping: 'zones' });
    // "Bizancio" is fine here (no other faction is called that); the padded one is not a name.
    expect(curationFactions(request).map((f) => f.shortName).sort()).toStrictEqual(['Bizancio', 'Súzdal', undefined].sort());
    const clash = libraryRequest(libraryMap(['Kiev', 'Kiev', HRE]), { name: 'Ejemplo', grouping: 'zones' });
    expect(curationFactions(clash).some((f) => Object.hasOwn(f, 'shortName'))).toBe(false);
  });

  it('FR-989 a region in provinces mode keeps the short names of its zones', () => {
    const params = libraryMap().params;
    const plan = { params, insets: [], exclude: [], omit: [], leftOut: [] };
    const region: LibraryRegion = {
      id: 'ejemplo',
      name: 'Ejemplo',
      continent: 'Europa',
      countries: [{ id: 'ZZ', name: 'Zeta' }],
      parts: [],
      zones: libraryMap(['Sacro Imperio']).zones.map((z) => ({ ...z, country: 'ZZ' })),
      modes: { countries: plan, provinces: plan },
    };
    const request = libraryRegionRequest([region], 'ejemplo', { name: 'Ejemplo', mode: 'provinces' });
    expect(curationFactions(request).map((f) => f.shortName).filter((s) => s !== undefined)).toStrictEqual(['Sacro Imperio']);
  });
});

const map: MapData = {
  territories: [
    { id: 1, owner: 1, neighbors: [2] },
    { id: 2, owner: 2, neighbors: [1, 3] },
    { id: 3, owner: 3, neighbors: [2] },
  ],
} as unknown as MapData;
const factionIndex = new Map([[1, 1], [2, 2], [3, 3]]);
const data = (shorts: readonly unknown[] = []): PresentationData =>
  ({
    factions: [HRE, BYZ, ROSTOV].map((name, i) => ({ id: i + 1, name, ...(shorts[i] === undefined ? {} : { shortName: shorts[i] }) })),
    // Territory 1 is named after its faction, 2 is not, 3 is a homeland too.
    territories: [{ id: 1, name: HRE }, { id: 2, name: 'Tracia' }, { id: 3, name: ROSTOV }],
  }) as PresentationData;

describe('spec 052 FR-989 the labels on the map', () => {
  it('FR-989 a map without the field draws the same texts as before', () => {
    const texts = labelTexts(map, data(), factionIndex);
    expect(texts.territories).toStrictEqual([undefined, HRE, 'Tracia', ROSTOV]);
    expect([...texts.factions.values()]).toStrictEqual([HRE, BYZ, ROSTOV]);
  });

  it('FR-989 the faction and the territory named after it draw the short name, and stay a homeland', () => {
    const texts = labelTexts(map, data(['Sacro Imperio', 'Bizancio', 'Súzdal']), factionIndex);
    expect(texts.territories).toStrictEqual([undefined, 'Sacro Imperio', 'Tracia', 'Súzdal']);
    expect([...texts.factions.values()]).toStrictEqual(['Sacro Imperio', 'Bizancio', 'Súzdal']);
    const table = [0, 1, 2, 3];
    expect([1, 2, 3].map((entry) => isSubordinateTerritory(entry, table, texts))).toStrictEqual([false, true, false]);
  });

  it('FR-989 the abbreviation ladder starts from the short name', () => {
    const texts = labelTexts(map, data(['Sacro Imperio']), factionIndex);
    const candidates = allCandidateTexts([texts.factions.get(1)!]);
    expect(candidates).toStrictEqual(abbreviateName('Sacro Imperio'));
    expect(candidates).not.toContain(HRE);
  });

  it('FR-989 an invalid or repeated value draws the full name, and the package still loads', () => {
    for (const shorts of [['', 'Bizancio '], [5, null], ['Kiev', 'Kiev'], [BYZ]]) {
      const texts = labelTexts(map, data(shorts), factionIndex);
      expect([...texts.factions.values()], JSON.stringify(shorts)).toStrictEqual([HRE, BYZ, ROSTOV]);
    }
  });

  it('FR-989 the hover readout (like every list and text) keeps the full name', () => {
    const index = { width: 1, height: 1, cells: [1], ids: [0, 1], fills: ['background', 'land'] } as unknown as Parameters<typeof mapReadout>[0];
    expect(mapReadout(index, new Map([[1, 1]]), data(['Sacro Imperio']), { x: 0, y: 0 })).toStrictEqual({ territory: HRE, faction: HRE });
  });
});

describe('spec 052 FR-989 edits in the importer', () => {
  const state = (): ImportState => ({
    ...emptyImportState('p.geojson', 'Mapa'),
    columns: { key: 'key', name: ['name'] },
    factions: [
      { key: 'a', name: HRE, shortName: 'Sacro Imperio', color: '#111111' },
      { key: 'b', name: BYZ, shortName: 'Bizancio', color: '#222222' },
    ],
  });
  const shorts = (s: ImportState): (string | undefined)[] => s.factions.map((f) => f.shortName);

  it('FR-989 a rename by hand removes the short name of that faction only; the same name keeps it', () => {
    expect(shorts(renameFaction(state(), 'a', 'Austria'))).toStrictEqual([undefined, 'Bizancio']);
    expect(shorts(renameFaction(state(), 'a', HRE))).toStrictEqual(['Sacro Imperio', 'Bizancio']);
    expect(renameFaction(state(), 'a', 'Austria').factions[0]).toStrictEqual({ key: 'a', name: 'Austria', color: '#111111' });
  });

  it('FR-989 a name the user writes wins over another faction short name equal to it', () => {
    expect(shorts(renameFaction(state(), 'a', 'Bizancio'))).toStrictEqual([undefined, undefined]);
    expect(shorts(addFaction(state(), 'Bizancio').state)).toStrictEqual(['Sacro Imperio', undefined, undefined]);
    expect(shorts(renameFaction(state(), 'nueva', 'Bizancio'))).toStrictEqual(['Sacro Imperio', undefined, undefined]);
  });

  it('FR-989 preparing and a saved curation file keep it; after a rename the file has none', () => {
    const prepared = { territories: [], factions: [], errors: [] } as unknown as PreparedMap;
    expect(shorts(prepareState(state(), prepared))).toStrictEqual(['Sacro Imperio', 'Bizancio']);
    const load = (s: ImportState): ImportState => {
      const read = loadCurationText(curationJson(s));
      if (!read.ok) throw new Error(JSON.stringify(read));
      return read.value;
    };
    expect(shorts(load(state()))).toStrictEqual(['Sacro Imperio', 'Bizancio']);
    expect(shorts(load(renameFaction(state(), 'b', 'Romania')))).toStrictEqual(['Sacro Imperio', undefined]);
    expect(curationJson(renameFaction(state(), 'b', 'Romania'))).not.toContain('Bizancio');
  });

  it('FR-989 a short name a loaded file repeats stops the conversion, and a rename clears it', () => {
    const prepared = { territories: [], factions: [], errors: [] } as unknown as PreparedMap;
    const clash: ImportState = { ...state(), factions: [{ key: 'a', name: HRE, shortName: BYZ }, { key: 'b', name: BYZ }] };
    const invalid = (s: ImportState): unknown[] => prepareErrors(s, prepared).filter((e) => e.kind === 'invalid-name');
    expect(invalid(clash)).toStrictEqual([{ kind: 'invalid-name', path: 'factions[0].shortName' }]);
    expect(invalid(renameFaction(clash, 'a', 'Austria'))).toStrictEqual([]);
  });
});

describe('spec 052 FR-989 an upload to a server that predates the field', () => {
  const BASE = 'https://mbrg.test/api';
  const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
  const filesWith = (shortName: string | undefined, source?: string): UploadFile[] => {
    const faction = { id: 1, name: HRE, ...(shortName === undefined ? {} : { shortName }), color: '#111111' };
    const presentation = { factions: [faction], territories: [], ...(source === undefined ? {} : { source }) };
    return [
      { name: 'map.json', bytes: bytes('{}') },
      { name: 'ids.png', bytes: Uint8Array.from([1, 2, 3]) },
      { name: 'presentation.json', bytes: bytes(`${JSON.stringify(presentation, null, 2)}\n`) },
    ];
  };
  const MAP: OwnMap = { id: `u-${'a'.repeat(26)}`, name: 'Mi mapa', version: 1, digest: 'a'.repeat(64), territories: 2, factions: 2, bytes: 10, flags: false, updatedAt: 1 };
  const reply = (body: string, status: number): Response => new Response(body, { status, headers: { 'content-type': 'application/json' } });
  const unknown = (): Response => reply(encodeError(errorReply('invalid-package', ['presentation-unknown-field'])), 422);
  const stored = (): Response => reply(encodeOwnMap(MAP), 201);
  const frame = (files: UploadFile[]): string => Buffer.from(encodeUpload('Mi mapa', files)).toString('base64');

  async function upload(files: UploadFile[], answers: Response[]) {
    const sent: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      sent.push(Buffer.from(init?.body as Uint8Array).toString('base64'));
      return answers.shift()!;
    };
    const result = await createPlayNet({ base: BASE, fetch }).uploadOwnMap('Mi mapa', files);
    return { result, sent };
  }

  it('FR-989 a new server gets it once, as built', async () => {
    const { result, sent } = await upload(filesWith('Sacro Imperio', 'cliopatria'), [stored()]);
    expect(result).toStrictEqual({ ok: true, value: MAP });
    expect(sent).toStrictEqual([frame(filesWith('Sacro Imperio', 'cliopatria'))]);
  });

  it('FR-989 a server that knows the source gets it again without the short names, with the credit', async () => {
    for (const source of ['cliopatria', 'natural-earth', undefined]) {
      const { result, sent } = await upload(filesWith('Sacro Imperio', source), [unknown(), stored()]);
      expect(result, source).toStrictEqual({ ok: true, value: MAP });
      expect(sent).toStrictEqual([frame(filesWith('Sacro Imperio', source)), frame(filesWith(undefined, source))]);
    }
  });

  it('FR-989 a server that predates both gets a public-domain map without either, one field at a time', async () => {
    const { result, sent } = await upload(filesWith('Sacro Imperio', 'natural-earth'), [unknown(), unknown(), stored()]);
    expect(result).toStrictEqual({ ok: true, value: MAP });
    expect(sent).toStrictEqual([
      frame(filesWith('Sacro Imperio', 'natural-earth')),
      frame(filesWith(undefined, 'natural-earth')),
      frame(filesWith(undefined)),
    ]);
  });

  it('FR-989 a CC BY map never loses its credit: the refusal stands', async () => {
    for (const short of ['Sacro Imperio', undefined]) {
      const { result, sent } = await upload(filesWith(short, 'cliopatria'), [unknown(), unknown(), unknown()]);
      expect(result).toMatchObject({ ok: false, outcome: 'invalid-package', items: ['presentation-unknown-field'] });
      expect(sent).toStrictEqual(short === undefined ? [frame(filesWith(undefined, 'cliopatria'))] : [frame(filesWith(short, 'cliopatria')), frame(filesWith(undefined, 'cliopatria'))]);
    }
  });

  it('FR-989 no other refusal is sent again: nothing can be stored twice', async () => {
    const refused = reply(encodeError(errorReply('invalid-package', ['duplicate-short-name'])), 422);
    const { result, sent } = await upload(filesWith('Sacro Imperio', 'natural-earth'), [refused]);
    expect(result).toMatchObject({ ok: false, items: ['duplicate-short-name'] });
    expect(sent).toHaveLength(1);
  });
});
