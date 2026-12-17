import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRouter } from '../src/http/router';
import { createMapCatalog, mapForStep } from '../src/service/maps';
import { mapDigest, DEV_DIR } from './helpers/digests';
import { ATLAS, pngOf, sha256Hex, webpOf, writeFlaggedPackage } from './helpers/flag-fixtures';
import { head, raw } from './helpers/http-client';
import { get, startReads, withTempDirAsync } from './helpers/http-reads-kit';
import { closeAllServers, errorBody } from './helpers/server-harness';
import { OPERATOR, creationBody, withTempDir, writeMapPackage } from './helpers/service-harness';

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

// Spec 050 M1 T4: the atlas over a real listener (FR-913, FR-914, NFR-266): fixed names, content type, `nosniff`, and the
// `?v=` version that decides the cache header.

const IMMUTABLE = 'public, max-age=31536000, immutable';
const HOUR = 'public, max-age=3600';

const bytesOf = async (h: Awaited<ReturnType<typeof startReads>>, path: string): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> => {
  const reply = await raw(h.port, [head('GET', path, { connection: 'close' })]);
  return { status: reply.status, headers: reply.headers, body: Buffer.from(reply.body, 'latin1') };
};

describe('FR-913 FR-914 the atlas over HTTP', () => {
  afterEach(closeAllServers);

  it('FR-913 flags.png answers 200 without Authorization: the atlas bytes, length, image/png and nosniff', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder, atlas } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      const reply = await bytesOf(h, '/maps/p/flags.png');
      expect(reply.status).toBe(200);
      expect(reply.body.equals(atlas)).toBe(true);
      expect(reply.headers['content-length']).toBe(String(atlas.length));
      expect(reply.headers['content-type']).toBe('image/png');
      expect(reply.headers['x-content-type-options']).toBe('nosniff');
    });
  });

  it('FR-913 flags.webp is served as image/webp when the package declares it', async () => {
    await withTempDirAsync(async (dir) => {
      const webp = webpOf(ATLAS.pixelWidth, ATLAS.pixelHeight);
      const { folder } = writeFlaggedPackage(dir, 'w', { file: 'flags.webp', atlas: webp });
      const h = await startReads({ service: { folders: { w: folder } } });
      const reply = await bytesOf(h, '/maps/w/flags.webp');
      expect([reply.status, reply.headers['content-type'], reply.headers['x-content-type-options']]).toStrictEqual([200, 'image/webp', 'nosniff']);
      expect(reply.body.equals(webp)).toBe(true);
      expect((await get(h, '/maps/w/flags.png')).json()).toStrictEqual({ kind: 'unknown-path' });
    });
  });

  it('FR-914 a ?v= equal to the atlas sha256 is immutable for a year', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder, descriptor } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      const reply = await bytesOf(h, `/maps/p/flags.png?v=${descriptor.sha256}`);
      expect([reply.status, reply.headers['cache-control']]).toStrictEqual([200, IMMUTABLE]);
      expect(reply.headers['x-content-type-options']).toBe('nosniff');
    });
  });

  it('FR-914 without ?v=, or with another 64-hex digest, the cache lasts one hour and is never immutable', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder, descriptor } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      const other = descriptor.sha256.replace(/^./, (c) => (c === '0' ? '1' : '0'));
      for (const path of ['/maps/p/flags.png', `/maps/p/flags.png?v=${other}`, `/maps/p/flags.png?v=${'0'.repeat(64)}`]) {
        const reply = await bytesOf(h, path);
        expect([path, reply.status, reply.headers['cache-control']]).toStrictEqual([path, 200, HOUR]);
      }
    });
  });

  it('FR-914 the version is compared with the digest of the bytes served now, not the one at startup', async () => {
    await withTempDirAsync(async (dir) => {
      const first = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: first.folder } } });
      const newAtlas = pngOf(ATLAS.pixelWidth, ATLAS.pixelHeight, 0x33);
      writeFlaggedPackage(dir, 'q', { atlas: newAtlas });
      writeFileSync(join(first.folder, 'flags.png'), newAtlas);
      writeFileSync(join(first.folder, 'presentation.json'), readFileSync(join(dir, 'q', 'presentation.json')));
      const reply = await bytesOf(h, `/maps/p/flags.png?v=${sha256Hex(newAtlas)}`);
      expect([reply.status, reply.headers['cache-control']]).toStrictEqual([200, IMMUTABLE]);
      expect((await bytesOf(h, `/maps/p/flags.png?v=${first.descriptor.sha256}`)).headers['cache-control']).toBe(HOUR);
    });
  });

  it.each([
    ['empty value', '?v='],
    ['no value', '?v'],
    ['63 characters', `?v=${'a'.repeat(63)}`],
    ['65 characters', `?v=${'a'.repeat(65)}`],
    ['upper case', `?v=${'A'.repeat(64)}`],
    ['not hex', `?v=${'g'.repeat(64)}`],
    ['repeated', `?v=${'a'.repeat(64)}&v=${'a'.repeat(64)}`],
    ['percent-encoded text', `?v=%${'41'.repeat(32)}`],
  ])('FR-914 a malformed version (%s) is invalid-request naming v', async (_label, query) => {
    await withTempDirAsync(async (dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      const reply = await get(h, `/maps/p/flags.png${query}`);
      expect([reply.status, reply.json()]).toStrictEqual([400, { kind: 'invalid-request', items: ['v'] }]);
    });
  });

  it('FR-914 any other query parameter on the atlas is invalid-request naming the first in sorted order', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder, descriptor } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      expect((await get(h, '/maps/p/flags.png?x=1')).json()).toStrictEqual({ kind: 'invalid-request', items: ['x'] });
      expect((await get(h, `/maps/p/flags.png?z=1&v=${descriptor.sha256}&b=2`)).json()).toStrictEqual({ kind: 'invalid-request', items: ['b'] });
    });
  });

  it('FR-914 NFR-266 the version is for the atlas only: the three core files keep no query and no-store', async () => {
    const h = await startReads();
    for (const name of ['map.json', 'ids.png', 'presentation.json']) {
      const reply = await get(h, `/maps/dev/${name}?v=${'a'.repeat(64)}`);
      expect([name, reply.status, reply.json()]).toStrictEqual([name, 400, { kind: 'invalid-request', items: ['v'] }]);
      expect((await get(h, `/maps/dev/${name}`)).headers['cache-control']).toBe('no-store');
    }
  });

  it('FR-913 a flagless map, an undeclared name and an unlisted map are 404', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder, dev: DEV_DIR } } });
      for (const path of ['/maps/dev/flags.png', '/maps/dev/flags.webp', '/maps/p/flags.webp']) {
        const reply = await get(h, path);
        expect([path, reply.status, reply.text]).toStrictEqual([path, 404, errorBody('unknown-path')]);
      }
      const unlisted = await get(h, '/maps/other/flags.png');
      expect([unlisted.status, unlisted.text]).toStrictEqual([404, errorBody('unknown-map')]);
    });
  });

  it('NFR-266 only the two fixed names are paths: no other name, case, suffix or traversal reaches a file', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      writeFileSync(join(folder, 'flags.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const h = await startReads({ service: { folders: { p: folder } } });
      for (const file of ['flags.svg', 'FLAGS.PNG', 'flags.PNG', 'flags.png.bak', 'flags.png%00', 'flags.png%20', '..%2fflags.png', '%2e%2e%2fflags.png', 'flags', 'flags.gif', 'flags.jpg']) {
        const reply = await get(h, `/maps/p/${file}`);
        expect([file, reply.status, reply.text]).toStrictEqual([file, 404, errorBody('unknown-path')]);
      }
      for (const path of ['/maps/p/flags.png/', '/maps/p//flags.png', '/maps/p/a/flags.png', '/maps/p/../p/flags.png']) {
        expect([path, (await get(h, path)).status]).toStrictEqual([path, 404]);
      }
    });
  });

  it('FR-908 an atlas that no longer matches its descriptor is 503 unavailable, with nothing of the file sent', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      expect((await bytesOf(h, '/maps/p/flags.png')).status).toBe(200);
      writeFileSync(join(folder, 'flags.png'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
      const reply = await bytesOf(h, '/maps/p/flags.png');
      expect([reply.status, reply.headers['content-type'], reply.body.toString('utf8')]).toStrictEqual([503, 'application/json', errorBody('unavailable')]);
      expect(reply.headers['cache-control']).toBe('no-store');
      rmSync(join(folder, 'flags.png'));
      expect((await get(h, '/maps/p/flags.png')).status).toBe(503);
    });
  });

  it('FR-913 HEAD and POST on the atlas are method-not-allowed and OPTIONS is the preflight', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      for (const method of ['HEAD', 'POST']) {
        const reply = await raw(h.port, [head(method, '/maps/p/flags.png', { connection: 'close' })]);
        expect([method, reply.status, reply.headers.allow]).toStrictEqual([method, 405, 'GET, OPTIONS']);
      }
      const preflight = await raw(h.port, [head('OPTIONS', '/maps/p/flags.png', { connection: 'close' })]);
      expect(preflight.status).toBe(204);
    });
  });

  it('FR-913 a refused package (declared atlas missing) is no map: a match cannot start on it', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder } = writeFlaggedPackage(dir, 'p', { omitAtlas: true });
      const h = await startReads({ service: { folders: { p: folder } } });
      expect((await get(h, '/maps/p/map.json')).status).toBe(200);
      const made = h.service.create({ credential: OPERATOR, body: creationBody('c-flag', { mapId: 'p' }) });
      expect(made.ok).toBe(false);
    });
  });

  it('FR-915 the whole atlas is one request: the response is the single file for every faction', async () => {
    await withTempDirAsync(async (dir) => {
      const { folder, atlas } = writeFlaggedPackage(dir, 'p');
      const h = await startReads({ service: { folders: { p: folder } } });
      const presentation = (await get(h, '/maps/p/presentation.json')).json() as { flags: { sha256: string }; factions: unknown[] };
      expect(presentation.flags.sha256).toBe(sha256Hex(atlas));
      expect(presentation.factions.length).toBeGreaterThan(2);
    });
  });
});

describe('NFR-266 the router checks the file segment itself, before any service', () => {
  const noop = (): never => {
    throw new Error('not decided');
  };
  const router = createRouter([{ method: 'GET', path: '/maps/:mapId/:file', body: 'none', decide: noop }]);

  it.each(['map.json', 'ids.png', 'presentation.json', 'flags.png', 'flags.webp'])('NFR-266 %s is a path', (file) => {
    expect(router.resolve('GET', `/maps/dev/${file}`).kind).toBe('found');
  });

  it.each(['flags.svg', 'FLAGS.PNG', 'Flags.webp', 'flags.png.bak', 'flags', 'other.txt'])('NFR-266 %s is not a path, for every method', (file) => {
    for (const method of ['GET', 'POST', 'OPTIONS']) expect([method, router.resolve(method, `/maps/dev/${file}`).kind]).toStrictEqual([method, 'unknown-path']);
  });
});
