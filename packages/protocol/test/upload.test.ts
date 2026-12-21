import { describe, expect, it } from 'vitest';
import {
  UPLOAD_FILE_NAMES,
  UPLOAD_FRAME_ITEMS,
  UPLOAD_HEADER_MAX,
  UPLOAD_MAGIC,
  UPLOAD_PREFIX_LENGTH,
  encodeUpload,
  isUserMapId,
  isUserMapVersionId,
  readUploadHeader,
  readUserMapName,
} from '../src/index';

const bytes = (n: number, fill = 1): Uint8Array => new Uint8Array(n).fill(fill);
const FILES = [
  { name: 'map.json', bytes: bytes(5, 1) },
  { name: 'ids.png', bytes: bytes(7, 2) },
  { name: 'presentation.json', bytes: bytes(3, 3) },
];
const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

/** A hand-made frame: the header text is given as is, so hostile headers can be written. */
function frame(header: string, body: Uint8Array, magic = UPLOAD_MAGIC, length = header.length): Uint8Array {
  const out = new Uint8Array(UPLOAD_PREFIX_LENGTH + header.length + body.length);
  out.set(ascii(magic), 0);
  new DataView(out.buffer).setUint32(8, length, false);
  out.set(ascii(header), UPLOAD_PREFIX_LENGTH);
  out.set(body, UPLOAD_PREFIX_LENGTH + header.length);
  return out;
}
const read = (b: Uint8Array) => readUploadHeader(b, b.length);
const refusal = (b: Uint8Array): string | undefined => {
  const r = read(b);
  return r.ok ? undefined : r.kind === 'refused' ? r.item : r.kind;
};
const headerOf = (files: unknown[], name = 'Mapa'): string => JSON.stringify({ name, files });
const entry = (name: string, size: number): { name: string; size: number } => ({ name, size });
const GOOD = [entry('map.json', 5), entry('ids.png', 7), entry('presentation.json', 3)];

describe('spec 052 upload frame', () => {
  it('FR-963 a frame round trips: name, files, sizes and offsets', () => {
    const body = encodeUpload('España 1815', FILES);
    const r = read(body);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.name).toBe('España 1815');
    expect(r.files.map((f) => [f.name, f.size])).toStrictEqual([['map.json', 5], ['ids.png', 7], ['presentation.json', 3]]);
    for (const f of r.files) expect(Array.from(body.subarray(f.offset, f.offset + f.size))).toStrictEqual(Array.from(FILES.find((x) => x.name === f.name)!.bytes));
    expect(r.bodyOffset + 15).toBe(body.length);
  });

  it('FR-963 a decomposed (NFD) name is sent and read composed (NFC)', () => {
    const composed = 'Espa\u00f1a';
    const typed = 'Espan\u0303a';
    const sent = read(encodeUpload(typed, FILES));
    expect(sent.ok && sent.name).toBe(composed);
    // A client that does not compose: the reader must not hand the raw form on.
    const header = '{"name":"Espan\\u0303a","files":[{"name":"map.json","size":5},{"name":"ids.png","size":7},{"name":"presentation.json","size":3}]}';
    const raw = read(frame(header, new Uint8Array(15)));
    expect(raw.ok && raw.name).toBe(composed);
  });

  it('FR-963 the header is plain ASCII whatever the name, and the optional files are accepted', () => {
    const body = encodeUpload('Ñandú 日本', [...FILES, { name: 'flags.png', bytes: bytes(4) }, { name: 'provenance.json', bytes: bytes(2) }]);
    expect(Array.from(body.subarray(UPLOAD_PREFIX_LENGTH, UPLOAD_PREFIX_LENGTH + 40)).every((c) => c >= 0x20 && c < 0x7f)).toBe(true);
    const r = read(body);
    expect(r.ok && r.name).toBe('Ñandú 日本');
    expect(r.ok && r.files.map((f) => f.name)).toStrictEqual(['map.json', 'ids.png', 'presentation.json', 'flags.png', 'provenance.json']);
  });

  it('FR-963 a prefix is "need more" until the whole header is there, never a refusal', () => {
    const body = encodeUpload('Mapa', FILES);
    const first = readUploadHeader(body.subarray(0, 5), body.length);
    expect(first).toStrictEqual({ ok: false, kind: 'need-more', length: UPLOAD_PREFIX_LENGTH });
    const second = readUploadHeader(body.subarray(0, UPLOAD_PREFIX_LENGTH), body.length);
    expect(second.ok === false && second.kind === 'need-more' && second.length > UPLOAD_PREFIX_LENGTH).toBe(true);
    const whole = readUploadHeader(body, body.length);
    expect(whole.ok).toBe(true);
  });

  const hostile: Array<[string, Uint8Array, string]> = [
    ['another magic', frame(headerOf(GOOD), bytes(15), 'MBRGMAP2'), 'bad-magic'],
    ['header length 0', frame('', bytes(15), UPLOAD_MAGIC, 0), 'bad-header-length'],
    ['header length past the limit', frame(headerOf(GOOD), bytes(15), UPLOAD_MAGIC, UPLOAD_HEADER_MAX + 1), 'bad-header-length'],
    ['header length past the body', frame(headerOf(GOOD), bytes(15), UPLOAD_MAGIC, 9999 % UPLOAD_HEADER_MAX), 'size-mismatch'],
    ['not JSON', frame('{nope', bytes(15)), 'bad-header'],
    ['JSON array', frame('[]', bytes(15)), 'bad-header'],
    ['extra member', frame(JSON.stringify({ name: 'M', files: GOOD, extra: 1 }), bytes(15)), 'bad-header'],
    ['members in another order', frame(JSON.stringify({ files: GOOD, name: 'M' }), bytes(15)), 'bad-header'],
    ['file entry with an extra member', frame(headerOf([{ ...GOOD[0], path: 'x' }, GOOD[1], GOOD[2]]), bytes(15)), 'bad-header'],
    ['files is not a list', frame(JSON.stringify({ name: 'M', files: 'map.json' }), bytes(15)), 'bad-header'],
    ['control character in the header', frame('{"name":"M\u0001","files":[]}', bytes(15)), 'bad-header'],
    ['name not a string', frame(JSON.stringify({ name: 3, files: GOOD }), bytes(15)), 'bad-map-name'],
    ['empty name', frame(headerOf(GOOD, ''), bytes(15)), 'bad-map-name'],
    ['name with a control character', frame(headerOf(GOOD, 'a\u0007b'), bytes(15)), 'bad-map-name'],
    ['name too long', frame(headerOf(GOOD, 'x'.repeat(61)), bytes(15)), 'bad-map-name'],
    ['repeated file name', frame(headerOf([...GOOD, entry('map.json', 1)]), bytes(16)), 'duplicate-file'],
    ['a path in a name', frame(headerOf([entry('../map.json', 5), GOOD[1], GOOD[2]]), bytes(15)), 'unknown-file'],
    ['a name with a directory', frame(headerOf([entry('maps/map.json', 5), GOOD[1], GOOD[2]]), bytes(15)), 'unknown-file'],
    ['an unknown file', frame(headerOf([...GOOD, entry('extra.bin', 1)]), bytes(16)), 'unknown-file'],
    ['flags.webp', frame(headerOf([...GOOD, entry('flags.webp', 1)]), bytes(16)), 'unsupported-file'],
    ['an SVG', frame(headerOf([...GOOD, entry('flag.svg', 1)]), bytes(16)), 'unsupported-file'],
    ['an upper-case SVG', frame(headerOf([...GOOD, entry('FLAGS.SVG', 1)]), bytes(16)), 'unsupported-file'],
    ['a missing required file', frame(headerOf([GOOD[0], GOOD[1], entry('flags.png', 3)]), bytes(15)), 'missing-file'],
    ['a zero size', frame(headerOf([entry('map.json', 0), GOOD[1], GOOD[2]]), bytes(10)), 'bad-file-size'],
    ['a negative size', frame(headerOf([entry('map.json', -5), GOOD[1], GOOD[2]]), bytes(15)), 'bad-file-size'],
    ['a fractional size', frame(headerOf([entry('map.json', 5.5), GOOD[1], GOOD[2]]), bytes(15)), 'bad-file-size'],
    ['a size that is text', frame(headerOf([{ name: 'map.json', size: '5' }, GOOD[1], GOOD[2]]), bytes(15)), 'bad-file-size'],
    ['sizes above the body', frame(headerOf(GOOD), bytes(14)), 'size-mismatch'],
    ['sizes below the body', frame(headerOf(GOOD), bytes(16)), 'size-mismatch'],
    ['sizes beyond a safe integer', frame(headerOf([entry('map.json', 2 ** 53), entry('ids.png', 2 ** 53), GOOD[2]]), bytes(15)), 'bad-file-size'],
  ];
  it.each(hostile)('FR-963 refuses %s', (_name, body, item) => {
    expect(refusal(body)).toBe(item);
  });

  it('FR-963 every closed item the hostile cases name is in the item list', () => {
    for (const [, , item] of hostile) expect(UPLOAD_FRAME_ITEMS as readonly string[]).toContain(item);
  });

  it('FR-963 the declared content length decides: a body that is a byte longer or shorter is refused', () => {
    const body = encodeUpload('Mapa', FILES);
    expect(readUploadHeader(body, body.length + 1)).toStrictEqual({ ok: false, kind: 'refused', item: 'size-mismatch' });
    expect(readUploadHeader(body, body.length - 1)).toStrictEqual({ ok: false, kind: 'refused', item: 'size-mismatch' });
  });

  it('FR-963 the encoder refuses what the reader would refuse', () => {
    expect(() => encodeUpload('', FILES)).toThrow(RangeError);
    expect(() => encodeUpload('Mapa', [...FILES, FILES[0]!])).toThrow(RangeError);
    expect(() => encodeUpload('Mapa', [...FILES, { name: 'flags.webp', bytes: bytes(1) }])).toThrow(RangeError);
    expect(() => encodeUpload('Mapa', [...FILES, { name: 'a.svg', bytes: bytes(1) }])).toThrow(RangeError);
    expect(() => encodeUpload('Mapa', FILES.slice(1))).toThrow(RangeError);
    expect(() => encodeUpload('Mapa', [{ name: 'map.json', bytes: new Uint8Array(0) }, FILES[1]!, FILES[2]!])).toThrow(RangeError);
  });

  it('FR-963 the allowlist is exactly the three package files, the atlas and the manifest', () => {
    expect([...UPLOAD_FILE_NAMES]).toStrictEqual(['map.json', 'ids.png', 'presentation.json', 'flags.png', 'provenance.json']);
  });
});

describe('spec 052 ids and names', () => {
  it('FR-968 a user map id is u- and 26 characters of a-z 0-9; a version id is v- and the same', () => {
    expect(isUserMapId(`u-${'a1'.repeat(13)}`)).toBe(true);
    for (const bad of ['u-', `u-${'a'.repeat(25)}`, `u-${'a'.repeat(27)}`, `U-${'a'.repeat(26)}`, `u-${'A'.repeat(26)}`, `v-${'a'.repeat(26)}`, `u-${'a'.repeat(25)}-`, `u-${'a'.repeat(26)}\n`, 'dev', 5, null]) {
      expect(isUserMapId(bad), String(bad)).toBe(false);
    }
    expect(isUserMapVersionId(`v-${'z9'.repeat(13)}`)).toBe(true);
    expect(isUserMapVersionId(`u-${'a'.repeat(26)}`)).toBe(false);
  });

  it('FR-958 a map name is trimmed NFC text of 1 to 60 code points with no control or odd separator', () => {
    expect(readUserMapName('Mapa de España')).toBe('Mapa de España');
    expect(readUserMapName("L'Ouest & co.")).toBe("L'Ouest & co.");
    expect(readUserMapName('x'.repeat(60))).toBe('x'.repeat(60));
    expect(readUserMapName('😀'.repeat(60))).toBe('😀'.repeat(60));
    for (const bad of ['', ' a', 'a ', 'a  b', 'x'.repeat(61), '😀'.repeat(61), 'a\nb', 'a\u200bb', 'a\u00a0b', 'a\u2028b', 'e\u0301'.normalize('NFD') + 'x\u0000', 3, undefined]) {
      expect(readUserMapName(bad), JSON.stringify(bad)).toBeUndefined();
    }
    expect(readUserMapName('e\u0301')).toBe('\u00e9');
  });
});
