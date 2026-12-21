import type { FlagsDescriptor } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlagAtlasData } from '../src/ui/flag-atlas';
import { prepareFlagAtlas } from '../src/ui/flag-image';
import captureMainSource from '../src/ui/capture-main.ts?raw';
import liveMainSource from '../src/ui/live-main.ts?raw';
import { languageViolations } from './helpers/scan';

// Spec 050 M2 review (FR-917, FR-927): the verified atlas is decoded before the HUD or the capture uses it as a CSS background;
// a decode failure revokes its object URL and falls back to colour swatches.

class FakeImage {
  src = '';
  static created: FakeImage[] = [];
  static fail = false;
  constructor() {
    FakeImage.created.push(this);
  }
  setAttribute(name: string, value: string): void {
    if (name === 'src') this.src = value;
  }
  decode(): Promise<void> {
    return FakeImage.fail ? Promise.reject(new Error('decode failed')) : Promise.resolve();
  }
}

let canvasFails = false;
function fakeCanvas(): { width: number; height: number; getContext: (kind: string) => unknown } {
  const canvas = {
    width: 0,
    height: 0,
    getContext: (kind: string): unknown =>
      kind !== '2d' || canvasFails
        ? null
        : {
            drawImage: () => undefined,
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
          },
  };
  return canvas;
}

const DESC: FlagsDescriptor = { file: 'flags.png', width: 64, height: 42, columns: 4, count: 6, sha256: 'a'.repeat(64) };
const BYTES = new Uint8Array([1, 2, 3]);
const ATLAS: FlagAtlasData = { descriptor: DESC, bytes: BYTES };

let createObjectURL: ReturnType<typeof vi.spyOn>;
let revokeObjectURL: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  FakeImage.created = [];
  FakeImage.fail = false;
  canvasFails = false;
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag === 'img') return new FakeImage();
      if (tag === 'canvas') return fakeCanvas();
      throw new Error(`unexpected element ${tag}`);
    },
  });
  createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:flags');
  revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FR-917 FR-927 pre-decoding the atlas image', () => {
  it('creates one Blob URL of the descriptor MIME type, sets it on an Image, waits for decode() and reads the opaque bounds', async () => {
    const prepared = await prepareFlagAtlas(ATLAS);
    expect(prepared?.url).toBe('blob:flags');
    expect(prepared?.bounds).toHaveLength(6);
    expect(prepared?.bounds[0]).toStrictEqual({ x: 0, y: 0, w: 64, h: 42 });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toStrictEqual(BYTES);
    expect(FakeImage.created).toHaveLength(1);
    expect(FakeImage.created[0]!.src).toBe('blob:flags');
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('FR-917 if the canvas read-back fails the decoded atlas still works with no bounds (cell fallback)', async () => {
    canvasFails = true;
    const prepared = await prepareFlagAtlas(ATLAS);
    expect(prepared).toStrictEqual({ url: 'blob:flags', bounds: [] });
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('FR-916 a WebP atlas uses image/webp', async () => {
    const webp: FlagAtlasData = { descriptor: { ...DESC, file: 'flags.webp' }, bytes: BYTES };
    expect((await prepareFlagAtlas(webp))?.url).toBe('blob:flags');
    expect((createObjectURL.mock.calls[0]![0] as Blob).type).toBe('image/webp');
  });

  it('FR-917 FR-927 when Image.decode() rejects the Blob URL is revoked and the result is undefined (fallback swatches)', async () => {
    FakeImage.fail = true;
    expect(await prepareFlagAtlas(ATLAS)).toBeUndefined();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:flags');
  });

  it('FR-917 if creating the Blob or URL throws the result is undefined and nothing leaks', async () => {
    createObjectURL.mockImplementation(() => {
      throw new Error('no blob URL');
    });
    expect(await prepareFlagAtlas(ATLAS)).toBeUndefined();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('FR-917 FR-927 both live-main and capture-main decode before using the atlas URL, and the new helper is clean', async () => {
    const liveMain = liveMainSource.replace(/\/\/.*$/gm, '');
    const captureMain = captureMainSource.replace(/\/\/.*$/gm, '');
    expect(liveMain).toMatch(/loadFlagAtlas\(net, mapSourceOf\(match\), presentation\)/);
    expect(liveMain).toContain('prepareFlagAtlas(atlas)');
    expect(liveMain).toContain('panel.setFlagAtlas(prepared.url, prepared.bounds)');
    expect(captureMain).toContain('await readCaptureAtlas(net, request, mapSourceOf(data.match), presentation)');
    expect(captureMain).toContain('await prepareFlagAtlas(atlas)');
    expect(languageViolations(liveMainSource)).toStrictEqual([]);
    expect(languageViolations(captureMainSource)).toStrictEqual([]);
  });
});
