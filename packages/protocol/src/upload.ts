// The upload frame of spec 052 (FR-963): one binary body that carries a finished map package. No multipart and no ZIP parser:
//   magic (8 bytes) | header length (4 bytes, big endian) | header (ASCII JSON) | the file bytes, in the listed order.
// The header is `{"name":<map name>,"files":[{"name":<file>,"size":<bytes>},...]}`. Pure: the reader looks only at the bytes it
// is given, so the server can read the first few bytes of a stream, refuse a hostile header, and only then read the rest.

/** The first eight bytes of an upload body. */
export const UPLOAD_MAGIC = 'MBRGMAP1';
/** Magic plus the 4-byte header length: the fixed prefix. */
export const UPLOAD_PREFIX_LENGTH = 12;
/** The longest header, in bytes: it names at most five files and one map name. */
export const UPLOAD_HEADER_MAX = 1024;
/** The longest map name, in code points. */
export const USER_MAP_NAME_MAX = 60;

/** The files an upload may carry, each at most once. `provenance.json` is the spec 051 manifest (flagged maps, M4). */
export const UPLOAD_FILE_NAMES = ['map.json', 'ids.png', 'presentation.json', 'flags.png', 'provenance.json'] as const;
export type UploadFileName = (typeof UPLOAD_FILE_NAMES)[number];
/** The files every package has. */
export const UPLOAD_REQUIRED_FILES = ['map.json', 'ids.png', 'presentation.json'] as const;

/** Why a frame is refused: closed items of an `invalid-package` reply (FR-964), in the order the reader finds them. */
export const UPLOAD_FRAME_ITEMS = [
  'bad-magic',
  'bad-header-length',
  'bad-header',
  'bad-map-name',
  'unknown-file',
  'unsupported-file',
  'duplicate-file',
  'missing-file',
  'bad-file-size',
  'size-mismatch',
] as const;
export type UploadFrameItem = (typeof UPLOAD_FRAME_ITEMS)[number];

/** A user map id: `u-` and 26 characters of `a-z 0-9` (spec 052 plan, "Versions per match"). */
const USER_MAP_ID = /^u-[a-z0-9]{26}$/;

export function isUserMapId(value: unknown): value is string {
  return typeof value === 'string' && USER_MAP_ID.test(value);
}

/** A map version id: `v-` and 26 characters of `a-z 0-9`. */
const USER_MAP_VERSION_ID = /^v-[a-z0-9]{26}$/;

export function isUserMapVersionId(value: unknown): value is string {
  return typeof value === 'string' && USER_MAP_VERSION_ID.test(value);
}

/** A map name as a user types it: trimmed, NFC, 1 to 60 code points, no control, format or separator character but the plain space. */
export function readUserMapName(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 4 * USER_MAP_NAME_MAX) return undefined;
  const name = input.normalize('NFC');
  if (name !== name.trim() || name.includes('  ')) return undefined;
  let count = 0;
  for (const _ of name) {
    count += 1;
    if (count > USER_MAP_NAME_MAX) return undefined;
  }
  if (count === 0 || /[\p{C}\p{Z}]/u.test(name.replace(/ /g, ''))) return undefined;
  return name;
}

export interface UploadFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** `\u` escapes for every character outside printable ASCII, so the header is plain ASCII whatever the name. */
function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * Builds an upload body. Throws RangeError for anything the reader would refuse (so a client cannot send a frame the server
 * will not accept): unknown or repeated file, a missing required file, an empty file, a bad map name, an over-long header.
 */
export function encodeUpload(name: string, files: readonly UploadFile[]): Uint8Array {
  const composed = readUserMapName(name);
  if (composed === undefined) throw new RangeError('not a map name');
  const seen = new Set<string>();
  for (const file of files) {
    if (!(UPLOAD_FILE_NAMES as readonly string[]).includes(file.name)) throw new RangeError('not an upload file name');
    if (seen.has(file.name)) throw new RangeError('file listed twice');
    seen.add(file.name);
    if (file.bytes.length === 0) throw new RangeError('empty file');
  }
  for (const required of UPLOAD_REQUIRED_FILES) if (!seen.has(required)) throw new RangeError('missing required file');
  const header = asciiJson({ name: composed, files: files.map((f) => ({ name: f.name, size: f.bytes.length })) });
  if (header.length > UPLOAD_HEADER_MAX) throw new RangeError('header too long');
  const total = UPLOAD_PREFIX_LENGTH + header.length + files.reduce((n, f) => n + f.bytes.length, 0);
  const out = new Uint8Array(total);
  for (let i = 0; i < UPLOAD_MAGIC.length; i++) out[i] = UPLOAD_MAGIC.charCodeAt(i);
  new DataView(out.buffer).setUint32(UPLOAD_MAGIC.length, header.length, false);
  for (let i = 0; i < header.length; i++) out[UPLOAD_PREFIX_LENGTH + i] = header.charCodeAt(i);
  let at = UPLOAD_PREFIX_LENGTH + header.length;
  for (const file of files) {
    out.set(file.bytes, at);
    at += file.bytes.length;
  }
  return out;
}

export interface UploadEntry {
  readonly name: UploadFileName;
  readonly size: number;
  /** Where the file starts in the body. */
  readonly offset: number;
}

export type UploadHeaderRead =
  | { readonly ok: true; readonly name: string; readonly files: readonly UploadEntry[]; readonly bodyOffset: number }
  /** The bytes given are a prefix of a frame that may still be good: `length` bytes from the start are needed to decide. */
  | { readonly ok: false; readonly kind: 'need-more'; readonly length: number }
  | { readonly ok: false; readonly kind: 'refused'; readonly item: UploadFrameItem };

const refused = (item: UploadFrameItem): UploadHeaderRead => ({ ok: false, kind: 'refused', item });

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Reads the header of an upload body from its first bytes. `bytes` is whatever has arrived (at least the prefix is needed to
 * decide anything; every refusal that needs no more bytes is given at once), `contentLength` is the declared body length.
 * Refuses: another magic, a header length of 0 or past the limit, a header that is not the exact JSON shape, a bad map name,
 * a file outside the allowlist (`flags.webp` and `.svg` names are `unsupported-file`), a repeated or missing required file,
 * a size that is not a whole number above 0, and sizes that do not add up to `contentLength`.
 */
export function readUploadHeader(bytes: Uint8Array, contentLength: number): UploadHeaderRead {
  const known = Math.min(bytes.length, UPLOAD_MAGIC.length);
  for (let i = 0; i < known; i++) if (bytes[i] !== UPLOAD_MAGIC.charCodeAt(i)) return refused('bad-magic');
  if (bytes.length < UPLOAD_PREFIX_LENGTH) return { ok: false, kind: 'need-more', length: UPLOAD_PREFIX_LENGTH };
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(UPLOAD_MAGIC.length, false);
  if (headerLength < 1 || headerLength > UPLOAD_HEADER_MAX) return refused('bad-header-length');
  const bodyOffset = UPLOAD_PREFIX_LENGTH + headerLength;
  if (bodyOffset > contentLength) return refused('size-mismatch');
  if (bytes.length < bodyOffset) return { ok: false, kind: 'need-more', length: bodyOffset };

  let text = '';
  for (let i = UPLOAD_PREFIX_LENGTH; i < bodyOffset; i++) {
    const c = bytes[i] as number;
    if (c < 0x20 || c > 0x7e) return refused('bad-header');
    text += String.fromCharCode(c);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refused('bad-header');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return refused('bad-header');
  const keys = Object.keys(parsed);
  if (keys.length !== 2 || keys[0] !== 'name' || keys[1] !== 'files') return refused('bad-header');
  const { name, files } = parsed as { name: unknown; files: unknown };
  // Every reader of a map name takes only the composed (NFC) form, so that is what leaves here (macOS types NFD).
  const composed = readUserMapName(name);
  if (composed === undefined) return refused('bad-map-name');
  if (!Array.isArray(files) || files.length < UPLOAD_REQUIRED_FILES.length || files.length > UPLOAD_FILE_NAMES.length + 3) return refused('bad-header');

  const entries: UploadEntry[] = [];
  const seen = new Set<string>();
  let offset = bodyOffset;
  let sum = 0;
  for (const item of files as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return refused('bad-header');
    const itemKeys = Object.keys(item);
    if (itemKeys.length !== 2 || itemKeys[0] !== 'name' || itemKeys[1] !== 'size' || !hasOwn(item, 'name') || !hasOwn(item, 'size')) return refused('bad-header');
    const { name: fileName, size } = item as { name: unknown; size: unknown };
    if (typeof fileName !== 'string') return refused('bad-header');
    if (!(UPLOAD_FILE_NAMES as readonly string[]).includes(fileName)) {
      return refused(fileName === 'flags.webp' || fileName.toLowerCase().endsWith('.svg') ? 'unsupported-file' : 'unknown-file');
    }
    if (seen.has(fileName)) return refused('duplicate-file');
    seen.add(fileName);
    if (!isCount(size) || size < 1) return refused('bad-file-size');
    entries.push({ name: fileName as UploadFileName, size, offset });
    offset += size;
    sum += size;
    if (!Number.isSafeInteger(sum)) return refused('bad-file-size');
  }
  for (const required of UPLOAD_REQUIRED_FILES) if (!seen.has(required)) return refused('missing-file');
  if (bodyOffset + sum !== contentLength) return refused('size-mismatch');
  return { ok: true, name: composed, files: entries, bodyOffset };
}
