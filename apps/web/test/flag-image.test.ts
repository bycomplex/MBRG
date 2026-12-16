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

const DESC: FlagsDescriptor = { file: 'flags.png', width: 64, height: 42, columns: 4, count: 6, sha256: 'a'.repeat(64) };
const BYTES = new Uint8Array([1, 2, 3]);
const ATLAS: FlagAtlasData = { descriptor: DESC, bytes: BYTES };

let createObjectURL: ReturnType<typeof vi.spyOn>;
let revokeObjectURL: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  FakeImage.created = [];
  FakeImage.fail = false;
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'img') throw new Error(`unexpected element ${tag}`);
      return new FakeImage();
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
  it('creates one Blob URL of the descriptor MIME type, sets it on an Image and waits for Image.decode()', async () => {
    const url = await prepareFlagAtlas(ATLAS);
    expect(url).toBe('blob:flags');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toStrictEqual(BYTES);
    expect(FakeImage.created).toHaveLength(1);
    expect(FakeImage.created[0]!.src).toBe('blob:flags');
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('FR-916 a WebP atlas uses image/webp', async () => {
    const webp: FlagAtlasData = { descriptor: { ...DESC, file: 'flags.webp' }, bytes: BYTES };
    expect(await prepareFlagAtlas(webp)).toBe('blob:flags');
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
    expect(liveMain).toMatch(/loadFlagAtlas\(net, match\.mapId, presentation\)/);
    expect(liveMain).toContain('prepareFlagAtlas(atlas)');
    expect(liveMain).toContain('panel.setFlagAtlas(url)');
    expect(captureMain).toContain('await readCaptureAtlas(net, request, data.match.mapId, presentation)');
    expect(captureMain).toContain('await prepareFlagAtlas(atlas)');
    expect(languageViolations(liveMainSource)).toStrictEqual([]);
    expect(languageViolations(captureMainSource)).toStrictEqual([]);
  });
});
