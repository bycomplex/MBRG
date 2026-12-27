import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { encodeUpload } from '@mbrg/protocol';
import { FLAG_ATLAS_MAX_BYTES, FLAG_CELL, decodeRgbaPng, flagCellBytes } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutFlagAtlas, type FlagCellInput } from '../src/core/flag-atlas-layout';
import { loadFlagCatalogue } from '../src/core/flag-catalogue';
import { createImportSession, type JobPort } from '../src/core/import-session';
import type { JobMessage, WorkerRequest } from '../src/core/import-messages';
import { packFlagAtlas, runFlagAtlasJob } from '../src/ui/flag-atlas-pack';
import { catalogueFlagCell, catalogueFlagProvenance, stripeFlag } from '../src/ui/flag-source';
import { validatePackage, type ValidationLimits } from '../../server/src/service/package-validation';
import { bytesOf, gridPackage } from '../../server/test/helpers/user-map-kit';

// Spec 052 M4 T4.5 (FR-978, FR-979, FR-982, FR-912): atlas layout and packing in the import worker, PNG with only
// IHDR/IDAT/IEND, zeroed unused cells, cell digests, real-server validation and the world-countries atlas regression.

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function cellOf(value: number): Uint8Array {
  const cell = new Uint8Array(FLAG_CELL.width * FLAG_CELL.height * 4);
  for (let i = 0; i < cell.length; i += 4) {
    cell[i] = (value + i) & 255;
    cell[i + 1] = (value * 3 + i) & 255;
    cell[i + 2] = (value * 7 + i) & 255;
    cell[i + 3] = (value * 11 + i) & 255;
  }
  return cell;
}

interface PngChunk {
  type: string;
  length: number;
  data: Uint8Array;
}

function chunksOf(bytes: Uint8Array): PngChunk[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: PngChunk[] = [];
  let pos = 8;
  while (pos < bytes.length) {
    const length = view.getUint32(pos, false);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    chunks.push({ type, length, data: bytes.subarray(pos + 8, pos + 8 + length) });
    pos += 12 + length;
  }
  return chunks;
}

const nodeInflate = async (zlib: Uint8Array): Promise<Uint8Array> => new Uint8Array(inflateSync(zlib));

const fetchSpy = vi.fn(() => Promise.reject(new Error('the flag atlas packer sends nothing')));
beforeEach(() => vi.stubGlobal('fetch', fetchSpy));
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FR-978 FR-912 atlas layout', () => {
  it('refuses an empty list, more than 1024 flags and a cell that is not 64 x 42 RGBA', () => {
    expect(layoutFlagAtlas([])).toStrictEqual({ ok: false, errors: [{ kind: 'empty-flag-atlas' }] });
    const many: FlagCellInput[] = Array.from({ length: 1025 }, (_, i) => ({ key: `f${i}`, bytes: cellOf(i) }));
    expect(layoutFlagAtlas(many)).toStrictEqual({ ok: false, errors: [{ kind: 'flag-too-many', count: 1025, cap: 1024 }] });
    expect(layoutFlagAtlas([{ key: 'tiny', bytes: new Uint8Array(4) }])).toStrictEqual({
      ok: false,
      errors: [{ kind: 'invalid-flag-cell', key: 'tiny' }],
    });
  });

  it('deduplicates keys (first occurrence wins), uses up to 16 columns and leaves unused cells zero', () => {
    const first = cellOf(1);
    const second = cellOf(2);
    const duplicate = layoutFlagAtlas([
      { key: 'a', bytes: first },
      { key: 'b', bytes: second },
      { key: 'a', bytes: cellOf(9) },
    ]);
    if (!duplicate.ok) throw new Error(JSON.stringify(duplicate.errors));
    expect([duplicate.value.count, duplicate.value.columns, duplicate.value.width, duplicate.value.height]).toStrictEqual([2, 2, 128, 42]);
    expect(duplicate.value.slots).toStrictEqual([
      { key: 'a', slot: 0 },
      { key: 'b', slot: 1 },
    ]);
    expect(duplicate.value.unique.map((entry) => entry.key)).toStrictEqual(['a', 'b']);

    const inputs = Array.from({ length: 17 }, (_, i) => ({ key: `f${i}`, bytes: cellOf(i) }));
    const layout = layoutFlagAtlas(inputs);
    if (!layout.ok) throw new Error(JSON.stringify(layout.errors));
    expect([layout.value.count, layout.value.columns, layout.value.width, layout.value.height]).toStrictEqual([17, 16, 1024, 84]);
    expect(layout.value.slots[16]).toStrictEqual({ key: 'f16', slot: 16 });
    const descriptor = { file: 'flags.png', width: 64, height: 42, columns: 16, count: 17, sha256: 'a'.repeat(64) } as const;
    for (let slot = 17; slot < 32; slot++) {
      expect(flagCellBytes(layout.value.rgba, 1024, descriptor, slot).every((b) => b === 0), `slot ${slot}`).toBe(true);
    }
    for (let slot = 0; slot < 17; slot++) expect(flagCellBytes(layout.value.rgba, 1024, descriptor, slot)).toStrictEqual(inputs[slot]!.bytes);
  });
});

describe('FR-978 FR-979 atlas packing in the worker', () => {
  it('emits a deterministic PNG with only IHDR, IDAT and IEND, the right descriptor and per-cell digests', async () => {
    const inputs: FlagCellInput[] = [
      { key: 'a', bytes: cellOf(10) },
      { key: 'b', bytes: cellOf(20) },
    ];
    const first = await packFlagAtlas(inputs);
    const second = await packFlagAtlas(inputs);
    expect(first).toStrictEqual(second);
    if (!first.ok) throw new Error(JSON.stringify(first.errors));
    const { bytes, descriptor, slots } = first.atlas;
    expect(chunksOf(bytes).map((c) => c.type)).toStrictEqual(['IHDR', 'IDAT', 'IEND']);
    const chunks = chunksOf(bytes);
    expect(chunks[0]!.length).toBe(13);
    expect([chunks[0]!.data[8], chunks[0]!.data[9], chunks[0]!.data[10], chunks[0]!.data[11], chunks[0]!.data[12]]).toStrictEqual([8, 6, 0, 0, 0]);
    expect(chunks[2]!.length).toBe(0);
    expect(descriptor).toStrictEqual({
      file: 'flags.png',
      width: 64,
      height: 42,
      columns: 2,
      count: 2,
      sha256: sha256(bytes),
    });
    expect(slots).toStrictEqual([
      { key: 'a', slot: 0, cellSha256: sha256(inputs[0]!.bytes) },
      { key: 'b', slot: 1, cellSha256: sha256(inputs[1]!.bytes) },
    ]);
    const decoded = await decodeRgbaPng(bytes, nodeInflate, { maxSide: 128, maxPixels: 128 * 42 });
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect([decoded.value.width, decoded.value.height]).toStrictEqual([128, 42]);
    expect(decoded.value.data).toHaveLength(128 * 42 * 4);
    expect(flagCellBytes(decoded.value.data, 128, descriptor, 0)).toStrictEqual(inputs[0]!.bytes);
    expect(flagCellBytes(decoded.value.data, 128, descriptor, 1)).toStrictEqual(inputs[1]!.bytes);
  });

  it('packs 17 flags with 16 columns and leaves every unused cell of the last row fully zero', async () => {
    const inputs = Array.from({ length: 17 }, (_, i) => ({ key: `f${i}`, bytes: cellOf(i + 1) }));
    const packed = await packFlagAtlas(inputs);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    const decoded = await decodeRgbaPng(packed.atlas.bytes, nodeInflate, { maxSide: 1024, maxPixels: 1024 * 84 });
    if (!decoded.ok) throw new Error('atlas does not decode');
    expect([decoded.value.width, decoded.value.height]).toStrictEqual([1024, 84]);
    for (let slot = 17; slot < 32; slot++) {
      expect(flagCellBytes(decoded.value.data, 1024, packed.atlas.descriptor, slot).every((b) => b === 0), `slot ${slot}`).toBe(true);
    }
    expect(flagCellBytes(decoded.value.data, 1024, packed.atlas.descriptor, 16)).toStrictEqual(inputs[16]!.bytes);
  });

  it('refuses an encoded atlas over the 2 MiB cap', async () => {
    const inputs: FlagCellInput[] = Array.from({ length: 1024 }, (_, i) => {
      const cell = new Uint8Array(FLAG_CELL.width * FLAG_CELL.height * 4);
      let x = (i + 1) * 0x9e3779b1;
      for (let at = 0; at < cell.length; at += 4) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        cell[at] = x & 255;
        cell[at + 1] = (x >>> 8) & 255;
        cell[at + 2] = (x >>> 16) & 255;
        cell[at + 3] = 255;
      }
      return { key: `r${i}`, bytes: cell };
    });
    const packed = await packFlagAtlas(inputs);
    expect(packed.ok).toBe(false);
    if (packed.ok) return;
    expect(packed.errors[0]).toMatchObject({ kind: 'flag-atlas-too-large', cap: FLAG_ATLAS_MAX_BYTES });
    expect((packed.errors[0] as { bytes: number }).bytes).toBeGreaterThan(FLAG_ATLAS_MAX_BYTES);
  }, 20_000);

  it('runs through the import worker session and transfers the atlas buffer', async () => {
    const inputs: FlagCellInput[] = [
      { key: 'one', bytes: cellOf(1) },
      { key: 'two', bytes: cellOf(2) },
    ];
    let transfers: ArrayBuffer[] | undefined;
    let deliver: ((message: JobMessage) => void) | undefined;
    const session = createImportSession(
      (): JobPort => ({
        post: (request: WorkerRequest) => {
          if (request.job !== 'flag-atlas') throw new Error('only the flag atlas job is used here');
          void runFlagAtlasJob(request, (message, transfer) => {
            transfers = transfer;
            deliver?.(message);
          });
        },
        listen: (onMessage) => {
          deliver = onMessage;
        },
        end: () => undefined,
      }),
    );
    const result = await session.run({ job: 'flag-atlas', flags: inputs });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.atlas.descriptor.count).toBe(2);
    expect(transfers).toHaveLength(1);
    expect(new Uint8Array(transfers![0]!)).toStrictEqual(result.atlas.bytes);
    expect(session.running()).toBe(false);

    const empty = await session.run({ job: 'flag-atlas', flags: [] });
    expect(empty).toStrictEqual({ ok: false, errors: [{ kind: 'empty-flag-atlas' }] });
  });
});

describe('spec 052 T4.5 the produced atlas is accepted by the real server validator', () => {
  it('validates a flagged package with one catalogue cell and one stripe cell', async () => {
    const flags = await loadFlagCatalogue();
    const flag = flags.find((entry) => entry.id === 'world:afg')!;
    const catalogue = await catalogueFlagCell(flag);
    if (!catalogue.ok) throw new Error(JSON.stringify(catalogue.errors));
    const stripe = await stripeFlag({ pattern: 'bands', direction: 'vertical', colors: ['#006600', '#ffffff'] });
    if (!stripe.ok) throw new Error(JSON.stringify(stripe.errors));
    const packed = await packFlagAtlas([
      { key: 'catalogue', bytes: catalogue.value.bytes },
      { key: 'stripe', bytes: stripe.value.bytes },
    ]);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    const { bytes: atlas, descriptor, slots } = packed.atlas;
    const slotOf = (key: string): { key: string; slot: number; cellSha256: string } => {
      const found = slots.find((slot) => slot.key === key);
      if (found === undefined) throw new Error(`missing slot ${key}`);
      return found;
    };
    const catalogueSlot = slotOf('catalogue');
    const stripeSlot = slotOf('stripe');
    const manifest = {
      atlasSha256: descriptor.sha256,
      flags: [
        { slot: catalogueSlot.slot, cellSha256: catalogueSlot.cellSha256, ...catalogueFlagProvenance(flag) },
        {
          slot: stripeSlot.slot,
          cellSha256: stripeSlot.cellSha256,
          origin: 'own-work',
          licence: 'CC0',
          licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
          author: 'Ana',
        },
      ].sort((a, b) => a.slot - b.slot),
    };
    const base = gridPackage({ cols: 3, rows: 2, cell: 4, factions: 2 });
    const presentation = JSON.parse(new TextDecoder().decode(base.presentation)) as {
      factions: { id: number; name: string; flag?: number }[];
      territories: unknown[];
      flags?: unknown;
    };
    presentation.factions[0]!.flag = catalogueSlot.slot;
    presentation.factions[1]!.flag = stripeSlot.slot;
    presentation.flags = descriptor;
    const frame = encodeUpload('Mapa con banderas', [
      { name: 'map.json', bytes: base.map },
      { name: 'ids.png', bytes: base.ids },
      { name: 'presentation.json', bytes: bytesOf(JSON.stringify(presentation)) },
      { name: 'flags.png', bytes: atlas },
      { name: 'provenance.json', bytes: bytesOf(JSON.stringify(manifest)) },
    ]);
    const limits: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
    const verdict = await validatePackage(frame, limits);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(Buffer.from(verdict.files['flags.png']!).equals(Buffer.from(atlas))).toBe(true);
    expect(verdict.flags?.sha256).toBe(descriptor.sha256);
    const stored = JSON.parse(verdict.flags!.provenanceJson) as { atlasSha256: string; flags: { origin: string; cellSha256: string }[] };
    expect(stored.atlasSha256).toBe(descriptor.sha256);
    expect(stored.flags.map((entry) => entry.origin)).toStrictEqual(['catalogue', 'own-work']);
    expect(stored.flags.map((entry) => entry.cellSha256)).toStrictEqual([catalogueSlot.cellSha256, stripeSlot.cellSha256]);
  });
});

describe('regression: maps/world-countries flags atlas is byte-identical', () => {
  it('keeps the committed world-countries atlas digest unchanged', () => {
    const atlas = new Uint8Array(readFileSync(new URL('../../../maps/world-countries/flags.png', import.meta.url)));
    expect(sha256(atlas)).toBe('bd20e04a6eba41fc8e457d494653e45c674c270e245c3861c6c30bbd95cc509d');
    const presentation = JSON.parse(readFileSync(new URL('../../../maps/world-countries/presentation.json', import.meta.url), 'utf8')) as {
      flags?: { sha256?: string; count?: number; columns?: number };
    };
    expect(presentation.flags).toMatchObject({ sha256: sha256(atlas), count: 193, columns: 16 });
    // The T4.5 browser encoder is deliberately not byte-compatible with pngjs deflate; the committed file is the regression.
  });
});
