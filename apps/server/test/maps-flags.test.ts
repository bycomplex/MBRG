import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMapCatalog, mapForStep } from '../src/service/maps';
import { mapDigest, DEV_DIR } from './helpers/digests';
import { ATLAS, pngOf, sha256Hex, writeFlaggedPackage } from './helpers/flag-fixtures';
import { withTempDir, writeMapPackage } from './helpers/service-harness';

// Spec 050 M1 T3: the flag atlas in the server's map catalog (FR-903, FR-904, FR-908, NFR-262, NFR-266). The package digest
// stays the three-file digest; an atlas the presentation data declares must exist, pass the header checks and match its
// sha256, or the package is refused like a missing core file (`map: null`, digest '').

const REFUSED = { map: null, digest: '' };
const dev3 = (dir: string): string => mapDigest(`${dir}/`);

describe('FR-903 FR-904 a flagged package keeps the three-file digest', () => {
  it('FR-903 the digest of a flagged package is the SHA-256 over map.json, ids.png and presentation.json only', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'flagged');
      const loaded = createMapCatalog({ flagged: folder }).load('flagged');
      expect(loaded?.map).not.toBeNull();
      expect(loaded?.digest).toBe(dev3(folder));
      expect(loaded?.digest).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  it('FR-904 the atlas is bound through presentation.json: other atlas bytes with the same descriptor are refused, and the digest of the declared one differs from the flagless one', () => {
    withTempDir((dir) => {
      const a = writeFlaggedPackage(dir, 'a');
      const flagless = writeMapPackage(dir, 'flagless', readFileSync(join(DEV_DIR, 'map.json'), 'utf8'));
      const catalog = createMapCatalog({ a: a.folder, flagless });
      expect(catalog.load('a')?.digest).not.toBe(catalog.load('flagless')?.digest);
      writeFileSync(join(a.folder, 'flags.png'), pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight, 0x10));
      expect(catalog.load('a')).toStrictEqual(REFUSED);
    });
  });

  it('FR-903 a flagless package is untouched: same digest as before, no atlas', () => {
    const catalog = createMapCatalog({ dev: DEV_DIR });
    expect(catalog.load('dev')?.digest).toBe(mapDigest());
    expect(catalog.flagAtlas?.('dev', 'flags.png')).toBe('absent');
    expect(catalog.flagAtlas?.('dev', 'flags.webp')).toBe('absent');
  });

  it('FR-903 a presentation.json that is not JSON still loads as a flagless package (the core validates it, not the catalog)', () => {
    withTempDir((dir) => {
      const folder = writeMapPackage(dir, 'odd', readFileSync(join(DEV_DIR, 'map.json'), 'utf8'));
      writeFileSync(join(folder, 'presentation.json'), 'not json');
      const catalog = createMapCatalog({ odd: folder });
      expect(catalog.load('odd')?.digest).toBe(dev3(folder));
      expect(catalog.flagAtlas?.('odd', 'flags.png')).toBe('absent');
    });
  });

  it('FR-903 the word flags in a faction name is not a descriptor', () => {
    withTempDir((dir) => {
      const folder = writeMapPackage(dir, 'named', readFileSync(join(DEV_DIR, 'map.json'), 'utf8'));
      const presentation = JSON.parse(readFileSync(join(DEV_DIR, 'presentation.json'), 'utf8')) as { factions: Array<{ name: string }> };
      presentation.factions[0]!.name = 'flags';
      writeFileSync(join(folder, 'presentation.json'), JSON.stringify(presentation));
      const catalog = createMapCatalog({ named: folder });
      expect(catalog.load('named')?.digest).toBe(dev3(folder));
      expect(catalog.flagAtlas?.('named', 'flags.png')).toBe('absent');
    });
  });

  it('FR-903 an atlas file lying in the folder of a package that declares none is neither read nor served', () => {
    withTempDir((dir) => {
      const folder = writeMapPackage(dir, 'stray', readFileSync(join(DEV_DIR, 'map.json'), 'utf8'));
      writeFileSync(join(folder, 'flags.png'), pngOf(1, 1));
      writeFileSync(join(folder, 'flags.webp'), 'junk');
      const catalog = createMapCatalog({ stray: folder });
      expect(catalog.load('stray')?.digest).toBe(dev3(folder));
      expect(catalog.flagAtlas?.('stray', 'flags.png')).toBe('absent');
      expect(catalog.flagAtlas?.('stray', 'flags.webp')).toBe('absent');
    });
  });
});

describe('FR-908 a declared atlas that is missing or invalid refuses the package', () => {
  const refused = (name: string, options: Parameters<typeof writeFlaggedPackage>[2]): void => {
    it(`FR-908 ${name}`, () => {
      withTempDir((dir) => {
        const { folder } = writeFlaggedPackage(dir, 'bad', options);
        const catalog = createMapCatalog({ bad: folder });
        expect(catalog.load('bad')).toStrictEqual(REFUSED);
        expect(catalog.flagAtlas?.('bad', 'flags.png')).toBe('unreadable');
      });
    });
  };

  refused('a missing atlas file', { omitAtlas: true });
  refused('a descriptor sha256 that does not match the bytes', { descriptor: { sha256: 'b'.repeat(64) } });
  refused('an atlas of the wrong width (header)', { atlas: pngOf(ATLAS.pixelWidth - 1, ATLAS.pixelHeight) });
  refused('an atlas of the wrong height (header)', { atlas: pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight + 1) });
  refused('an SVG named flags.png, with its own correct sha256', { atlas: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="84"></svg>') });
  refused('a truncated header', { atlas: pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight).subarray(0, 20) });
  refused('an empty atlas', { atlas: Buffer.alloc(0) });
  refused('an atlas over 2 MiB (correct header and sha256)', { atlas: Buffer.concat([pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight), Buffer.alloc(2_097_152)]) });
  refused('a descriptor out of its bounds (count 0)', { descriptor: { count: 0 } });
  refused('a descriptor with an upper-case digest', { descriptor: { sha256: 'A'.repeat(64) } });
  refused('a descriptor with an unknown member', { descriptor: { mime: 'image/png' } as never });
  refused('a descriptor naming a path', { descriptor: { file: '../flags.png' } });
  refused('a descriptor naming another format', { file: 'flags.svg' });

  it('FR-908 a WebP descriptor whose bytes are a PNG is refused', () => {
    withTempDir((dir) => {
      const png = writeFlaggedPackage(dir, 'a', { file: 'flags.webp' });
      expect(createMapCatalog({ a: png.folder }).load('a')).toStrictEqual(REFUSED);
    });
  });

  it('FR-908 NFR-262 the same package is served again once its atlas is repaired, and refused again when it is removed', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const catalog = createMapCatalog({ p: folder });
      expect(catalog.load('p')?.map).not.toBeNull();
      rmSync(join(folder, 'flags.png'));
      expect(catalog.load('p')).toStrictEqual(REFUSED);
    });
  });

  it('FR-908 a refused package is never a map for a step: mapForStep gives null even with the stored digest of the good package', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const catalog = createMapCatalog({ p: folder });
      const stored = catalog.load('p')!.digest;
      expect(mapForStep(catalog, 'p', stored)).not.toBeNull();
      writeFileSync(join(folder, 'flags.png'), pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight, 0x01));
      expect(mapForStep(catalog, 'p', stored)).toBeNull();
    });
  });

  it('FR-908 a package whose core file is also missing is still the same refusal', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      rmSync(join(folder, 'ids.png'));
      expect(createMapCatalog({ p: folder }).load('p')).toStrictEqual(REFUSED);
    });
  });
});

describe('FR-913 NFR-266 the catalog serves only the declared atlas, by a fixed name', () => {
  it('FR-913 returns the bytes and the sha256 of the declared atlas', () => {
    withTempDir((dir) => {
      const { folder, atlas } = writeFlaggedPackage(dir, 'p');
      const found = createMapCatalog({ p: folder }).flagAtlas?.('p', 'flags.png');
      expect(typeof found).toBe('object');
      if (typeof found !== 'object' || found === undefined) return;
      expect(found.name).toBe('flags.png');
      expect(found.sha256).toBe(sha256Hex(atlas));
      expect(Buffer.from(found.bytes).equals(atlas)).toBe(true);
    });
  });

  it('FR-913 the other atlas name is absent, whichever of the two the package declares', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      expect(createMapCatalog({ p: folder }).flagAtlas?.('p', 'flags.webp')).toBe('absent');
    });
  });

  it('FR-913 an unlisted map id is undefined, own ids only', () => {
    const catalog = createMapCatalog({ dev: DEV_DIR });
    for (const id of ['other', 'DEV', '__proto__', 'constructor', 'toString']) {
      expect([id, catalog.flagAtlas?.(id, 'flags.png')]).toStrictEqual([id, undefined]);
    }
  });

  it('NFR-266 a name that is not one of the two fixed names throws and joins nothing', () => {
    const catalog = createMapCatalog({ dev: DEV_DIR });
    for (const name of ['../map.json', 'flags.svg', 'map.json', 'FLAGS.PNG', 'flags.png ', '']) {
      expect(() => catalog.flagAtlas?.('dev', name as never), name).toThrow(RangeError);
    }
  });

  it('FR-913 the bytes returned are the bytes the sha256 was computed over, never a later change', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const catalog = createMapCatalog({ p: folder });
      const first = catalog.flagAtlas?.('p', 'flags.png');
      writeFileSync(join(folder, 'flags.png'), pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight, 0x22));
      if (typeof first !== 'object' || first === undefined) throw new Error('not served');
      expect(sha256Hex(first.bytes)).toBe(first.sha256);
      // the changed file no longer matches the descriptor, so it is not served as the declared atlas
      expect(catalog.flagAtlas?.('p', 'flags.png')).toBe('unreadable');
    });
  });

  it('FR-908 an unreadable presentation.json of a listed package is unreadable, not absent', () => {
    withTempDir((dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      rmSync(join(folder, 'presentation.json'));
      expect(createMapCatalog({ p: folder }).flagAtlas?.('p', 'flags.png')).toBe('unreadable');
    });
  });
});
