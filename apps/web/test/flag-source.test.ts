import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { decodeRgbaPng, isCatalogueFlag } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadFlagCatalogue } from '../src/core/flag-catalogue';
import { prepareSvgForImage, svgRootSize } from '../src/core/flag-source-scan';
import { stripeCell } from '../src/core/flag-stripe';
import {
  FLAG_CELL_BYTES,
  FLAG_SOURCE_MAX_BYTES,
  catalogueFlagCell,
  rasteriseFlagSource,
  readFlagSourceFile,
  stripeFlag,
} from '../src/ui/flag-source';
import { sha1Hex } from '../src/ui/web-crypto';

// Spec 052 M4 T4.5 (FR-978, FR-979, NFR-280): browser flag sources, SVG root scan, catalogue cells without canvas,
// SHA-1 over the original bytes, stripe tool and Spanish error mapping.

const sha1 = (bytes: Uint8Array): string => createHash('sha1').update(bytes).digest('hex');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const rgba = (cell: Uint8Array, x: number, y: number): number[] => Array.from(cell.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));

interface FakeState {
  events: string[];
  draws: unknown[][];
  blobs: Blob[];
  urls: string[];
  revoked: string[];
  decodeFails: boolean;
  getImageDataThrows: boolean;
  naturalWidth: number;
  naturalHeight: number;
  cellData: Uint8ClampedArray;
  created: string[];
}

function makeState(): FakeState {
  return {
    events: [],
    draws: [],
    blobs: [],
    urls: [],
    revoked: [],
    decodeFails: false,
    getImageDataThrows: false,
    naturalWidth: 100,
    naturalHeight: 50,
    cellData: new Uint8ClampedArray(FLAG_CELL_BYTES).fill(13),
    created: [],
  };
}

function fakeDocument(state: FakeState): unknown {
  return {
    createElement: (tag: string): unknown => {
      state.created.push(tag);
      state.events.push(`create:${tag}`);
      if (tag === 'img') {
        const img = {
          src: '',
          naturalWidth: state.naturalWidth,
          naturalHeight: state.naturalHeight,
          setAttribute(name: string, value: string): void {
            if (name === 'src') img.src = value;
          },
          decode(): Promise<void> {
            state.events.push('decode');
            return state.decodeFails ? Promise.reject(new Error('decode')) : Promise.resolve();
          },
        };
        return img;
      }
      if (tag === 'canvas') {
        const canvas = {
          width: 0,
          height: 0,
          getContext: (kind: string): unknown =>
            kind !== '2d'
              ? null
              : {
                  clearRect(): void {
                    state.events.push('clearRect');
                  },
                  drawImage(...args: unknown[]): void {
                    state.events.push('drawImage');
                    state.draws.push(args);
                  },
                  getImageData: (_x: number, _y: number, w: number, h: number): unknown => {
                    state.events.push('getImageData');
                    if (state.getImageDataThrows) throw new Error('tainted');
                    return { data: state.cellData, width: w, height: h };
                  },
                },
        };
        return canvas;
      }
      throw new Error(`unexpected element ${tag}`);
    },
  };
}

let state: FakeState;

beforeEach(() => {
  state = makeState();
  vi.stubGlobal('document', fakeDocument(state));
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
    const value = blob as Blob;
    state.blobs.push(value);
    const url = `blob:flag-${state.blobs.length}`;
    state.urls.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    state.revoked.push(url);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const WEBP_BYTES = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]);

describe('FR-979 SVG root-tag size scan (pure)', () => {
  it('reads width and height, viewBox, units, quotes and entities from the root tag', () => {
    const enc = new TextEncoder();
    expect(svgRootSize(enc.encode('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="42"></svg>'))).toStrictEqual({
      ok: true,
      value: { width: 64, height: 42, from: 'attributes' },
    });
    expect(svgRootSize(enc.encode("<svg width='128px' height='84' viewBox='0 0 64 42'/>"))).toStrictEqual({
      ok: true,
      value: { width: 128, height: 84, from: 'attributes' },
    });
    expect(svgRootSize(enc.encode('<svg data-x="a>b" width="&#49;00" height="50"></svg>'))).toStrictEqual({
      ok: true,
      value: { width: 100, height: 50, from: 'attributes' },
    });
    expect(svgRootSize(enc.encode('<?xml version="1.0"?><!-- c --><!DOCTYPE svg PUBLIC "a>b"><svg viewBox="0,0,24,16"></svg>'))).toStrictEqual({
      ok: true,
      value: { width: 24, height: 16, from: 'viewBox' },
    });
  });

  it('refuses an SVG without usable size, a non-SVG root and invalid text with closed kinds', () => {
    const enc = new TextEncoder();
    expect(svgRootSize(enc.encode('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'flag-svg-no-size' }],
    });
    expect(svgRootSize(enc.encode('<svg width="100%" height="100%"></svg>'))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'flag-svg-no-size' }],
    });
    expect(svgRootSize(enc.encode('<html><body></body></html>'))).toStrictEqual({ ok: false, errors: [{ kind: 'flag-bad-format' }] });
    expect(svgRootSize(Uint8Array.from([0xff, 0xfe, 0x00]))).toStrictEqual({ ok: false, errors: [{ kind: 'flag-bad-format' }] });
    expect(svgRootSize(enc.encode('<svg viewBox="0 0 -1 10"></svg>'))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'flag-svg-no-size' }],
    });
  });

  it('writes the size into the render copy when width, height or viewBox is missing', () => {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const viewBoxOnly = enc.encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50"/></svg>');
    const fromViewBox = prepareSvgForImage(viewBoxOnly);
    if (!fromViewBox.ok) throw new Error(JSON.stringify(fromViewBox.errors));
    expect([fromViewBox.value.width, fromViewBox.value.height]).toStrictEqual([100, 50]);
    const text = dec.decode(fromViewBox.value.bytes);
    expect(text).toMatch(/^<\?xml version="1.0"\?><svg[^>]*width="100"[^>]*height="50"/);
    expect(viewBoxOnly).toStrictEqual(enc.encode(dec.decode(viewBoxOnly)));

    const attrsOnly = prepareSvgForImage(enc.encode('<svg width="128" height="84"><rect/></svg>'));
    if (!attrsOnly.ok) throw new Error(JSON.stringify(attrsOnly.errors));
    expect(dec.decode(attrsOnly.value.bytes)).toContain('viewBox="0 0 128 84"');

    const percent = prepareSvgForImage(enc.encode('<svg width="100%" height="100%" viewBox="0 0 24 16"><rect/></svg>'));
    if (!percent.ok) throw new Error(JSON.stringify(percent.errors));
    const percentText = dec.decode(percent.value.bytes);
    expect(percentText).toContain('width="24"');
    expect(percentText).toContain('height="16"');
    expect(percentText).not.toContain('100%');

    const selfClosing = prepareSvgForImage(enc.encode('<svg viewBox="0 0 10 10" />'));
    if (!selfClosing.ok) throw new Error(JSON.stringify(selfClosing.errors));
    expect(dec.decode(selfClosing.value.bytes)).toMatch(/^<svg[^>]*width="10"[^>]*height="10"[^>]*\/>$/);

    const complete = enc.encode('<svg width="64" height="42" viewBox="0 0 64 42"></svg>');
    const same = prepareSvgForImage(complete);
    if (!same.ok) throw new Error(JSON.stringify(same.errors));
    expect(same.value.bytes).toStrictEqual(complete);
  });

  it('accepts a prefixed root element such as svg:svg and keeps the prefix in the render copy', () => {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const prefixed = enc.encode(
      '<?xml version="1.0"?><svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><svg:rect width="80" height="40"/></svg:svg>',
    );
    expect(svgRootSize(prefixed)).toStrictEqual({ ok: true, value: { width: 80, height: 40, from: 'viewBox' } });
    const prepared = prepareSvgForImage(prefixed);
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.errors));
    expect([prepared.value.width, prepared.value.height]).toStrictEqual([80, 40]);
    const text = dec.decode(prepared.value.bytes);
    expect(text).toContain('<svg:svg ');
    expect(text).toContain('width="80"');
    expect(text).toContain('height="40"');
    expect(text).toContain('</svg:svg>');
  });

  it('refuses missing size through prepareSvgForImage', () => {
    expect(prepareSvgForImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'flag-svg-no-size' }],
    });
  });
});

describe('FR-979 source rasterisation and SHA-1 first', () => {
  it('hashes the original bytes with SHA-1 before decoding and rasters a PNG to the 64 x 42 cell preserving aspect', async () => {
    const realCrypto = globalThis.crypto;
    const digests: string[] = [];
    vi.stubGlobal('crypto', {
      subtle: {
        digest: async (algorithm: string, data: BufferSource): Promise<ArrayBuffer> => {
          digests.push(algorithm);
          state.events.push(`digest:${algorithm}`);
          return realCrypto.subtle.digest(algorithm, data);
        },
      },
    });
    const result = await rasteriseFlagSource(PNG_BYTES);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.value.format).toBe('png');
    expect(result.value.sourceSha1).toBe(sha1(PNG_BYTES));
    expect(result.value.cell.sha256).toBe(sha256(new Uint8Array(state.cellData)));
    expect(result.value.cell.bytes).toStrictEqual(new Uint8Array(state.cellData));
    expect(digests[0]).toBe('SHA-1');
    expect(state.events.indexOf('digest:SHA-1')).toBeLessThan(state.events.indexOf('create:img'));
    expect(state.events.indexOf('digest:SHA-1')).toBeLessThan(state.events.indexOf('decode'));
    expect(state.blobs[0]!.type).toBe('image/png');
    // 100 x 50 fits the cell at 64 x 32 centred vertically (top 5) with transparent padding.
    expect(state.draws[0]!.slice(1)).toStrictEqual([0, 5, 64, 32]);
    expect(state.revoked).toStrictEqual(['blob:flag-1']);
  });

  it('hashes the original SVG before drawing the copy with injected size and uses image/webp for WebP', async () => {
    const realCrypto = globalThis.crypto;
    const seen: { algorithm: string; bytes: Uint8Array }[] = [];
    vi.stubGlobal('crypto', {
      subtle: {
        digest: async (algorithm: string, data: BufferSource): Promise<ArrayBuffer> => {
          const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          seen.push({ algorithm, bytes: new Uint8Array(view) });
          state.events.push(`digest:${algorithm}`);
          return realCrypto.subtle.digest(algorithm, data);
        },
      },
    });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="#c00"/></svg>');
    state.naturalWidth = 100;
    state.naturalHeight = 50;
    const result = await rasteriseFlagSource(svg);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.value.format).toBe('svg');
    expect(result.value.sourceSha1).toBe(sha1(svg));
    expect(seen[0]!.algorithm).toBe('SHA-1');
    expect(seen[0]!.bytes).toStrictEqual(svg);
    expect(state.events.indexOf('digest:SHA-1')).toBeLessThan(state.events.indexOf('create:img'));
    expect(state.blobs[0]!.type).toBe('image/svg+xml');
    const drawn = new TextDecoder().decode(new Uint8Array(await state.blobs[0]!.arrayBuffer()));
    expect(drawn).toContain('width="100"');
    expect(drawn).toContain('height="50"');

    state.events = [];
    state.blobs = [];
    state.draws = [];
    const webp = await rasteriseFlagSource(WEBP_BYTES);
    if (!webp.ok) throw new Error(JSON.stringify(webp.errors));
    expect(webp.value.format).toBe('webp');
    expect(webp.value.sourceSha1).toBe(sha1(WEBP_BYTES));
    expect(state.blobs[0]!.type).toBe('image/webp');
  });

  it('refuses without size, bad format, decode failure, zero natural size and tainted canvas with Spanish-mapped kinds', async () => {
    const enc = new TextEncoder();
    state.events = [];
    const noSize = await rasteriseFlagSource(enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect(noSize).toStrictEqual({ ok: false, errors: [{ kind: 'flag-svg-no-size' }] });
    expect(state.created).toStrictEqual([]);
    expect(state.blobs).toStrictEqual([]);

    const bad = await rasteriseFlagSource(enc.encode('<html><body>not a flag</body></html>'));
    expect(bad).toStrictEqual({ ok: false, errors: [{ kind: 'flag-bad-format' }] });
    expect(state.created).toStrictEqual([]);

    state.decodeFails = true;
    const failed = await rasteriseFlagSource(PNG_BYTES);
    expect(failed).toStrictEqual({ ok: false, errors: [{ kind: 'flag-decode-failed' }] });
    expect(state.revoked).toStrictEqual(['blob:flag-1']);
    state.decodeFails = false;

    state.naturalWidth = 0;
    const zero = await rasteriseFlagSource(PNG_BYTES);
    expect(zero).toStrictEqual({ ok: false, errors: [{ kind: 'flag-decode-failed' }] });
    state.naturalWidth = 100;

    state.getImageDataThrows = true;
    const tainted = await rasteriseFlagSource(PNG_BYTES);
    expect(tainted).toStrictEqual({ ok: false, errors: [{ kind: 'flag-tainted-canvas' }] });
    expect(state.revoked.length).toBeGreaterThan(0);
  });

  it('checks the 2 MiB cap before reading a file, and maps an unreadable file to decode-failed', async () => {
    const unread = vi.fn(() => Promise.reject(new Error('must not read')));
    const tooLarge = await readFlagSourceFile({ size: FLAG_SOURCE_MAX_BYTES + 1, arrayBuffer: unread } as unknown as Blob);
    expect(tooLarge).toStrictEqual({ ok: false, errors: [{ kind: 'flag-too-large', bytes: FLAG_SOURCE_MAX_BYTES + 1, cap: FLAG_SOURCE_MAX_BYTES }] });
    expect(unread).not.toHaveBeenCalled();

    const bytes = await rasteriseFlagSource(new Uint8Array(FLAG_SOURCE_MAX_BYTES + 1));
    expect(bytes).toStrictEqual({ ok: false, errors: [{ kind: 'flag-too-large', bytes: FLAG_SOURCE_MAX_BYTES + 1, cap: FLAG_SOURCE_MAX_BYTES }] });

    const okFile = await readFlagSourceFile(new Blob([PNG_BYTES], { type: 'image/png' }));
    if (!okFile.ok) throw new Error(JSON.stringify(okFile.errors));
    expect(okFile.value.format).toBe('png');

    const unreadable = {
      size: 4,
      arrayBuffer: () => Promise.reject(new Error('read failed')),
    } as unknown as Blob;
    expect(await readFlagSourceFile(unreadable)).toStrictEqual({ ok: false, errors: [{ kind: 'flag-decode-failed' }] });
  });

  it('exposes SHA-1 as lower-case hex from the platform digest function', async () => {
    expect(await sha1Hex(new TextEncoder().encode('abc'))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
  });
});

describe('FR-979 catalogue cells never pass through a canvas', () => {
  it('decodes every catalogue cell with the shared decoder, keeping its exact RGBA bytes and digest', async () => {
    const flags = await loadFlagCatalogue();
    const createElement = vi.fn(() => {
      throw new Error('catalogue cells must not use a canvas or image');
    });
    vi.stubGlobal('document', { createElement });
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('catalogue cells must not use a blob URL');
    });
    for (const flag of flags) {
      const cell = await catalogueFlagCell(flag);
      if (!cell.ok) throw new Error(`${flag.id}: ${JSON.stringify(cell.errors)}`);
      expect(cell.value.bytes.length, flag.id).toBe(10752);
      expect(cell.value.sha256, flag.id).toBe(sha256(cell.value.bytes));
      expect(isCatalogueFlag(cell.value.sha256, flag.licence), flag.id).toBe(true);
    }
    expect(createElement).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();

    for (const id of ['world:afg', '1815:esp']) {
      const flag = flags.find((f) => f.id === id)!;
      const cell = await catalogueFlagCell(flag);
      if (!cell.ok) throw new Error(id);
      const png = Uint8Array.from(atob(flag.png), (c) => c.charCodeAt(0));
      const decoded = await decodeRgbaPng(png, async (zlib) => new Uint8Array(inflateSync(zlib)), { maxSide: 64, maxPixels: 64 * 42 });
      if (!decoded.ok) throw new Error(`catalogue PNG ${id} does not decode`);
      expect(cell.value.bytes, id).toStrictEqual(decoded.value.data);
    }
  });
});

describe('FR-979 stripe tool (own work, CC0)', () => {
  it('draws horizontal and vertical bands, a centred cross and a full opaque 64 x 42 cell deterministically', async () => {
    const bands = stripeCell({ pattern: 'bands', direction: 'horizontal', colors: ['#ff0000', '#ffffff', '#0000ff'] });
    if (!bands.ok) throw new Error(JSON.stringify(bands.errors));
    expect(bands.value.length).toBe(10752);
    expect(rgba(bands.value, 0, 0)).toStrictEqual([255, 0, 0, 255]);
    expect(rgba(bands.value, 63, 13)).toStrictEqual([255, 0, 0, 255]);
    expect(rgba(bands.value, 10, 14)).toStrictEqual([255, 255, 255, 255]);
    expect(rgba(bands.value, 10, 27)).toStrictEqual([255, 255, 255, 255]);
    expect(rgba(bands.value, 0, 28)).toStrictEqual([0, 0, 255, 255]);
    expect(rgba(bands.value, 0, 41)).toStrictEqual([0, 0, 255, 255]);

    const vertical = stripeCell({ pattern: 'bands', direction: 'vertical', colors: ['#112233', '#aabbcc'] });
    if (!vertical.ok) throw new Error(JSON.stringify(vertical.errors));
    expect(rgba(vertical.value, 0, 0)).toStrictEqual([0x11, 0x22, 0x33, 255]);
    expect(rgba(vertical.value, 31, 41)).toStrictEqual([0x11, 0x22, 0x33, 255]);
    expect(rgba(vertical.value, 32, 0)).toStrictEqual([0xaa, 0xbb, 0xcc, 255]);
    expect(rgba(vertical.value, 63, 41)).toStrictEqual([0xaa, 0xbb, 0xcc, 255]);

    const cross = stripeCell({ pattern: 'cross', field: '#ffffff', cross: '#cc0000' });
    if (!cross.ok) throw new Error(JSON.stringify(cross.errors));
    expect(rgba(cross.value, 0, 0)).toStrictEqual([255, 255, 255, 255]);
    expect(rgba(cross.value, 21, 14)).toStrictEqual([0xcc, 0, 0, 255]);
    expect(rgba(cross.value, 41, 27)).toStrictEqual([0xcc, 0, 0, 255]);
    expect(rgba(cross.value, 42, 28)).toStrictEqual([255, 255, 255, 255]);
    expect(cross.value.every((value, i) => (i % 4 === 3 ? value === 255 : true))).toBe(true);

    const again = stripeCell({ pattern: 'cross', field: '#ffffff', cross: '#cc0000' });
    expect(again).toStrictEqual(cross);
  });

  it('refuses bad stripe specs and gives a digest over the 10,752 bytes', async () => {
    const bad = [
      { pattern: 'bands', direction: 'horizontal', colors: ['#ff0000'] },
      { pattern: 'bands', direction: 'horizontal', colors: ['#ff0000', 'red'] },
      { pattern: 'bands', direction: 'vertical', colors: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff'] },
      { pattern: 'cross', field: '#ffffff', cross: '#12' },
    ] as const;
    for (const spec of bad) expect(stripeCell(spec as never)).toStrictEqual({ ok: false, errors: [{ kind: 'invalid-stripe-flag' }] });

    const spec = { pattern: 'bands', direction: 'horizontal', colors: ['#000000', '#ffffff'] } as const;
    const strong = await stripeFlag(spec);
    if (!strong.ok) throw new Error(JSON.stringify(strong.errors));
    expect(strong.value.bytes.length).toBe(10752);
    expect(strong.value.sha256).toBe(sha256(strong.value.bytes));

    const cell = stripeCell(spec);
    if (!cell.ok) throw new Error('unexpected');
    expect((await stripeFlag({ pattern: 'bands', direction: 'horizontal', colors: ['#000000'] }))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'invalid-stripe-flag' }],
    });
    expect(cell.value).toStrictEqual(strong.value.bytes);
  });
});
