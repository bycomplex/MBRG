// Flagged map packages for the tests of spec 052 M4: a grid package plus its atlas (RGBA, 64 x 42 cells), the `flags` descriptor
// in the presentation data, and the provenance manifest. Test-only code.
import { readFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import type { UploadFile } from '@mbrg/protocol';
import { decodeRgbaPng } from '@mbrg/shared';
import { SIGNATURE, chunk, concat, ihdr } from '../../../../packages/shared/test/helpers/png-files';
import { sha256Bytes } from '../../src/service/ids';
import { bytesOf, frameOf, gridPackage } from './user-map-kit';
import type { GridPackage } from './user-map-kit';

export const CELL_BYTES = 64 * 42 * 4;
export const ORIGINAL_SHA1 = '0123456789abcdef0123456789abcdef01234567';
export const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';

/** A cell painted with one opaque shade. */
export const cellOf = (shade: number): Uint8Array => Uint8Array.from({ length: CELL_BYTES }, (_, i) => (i % 4 === 3 ? 255 : shade));

export function rgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  return concat([SIGNATURE, ihdr(width, height, 6), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))]);
}

/** The cells side by side, `columns` per row; unused cells stay blank. */
export function atlasOf(cells: readonly Uint8Array[], columns: number): Uint8Array {
  const rows = Math.ceil(cells.length / columns);
  const rgba = new Uint8Array(columns * rows * CELL_BYTES);
  cells.forEach((cell, slot) => {
    for (let y = 0; y < 42; y++) {
      const at = ((Math.floor(slot / columns) * 42 + y) * columns * 64 + (slot % columns) * 64) * 4;
      rgba.set(cell.subarray(y * 256, (y + 1) * 256), at);
    }
  });
  return rgbaPng(columns * 64, rows * 42, rgba);
}

/** The raw cell of a committed flag PNG under `tools/build-map/data/<folder>/<file>`. */
export async function dataCatalogueCell(folder: string, file: string): Promise<Uint8Array> {
  const bytes = new Uint8Array(readFileSync(new URL(`../../../../tools/build-map/data/${folder}/${file}`, import.meta.url)));
  const decoded = await decodeRgbaPng(bytes, async (zlib) => new Uint8Array(inflateSync(zlib)));
  if (!decoded.ok) throw new Error(`${file} does not decode`);
  return decoded.value.data;
}

/** The raw cell of a committed world catalogue flag. */
export const catalogueCell = (key: string): Promise<Uint8Array> => dataCatalogueCell('flags', `${key}.png`);

/** The raw cell of a committed regional catalogue flag. */
export const regionalCatalogueCell = (key: string): Promise<Uint8Array> => dataCatalogueCell('flags-regions', `${key}.png`);

export interface FlagInput {
  readonly cell: Uint8Array;
  /** The provenance entry without `slot` and `cellSha256` (those are filled in; a member given here wins). */
  readonly entry: Record<string, unknown>;
}

export const commonsFlag = (shade: number, title = 'File:Flag_of_X.svg', over: Record<string, unknown> = {}): FlagInput => ({
  cell: cellOf(shade),
  entry: { origin: 'wikimedia-commons', licence: 'PD', sourceUrl: `https://commons.wikimedia.org/wiki/${title}`, sourceSha1: ORIGINAL_SHA1, ...over },
});
export const externalFlag = (shade: number, over: Record<string, unknown> = {}): FlagInput => ({
  cell: cellOf(shade),
  entry: { origin: 'external-url', licence: 'CC0', licenceUrl: CC0_URL, sourceUrl: 'https://flags.example.org/a.png', ...over },
});
export const ownFlag = (shade: number, over: Record<string, unknown> = {}): FlagInput => ({
  cell: cellOf(shade),
  entry: { origin: 'own-work', licence: 'CC0', licenceUrl: CC0_URL, author: 'Ana', ...over },
});

export interface FlaggedOptions {
  readonly base?: GridPackage;
  readonly columns?: number;
  /** Replaces the atlas file (the descriptor keeps the digest of `digestOf`, by default of the file sent). */
  readonly atlas?: Uint8Array;
  readonly digestOf?: Uint8Array;
  readonly descriptor?: Record<string, unknown>;
  /** Replaces the manifest file; null sends none. */
  readonly manifest?: Uint8Array | null;
  readonly omitAtlas?: boolean;
}

export interface FlaggedPackage {
  readonly map: Uint8Array;
  readonly ids: Uint8Array;
  readonly presentation: Uint8Array;
  readonly atlas: Uint8Array;
  readonly manifest: Uint8Array;
  readonly sha256: string;
  frame(name?: string): Uint8Array;
}

export function flaggedPackage(flags: readonly FlagInput[], options: FlaggedOptions = {}): FlaggedPackage {
  const base = options.base ?? gridPackage({ cols: 3, rows: 2, cell: 4, factions: Math.max(2, flags.length) });
  const columns = options.columns ?? flags.length;
  const atlas = options.atlas ?? atlasOf(flags.map((f) => f.cell), columns);
  const sha256 = sha256Bytes(options.digestOf ?? atlas);
  const presentation = JSON.parse(new TextDecoder().decode(base.presentation)) as { factions: Array<Record<string, unknown>>; flags?: unknown };
  flags.forEach((_, slot) => {
    if (presentation.factions[slot] !== undefined) presentation.factions[slot].flag = slot;
  });
  presentation.flags = { file: 'flags.png', width: 64, height: 42, columns, count: flags.length, sha256, ...options.descriptor };
  const presentationBytes = bytesOf(JSON.stringify(presentation));
  const manifest = options.manifest ?? bytesOf(JSON.stringify({ atlasSha256: sha256, flags: flags.map((f, slot) => ({ slot, cellSha256: sha256Bytes(f.cell), ...f.entry })) }));
  const extra: UploadFile[] = [
    ...(options.omitAtlas === true ? [] : [{ name: 'flags.png', bytes: atlas }]),
    ...(options.manifest === null ? [] : [{ name: 'provenance.json', bytes: manifest }]),
  ];
  const core = { map: base.map, ids: base.ids, presentation: presentationBytes };
  return { ...core, atlas, manifest, sha256, frame: (name = 'Flagged') => frameOf(core, name, extra) };
}
