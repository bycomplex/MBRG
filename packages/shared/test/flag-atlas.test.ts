import { describe, expect, it } from 'vitest';
import { FLAG_ATLAS_MAX_BYTES, checkFlagAtlasHeader, isFlagsDescriptor } from '../src/index';
import type { FlagsDescriptor } from '../src/index';

const desc = (over: Partial<FlagsDescriptor> = {}): FlagsDescriptor => ({
  file: 'flags.png',
  width: 64,
  height: 42,
  columns: 4,
  count: 6, // 4 columns, 2 rows: 256 x 84
  sha256: 'a'.repeat(64),
  ...over,
});

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const le24 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

/** Signature + IHDR chunk of a PNG (24 + 5 + 4 bytes), nothing after it. */
function pngHead(width: number, height: number): number[] {
  return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii('IHDR'), ...be32(width), ...be32(height), 8, 6, 0, 0, 0, 0, 0, 0, 0];
}

/** A RIFF/WEBP container whose single chunk is `fourcc` with `payload`; the RIFF size is consistent. */
function webp(fourcc: string, payload: number[], riffSize?: number): number[] {
  const chunk = [...ascii(fourcc), ...le32(payload.length), ...payload];
  const body = [...ascii('WEBP'), ...chunk];
  return [...ascii('RIFF'), ...le32(riffSize ?? body.length), ...body];
}

const vp8 = (w: number, h: number, scaleBits = 0): number[] =>
  webp('VP8 ', [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, w & 255, ((w >> 8) & 0x3f) | (scaleBits << 6), h & 255, ((h >> 8) & 0x3f) | (scaleBits << 6), 0, 0]);

const vp8l = (w: number, h: number): number[] => {
  const bits = (w - 1) | ((h - 1) << 14); // alpha and version bits left 0
  return webp('VP8L', [0x2f, ...le32(bits >>> 0)]);
};

const vp8x = (w: number, h: number): number[] => webp('VP8X', [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

const u8 = (bytes: number[]): Uint8Array => Uint8Array.from(bytes);
const web = desc({ file: 'flags.webp' });

describe('FR-907 PNG atlas header', () => {
  it('FR-907 accepts a PNG whose IHDR matches columns * width by ceil(count / columns) * height', () => {
    const r = checkFlagAtlasHeader(u8(pngHead(256, 84)), desc());
    expect(r).toStrictEqual({ ok: true, value: { width: 256, height: 84 } });
  });

  it('FR-907 the row count is the ceiling: 5 cells in 4 columns need 2 rows', () => {
    expect(checkFlagAtlasHeader(u8(pngHead(256, 84)), desc({ count: 5 })).ok).toBe(true);
    expect(checkFlagAtlasHeader(u8(pngHead(256, 42)), desc({ count: 5 })).ok).toBe(false);
  });

  it.each([
    ['width', pngHead(255, 84)],
    ['width over', pngHead(257, 84)],
    ['height', pngHead(256, 83)],
    ['height over', pngHead(256, 85)],
    ['swapped', pngHead(84, 256)],
  ])('FR-907 a PNG with a wrong %s is atlas-bad-dimensions', (_label, bytes) => {
    const r = checkFlagAtlasHeader(u8(bytes), desc());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toStrictEqual([{ kind: 'atlas-bad-dimensions', expected: { width: 256, height: 84 } }]);
  });

  it('FR-907 a PNG is refused when the descriptor says webp, and the reverse', () => {
    expect(checkFlagAtlasHeader(u8(pngHead(256, 84)), web)).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
    expect(checkFlagAtlasHeader(u8(vp8l(256, 84)), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
  });

  it.each([
    ['one byte of the signature changed', (() => { const b = pngHead(256, 84); b[1] = 0x51; return b; })()],
    ['the last signature byte changed', (() => { const b = pngHead(256, 84); b[7] = 0x0b; return b; })()],
    ['IHDR renamed', (() => { const b = pngHead(256, 84); b[12] = 0x58; return b; })()],
    ['IHDR length not 13', (() => { const b = pngHead(256, 84); b[11] = 12; return b; })()],
  ])('FR-907 %s is atlas-bad-type', (_label, bytes) => {
    expect(checkFlagAtlasHeader(u8(bytes), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
  });

  it('FR-907 a PNG cut inside the IHDR is atlas-truncated, one byte short and empty', () => {
    const head = pngHead(256, 84).slice(0, 24);
    expect(checkFlagAtlasHeader(u8(head), desc())).toStrictEqual({ ok: true, value: { width: 256, height: 84 } });
    expect(checkFlagAtlasHeader(u8(head.slice(0, 23)), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-truncated' }] });
    expect(checkFlagAtlasHeader(u8(head.slice(0, 9)), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-truncated' }] });
  });

  it('FR-907 an empty buffer is atlas-truncated, whichever file name', () => {
    expect(checkFlagAtlasHeader(u8([]), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-truncated' }] });
    expect(checkFlagAtlasHeader(u8([]), web)).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-truncated' }] });
  });

  it('FR-907 a short buffer that already has a wrong signature is atlas-bad-type, not truncated', () => {
    expect(checkFlagAtlasHeader(u8(ascii('<svg')), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
  });
});

describe('FR-907 SVG and other media are refused', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="84"></svg>`;
  it.each([
    ['svg', ascii(svg)],
    ['svg with a bom', [0xef, 0xbb, 0xbf, ...ascii(svg)]],
    ['xml prolog', ascii(`<?xml version="1.0"?>${svg}`)],
    ['html', ascii('<!DOCTYPE html><html></html>')],
    ['gif', [...ascii('GIF89a'), 0, 1, 0, 1]],
    ['jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]],
    ['zip', [0x50, 0x4b, 0x03, 0x04, ...new Array(30).fill(0)]],
  ])('FR-907 %s under either file name is atlas-bad-type', (_label, bytes) => {
    expect(checkFlagAtlasHeader(u8(bytes), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
    expect(checkFlagAtlasHeader(u8(bytes), web)).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
  });

  it('FR-907 NFR-266 an SVG that starts with the PNG signature bytes is still read as a PNG header only (never as SVG)', () => {
    const r = checkFlagAtlasHeader(u8([...pngHead(256, 84), ...ascii(svg)]), desc());
    expect(r.ok).toBe(true);
  });
});

describe('FR-907 size limit', () => {
  it('FR-907 the limit is 2,097,152 bytes', () => {
    expect(FLAG_ATLAS_MAX_BYTES).toBe(2_097_152);
  });

  it('FR-907 exactly 2 MiB passes, one byte more is atlas-too-large', () => {
    const head = pngHead(256, 84);
    const exact = new Uint8Array(FLAG_ATLAS_MAX_BYTES);
    exact.set(head);
    expect(checkFlagAtlasHeader(exact, desc()).ok).toBe(true);
    const over = new Uint8Array(FLAG_ATLAS_MAX_BYTES + 1);
    over.set(head);
    expect(checkFlagAtlasHeader(over, desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-too-large' }] });
  });

  it('FR-907 the size is judged before the type: an oversized buffer of any content is atlas-too-large', () => {
    expect(checkFlagAtlasHeader(new Uint8Array(FLAG_ATLAS_MAX_BYTES + 1), desc())).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-too-large' }] });
    expect(checkFlagAtlasHeader(new Uint8Array(FLAG_ATLAS_MAX_BYTES + 1), web)).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-too-large' }] });
  });
});

describe('FR-907 WebP atlas header', () => {
  it.each([
    ['VP8 lossy', vp8(256, 84)],
    ['VP8L lossless', vp8l(256, 84)],
    ['VP8X extended', vp8x(256, 84)],
  ])('FR-907 accepts a %s header with the exact dimensions', (_label, bytes) => {
    expect(checkFlagAtlasHeader(u8(bytes), web)).toStrictEqual({ ok: true, value: { width: 256, height: 84 } });
  });

  it('FR-907 reads the 14-bit sizes of VP8 and VP8L and the 24-bit canvas of VP8X in full', () => {
    // 4,000 x 100: needs the bits above the low byte (and VP8's two scale bits ignored).
    const big = desc({ file: 'flags.webp', width: 125, height: 100, columns: 32, count: 32 });
    for (const scale of [1, 3]) expect(checkFlagAtlasHeader(u8(vp8(4000, 100, scale)), big).ok).toBe(true);
    expect(checkFlagAtlasHeader(u8(vp8(4000, 100, 2)), big)).toStrictEqual({ ok: true, value: { width: 4000, height: 100 } });
    expect(checkFlagAtlasHeader(u8(vp8l(4000, 100)), big)).toStrictEqual({ ok: true, value: { width: 4000, height: 100 } });
    expect(checkFlagAtlasHeader(u8(vp8x(4000, 100)), big)).toStrictEqual({ ok: true, value: { width: 4000, height: 100 } });
    const tall = desc({ file: 'flags.webp', width: 16, height: 96, columns: 1, count: 40 });
    expect(checkFlagAtlasHeader(u8(vp8l(16, 3840)), tall).ok).toBe(true);
    expect(checkFlagAtlasHeader(u8(vp8x(16, 3840)), tall).ok).toBe(true);
    expect(checkFlagAtlasHeader(u8(vp8(16, 3840)), tall).ok).toBe(true);
  });

  it.each([
    ['VP8 width', vp8(255, 84)],
    ['VP8 height', vp8(256, 85)],
    ['VP8L width', vp8l(257, 84)],
    ['VP8L height', vp8l(256, 83)],
    ['VP8X width', vp8x(255, 84)],
    ['VP8X height', vp8x(256, 85)],
  ])('FR-907 a wrong %s is atlas-bad-dimensions', (_label, bytes) => {
    expect(checkFlagAtlasHeader(u8(bytes), web)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'atlas-bad-dimensions', expected: { width: 256, height: 84 } }],
    });
  });

  it.each([
    ['RIFF renamed', (() => { const b = vp8l(256, 84); b[0] = 0x58; return b; })()],
    ['WEBP renamed', (() => { const b = vp8l(256, 84); b[8] = 0x58; return b; })()],
    ['unknown first chunk', webp('ANIM', [0, 0, 0, 0, 0, 0])],
    ['VP8 start code wrong', (() => { const b = vp8(256, 84); b[23] = 0; return b; })()],
    ['VP8L signature wrong', (() => { const b = vp8l(256, 84); b[20] = 0x2e; return b; })()],
  ])('FR-907 %s is atlas-bad-type', (_label, bytes) => {
    expect(checkFlagAtlasHeader(u8(bytes), web)).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-bad-type' }] });
  });

  it('FR-907 the first chunk is the only one read: an image chunk after a VP8X is not consulted', () => {
    const r = checkFlagAtlasHeader(u8([...vp8x(256, 84), ...vp8(1, 1)]), web);
    expect(r.ok).toBe(true);
  });

  it.each([
    ['empty after RIFF', ascii('RIFF').concat(le32(4), ascii('WEBP'))],
    ['VP8 cut one byte before the height', vp8(256, 84).slice(0, 29)],
    ['VP8L cut one byte before the size', vp8l(256, 84).slice(0, 24)],
    ['VP8X cut one byte before the height', vp8x(256, 84).slice(0, 29)],
    ['first chunk header cut, RIFF size consistent', webp('VP8L', []).slice(0, 19).map((v, i) => (i === 4 ? 11 : v))],
    ['VP8 frame cut before the height, RIFF size consistent', webp('VP8 ', [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, 0, 1, 84])],
    ['VP8L chunk with an empty payload (20 bytes), RIFF size consistent', webp('VP8L', [])],
    ['VP8L cut before the size, RIFF size consistent', webp('VP8L', [0x2f, 0, 0, 0])],
    ['RIFF size claims more than present', webp('VP8L', [0x2f, ...le32(255 | (83 << 14))], 1000)],
  ])('FR-907 %s is atlas-truncated', (_label, bytes) => {
    expect(checkFlagAtlasHeader(u8(bytes), web)).toStrictEqual({ ok: false, errors: [{ kind: 'atlas-truncated' }] });
  });

  it('FR-907 a header complete to its last byte passes, a RIFF size smaller than the file is tolerated', () => {
    expect(checkFlagAtlasHeader(u8(vp8l(256, 84)), web).ok).toBe(true);
    expect(checkFlagAtlasHeader(u8([...vp8l(256, 84), 0, 0, 0, 0]), web).ok).toBe(true);
  });
});

describe('FR-907 NFR-261 the check is a pure function of its inputs', () => {
  it('NFR-261 does not read past the bytes it is given and does not mutate them', () => {
    const bytes = u8(pngHead(256, 84));
    const before = [...bytes];
    checkFlagAtlasHeader(bytes, desc());
    expect([...bytes]).toStrictEqual(before);
  });

  it('NFR-261 reads a view with a non-zero offset into its buffer', () => {
    const raw = new Uint8Array(100);
    raw.set(pngHead(256, 84), 17);
    expect(checkFlagAtlasHeader(raw.subarray(17, 17 + 33), desc())).toStrictEqual({ ok: true, value: { width: 256, height: 84 } });
  });
});

describe('FR-906 isFlagsDescriptor', () => {
  it('FR-906 accepts a valid descriptor and refuses non-objects, lists, extra and missing members', () => {
    expect(isFlagsDescriptor(desc())).toBe(true);
    for (const v of [null, undefined, 3, 'flags.png', [], [desc()], { ...desc(), extra: 1 }, { ...desc(), count: 0 }, { ...desc(), file: 'flags.svg' }]) {
      expect(isFlagsDescriptor(v)).toBe(false);
    }
    const missing: Record<string, unknown> = { ...desc() };
    delete missing.height;
    expect(isFlagsDescriptor(missing)).toBe(false);
  });
});
