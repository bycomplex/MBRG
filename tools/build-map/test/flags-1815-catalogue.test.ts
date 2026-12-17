import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { packFlagAtlas } from '../src/core/flag-atlas';
import { parseCuration } from '../src/importer/curation';
import { pngRgbaCodec } from '../src/io/png-codec';

// Spec 050 follow-up (rule D8): the c. 1815 flag catalogue and the `world-1815` curation that maps its factions to it.
// The map package itself is not in the repository (the source data is GPL-3.0 and pinned by commit + SHA-256 in the
// README), so these tests cover everything the repository owns: provenance, rasters, mapping and the packed atlas.

const here = dirname(fileURLToPath(import.meta.url));
const data = join(here, '..', 'data');
const catalogueDir = join(data, 'flags-1815');
const curationFile = join(data, 'world-1815', 'curation.json');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface Entry {
  key: string;
  factions: string[];
  name: string;
  file: string;
  period: string;
  evidence: string;
  origin?: 'own-work';
  source: string;
  sourceFile: string;
  sourceSha1?: string;
  sourceTimestamp?: string;
  licence: string;
  licenceUrl: string;
  attribution: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
}
interface Manifest {
  generated: string;
  licenceAudit: string;
  source: string;
  raster: { width: number; height: number; fit: string };
  count: number;
  flags: Entry[];
}

const manifest = JSON.parse(readFileSync(join(catalogueDir, 'manifest.json'), 'utf8')) as Manifest;
const curationBytes = new Uint8Array(readFileSync(curationFile));
const curationJson = JSON.parse(readFileSync(curationFile, 'utf8')) as { primary: string; params: { tiling: { names: { file: string } } } };
const parsed = parseCuration(curationBytes, 'curation.json');
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe('rule D8 the c. 1815 flag catalogue and its provenance', () => {
  it('every entry is a Public domain or CC0 Commons file (or CC0 own work) with source, period, documented use and SHA-256', () => {
    expect(manifest.count).toBe(15);
    expect(manifest.flags).toHaveLength(15);
    expect(manifest.licenceAudit).toContain('no CC BY(-SA), GFDL, GPL or OGL category or template');
    expect(manifest.source).toContain('Wikimedia Commons');
    expect(manifest.raster).toStrictEqual({ width: 64, height: 42, fit: 'contain, transparent padding, aspect preserved' });
    for (const entry of manifest.flags) {
      expect(entry.key, entry.name).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
      expect(entry.file).toBe(`${entry.key}.png`);
      if (entry.origin === 'own-work') {
        // Drawn by build-catalogue.mjs from a documented decree: no third-party image, so no Commons source or attribution duty.
        expect(entry.source, entry.key).toBe('own work');
        expect(entry.sourceFile, entry.key).toContain('build-catalogue.mjs');
        expect(entry.licence, entry.key).toBe('CC0 (own work)');
        expect(entry.sourceSha1, entry.key).toBeUndefined();
      } else {
        expect(entry.source).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
        expect(entry.sourceFile).toMatch(/^File:/);
        expect(entry.sourceSha1, entry.key).toMatch(/^[0-9a-f]{40}$/);
        expect(entry.licence, entry.key).toMatch(/^(Public domain|CC0)/);
      }
      expect(entry.licence).not.toMatch(/CC BY|OGL|GFDL|GPL/i);
      expect(entry.attribution.length, entry.key).toBeGreaterThan(0);
      expect(entry.period.length, entry.key).toBeGreaterThan(0);
      expect(entry.evidence.length, entry.key).toBeGreaterThan(20);
      expect(entry.factions.length, entry.key).toBeGreaterThan(0);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect([entry.width, entry.height]).toStrictEqual([64, 42]);
    }
    expect(new Set(manifest.flags.map((e) => e.key)).size).toBe(15);
    expect(manifest.flags.filter((e) => e.origin === 'own-work').map((e) => e.key)).toStrictEqual(['esp']);
  });

  it('the folder holds exactly the manifest, the provenance note, the builder script and the 15 rasters', () => {
    expect(readdirSync(catalogueDir).sort()).toStrictEqual(['PROVENANCE.md', 'build-catalogue.mjs', 'manifest.json', ...manifest.flags.map((e) => e.file)].sort());
  });

  it('every raster is a 64 x 42 RGBA PNG matching its manifest SHA-256 and size', () => {
    for (const entry of manifest.flags) {
      const bytes = new Uint8Array(readFileSync(join(catalogueDir, entry.file)));
      expect(sha256(bytes), entry.key).toBe(entry.sha256);
      expect(bytes.length, entry.key).toBe(entry.bytes);
      const decoded = pngRgbaCodec.decode(bytes);
      if (!decoded.ok) throw new Error(`${entry.key} does not decode`);
      expect([decoded.value.width, decoded.value.height], entry.key).toStrictEqual([64, 42]);
    }
  });

  it('PROVENANCE.md records the source, the licence policy, the omitted factions and the manifest', () => {
    const note = readFileSync(join(catalogueDir, 'PROVENANCE.md'), 'utf8');
    for (const text of ['Wikimedia Commons', 'Public domain', 'manifest.json', '64 x 42', 'world-1815', 'D8', 'Spain', 'Prussia', 'Switzerland', 'CC-BY-SA']) {
      expect(note, text).toContain(text);
    }
  });
});

describe('the world-1815 curation in the repository', () => {
  it('is a valid curation with repo-relative sources and a flags block pointing at the catalogue', () => {
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    expect(curationJson.primary).toBe('source/world_1815.keyed.geojson');
    expect(parsed.value.flags?.catalogue).toBe('../flags-1815');
    expect(existsSync(resolve(dirname(curationFile), curationJson.params.tiling.names.file))).toBe(true);
    expect(existsSync(resolve(dirname(curationFile), parsed.value.flags!.catalogue))).toBe(true);
  });

  it('maps exactly the factions the manifest names, each to its own flag key (nothing else gets a flag)', () => {
    if (!parsed.ok || parsed.value.flags === undefined) throw new Error('curation flags missing');
    const mapping = parsed.value.flags.mapping;
    const expected = new Map<string, string>();
    for (const entry of manifest.flags) for (const faction of entry.factions) expected.set(faction, entry.key);
    expect(new Map(mapping)).toStrictEqual(expected);
    expect(mapping.size).toBe(17);
    // Sovereign states and empires only (D8): colonies, princely states and the Aboriginal groups stay flagless.
    for (const flagless of ['Prussia', 'Switzerland', 'Japan', 'Goa', 'Cape Colony', 'Warlpiri', 'Dutch East Indies']) {
      expect(mapping.has(flagless), flagless).toBe(false);
    }
  });

  it('packs deterministically into the 15-slot atlas that production receives (SHA-256 of flags.png)', () => {
    if (!parsed.ok || parsed.value.flags === undefined) throw new Error('curation flags missing');
    const mapping = parsed.value.flags.mapping;
    const seen = new Set<string>();
    const sources = [...mapping.keys()]
      .sort(compare)
      .map((faction) => mapping.get(faction)!)
      .filter((key) => !seen.has(key) && seen.add(key))
      .map((key) => ({ key, bytes: new Uint8Array(readFileSync(join(catalogueDir, `${key}.png`))) }));
    const packed = packFlagAtlas(sources, pngRgbaCodec);
    if (!packed.ok) throw new Error(JSON.stringify(packed.errors));
    expect(packed.value.descriptor).toStrictEqual({ file: 'flags.png', width: 64, height: 42, columns: 15, count: 15, sha256: sha256(packed.value.bytes) });
    expect(packed.value.descriptor.sha256).toBe('46592dc13a9f85f0c5a387d9560864edbd8f0fafcf33a725803133f1739dc24e');
    // First use in faction-key order: "Austrian Empire" first, "United States" last; the shared keys use one slot.
    expect(packed.value.slots.get('aut')).toBe(0);
    expect(packed.value.slots.get('usa')).toBe(14);
    expect(packed.value.slots.size).toBe(15);
  });
});
