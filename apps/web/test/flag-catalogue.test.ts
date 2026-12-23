import { checkFlagProvenance, decodeRgbaPng, isCatalogueFlag } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { loadFlagCatalogue } from '../src/core/flag-catalogue';
import { sha256Hex } from '../src/ui/web-crypto';

// Spec 052 T4.2 (FR-979.1, FR-931): the cells the picker offers are the ones the server recognises.

const inflate = async (zlib: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([zlib.slice()]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

describe('spec 052 T4.2 the catalogue chunk of the viewer', () => {
  it('FR-979.1 every cell decodes to 10,752 bytes whose digest the server holds, under its licence', async () => {
    const flags = await loadFlagCatalogue();
    expect(flags).toHaveLength(208);
    expect(new Set(flags.map((f) => f.id)).size).toBe(208);
    for (const flag of flags) {
      const bytes = Uint8Array.from(atob(flag.png), (c) => c.charCodeAt(0));
      const decoded = await decodeRgbaPng(bytes, inflate);
      if (!decoded.ok) throw new Error(`${flag.id} does not decode`);
      expect(decoded.value.data.length, flag.id).toBe(10_752);
      expect(isCatalogueFlag(await sha256Hex(decoded.value.data), flag.licence), flag.id).toBe(true);
    }
  });

  it('FR-931 an entry written from a catalogue flag passes the manifest check as `catalogue`', async () => {
    const flags = await loadFlagCatalogue();
    for (const id of ['world:afg', '1815:esp']) {
      const flag = flags.find((f) => f.id === id)!;
      const decoded = await decodeRgbaPng(Uint8Array.from(atob(flag.png), (c) => c.charCodeAt(0)), inflate);
      if (!decoded.ok) throw new Error(id);
      const cellSha256 = await sha256Hex(decoded.value.data);
      const atlasSha256 = 'a'.repeat(64);
      const { licence, licenceUrl, sourceUrl, author } = flag;
      const entry = JSON.parse(JSON.stringify({ slot: 0, origin: 'catalogue', licence, licenceUrl, sourceUrl, author, cellSha256 })) as object;
      const result = checkFlagProvenance(
        { atlasSha256, flags: [entry] },
        { descriptor: { file: 'flags.png', width: 64, height: 42, columns: 1, count: 1, sha256: atlasSha256 }, cellSha256: [cellSha256], isCatalogueFlag },
      );
      expect(result.ok, id).toBe(true);
    }
  });
});
