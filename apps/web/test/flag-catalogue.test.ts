import { checkFlagProvenance, decodeRgbaPng, isCatalogueFlag } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { loadFlagCatalogue, loadRegionalFlagCatalogue } from '../src/core/flag-catalogue';
import { sha256Hex } from '../src/ui/web-crypto';

// Spec 052 T4.2 (FR-979.1, FR-931): the cells the picker offers are the ones the server recognises.
// T4.9: the regional catalogue is a separate lazy chunk with country, zone key and local name.

const inflate = async (zlib: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([zlib.slice()]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

describe('spec 052 T4.2 the catalogue chunk of the viewer', () => {
  it('FR-979.1 every cell decodes to 10,752 bytes whose digest the server holds, under its licence', async () => {
    const flags = await loadFlagCatalogue();
    expect(flags).toHaveLength(224);
    expect(new Set(flags.map((f) => f.id)).size).toBe(224);
    for (const id of ['world:mco', 'world:vat', 'world:shn']) expect(flags.some((f) => f.id === id), id).toBe(true);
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

describe('spec 052 T4.9 the regional catalogue chunk of the viewer', () => {
  it('every regional cell decodes to 10,752 bytes whose digest the server holds, with country, local name and optional zone key', async () => {
    const flags = await loadRegionalFlagCatalogue();
    expect(flags.length).toBeGreaterThan(400);
    expect(new Set(flags.map((f) => f.id)).size).toBe(flags.length);
    expect(flags.some((f) => /^region:esp:/.test(f.id))).toBe(true);
    expect(flags.some((f) => /^region:usa:/.test(f.id))).toBe(true);
    for (const flag of flags) {
      expect(flag.group, flag.id).toBe('region');
      expect(flag.id, flag.id).toMatch(/^region:[a-z]{3}:[a-z0-9-]+$/);
      expect(flag.country, flag.id).toMatch(/^[A-Z]{3}$/);
      expect(flag.id.startsWith(`region:${flag.country.toLowerCase()}:`), flag.id).toBe(true);
      expect(flag.name.length, flag.id).toBeGreaterThan(0);
      expect(flag.nameLocal.length, flag.id).toBeGreaterThan(0);
      if (flag.zoneCode !== undefined) expect(flag.zoneCode, flag.id).toMatch(/^[A-Z]{3}-/);
      const bytes = Uint8Array.from(atob(flag.png), (c) => c.charCodeAt(0));
      const decoded = await decodeRgbaPng(bytes, inflate);
      if (!decoded.ok) throw new Error(`${flag.id} does not decode`);
      expect(decoded.value.data.length, flag.id).toBe(10_752);
      expect(isCatalogueFlag(await sha256Hex(decoded.value.data), flag.licence), flag.id).toBe(true);
    }
  }, 30_000);

  it('a regional entry written as `catalogue` passes checkFlagProvenance', async () => {
    const flags = await loadRegionalFlagCatalogue();
    for (const id of ['region:esp:cataluna', 'region:esp:albacete', 'region:usa:texas', 'region:deu:berlin']) {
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

  it('offers CC BY / CC BY-SA regional flags with author, licence deed and Commons source', async () => {
    const flags = await loadRegionalFlagCatalogue();
    const attributed = flags.filter((f) => f.licence.startsWith('CC-BY'));
    expect(attributed.length).toBeGreaterThan(100);
    const spain = attributed.filter((f) => f.country === 'ESP');
    expect(spain.length).toBeGreaterThanOrEqual(28);
    for (const flag of spain) {
      expect(flag.licenceUrl, flag.id).toMatch(/^https:\/\/creativecommons\.org\/licenses\/(by|by-sa)\/\d\.\d\/$/);
      expect(flag.sourceUrl, flag.id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(flag.author.length, flag.id).toBeGreaterThan(0);
    }
  });
});
