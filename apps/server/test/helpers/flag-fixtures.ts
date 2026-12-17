import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { DEV_DIR } from './digests';

// Spec 050 test fixtures: a valid PNG of any size (no image library: the server must decode nothing), a flagged copy of the
// dev package, and the byte helpers of the tests. Test-only code.

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
};

/** A complete RGBA PNG of `width` x `height`, every pixel `fill` (a byte): signature, IHDR, one IDAT, IEND. */
export function pngOf(width: number, height: number, fill = 0x7f): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 4, fill)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export interface FlagDescriptorFixture {
  file: string;
  width: number;
  height: number;
  columns: number;
  count: number;
  sha256: string;
}

/** The default atlas of the tests: 4 columns of 64 x 42 cells, 6 slots (2 rows): 256 x 84 px. */
export const ATLAS = { width: 64, height: 42, columns: 4, count: 6, pixelWidth: 256, pixelHeight: 84 } as const;

export interface FlaggedPackage {
  readonly folder: string;
  readonly atlas: Buffer;
  readonly descriptor: FlagDescriptorFixture;
}

export interface FlaggedOptions {
  /** The atlas file name on disk and in the descriptor (default `flags.png`). */
  readonly file?: string;
  /** The atlas bytes (default a valid 256 x 84 PNG). */
  readonly atlas?: Buffer;
  /** Members of the descriptor replaced after the digest is computed (for example a wrong sha256). */
  readonly descriptor?: Partial<FlagDescriptorFixture>;
  /** Do not write the atlas file. */
  readonly omitAtlas?: boolean;
}

/**
 * A copy of the dev package in `dir/name` whose presentation.json declares a `flags` descriptor of the given atlas and gives
 * slots to the first two factions. The map.json and ids.png are the dev bytes.
 */
export function writeFlaggedPackage(dir: string, name: string, options: FlaggedOptions = {}): FlaggedPackage {
  const folder = join(dir, name);
  mkdirSync(folder);
  for (const file of ['map.json', 'ids.png']) copyFileSync(join(DEV_DIR, file), join(folder, file));
  const file = options.file ?? 'flags.png';
  const atlas = options.atlas ?? pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight);
  const descriptor: FlagDescriptorFixture = {
    file,
    width: ATLAS.width,
    height: ATLAS.height,
    columns: ATLAS.columns,
    count: ATLAS.count,
    sha256: sha256Hex(atlas),
    ...options.descriptor,
  };
  const presentation = JSON.parse(readFileSync(join(DEV_DIR, 'presentation.json'), 'utf8')) as { factions: Array<Record<string, unknown>>; flags?: unknown };
  presentation.factions[0]!.flag = 0;
  presentation.factions[1]!.flag = 1;
  presentation.flags = descriptor;
  writeFileSync(join(folder, 'presentation.json'), JSON.stringify(presentation));
  if (options.omitAtlas !== true) writeFileSync(join(folder, file.includes('/') || file.includes('..') ? 'flags.png' : file), atlas);
  return { folder, atlas, descriptor };
}

/** A RIFF/WEBP file with a VP8L header of `width` x `height` (the header is all the server reads; the image data is junk). */
export function webpOf(width: number, height: number): Buffer {
  const payload = Buffer.alloc(5 + 8);
  payload[0] = 0x2f;
  payload.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 1);
  const chunk = Buffer.concat([Buffer.from('VP8L', 'ascii'), Buffer.from([payload.length, 0, 0, 0]), payload]);
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), chunk]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF', 'ascii'), size, body]);
}
