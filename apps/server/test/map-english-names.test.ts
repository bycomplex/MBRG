import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_FILE_NAMES, MAP_NAMES_FILE } from '@mbrg/protocol';
import { englishNameProblems, withEnglishNames } from '@mbrg/shared';
import type { PresentationData } from '@mbrg/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createMapCatalog, NAMES_FILE_MAX_BYTES } from '../src/service/maps';
import { validatePackage } from '../src/service/package-validation';
import type { ValidationLimits } from '../src/service/package-validation';
import { DEV_DIR } from './helpers/digests';
import { head, raw } from './helpers/http-client';
import { advanceSteps, get, makeMatch, publicOf, startReads, withTempDirAsync } from './helpers/http-reads-kit';
import { digestOf, rowPackage } from './helpers/private-match-kit';
import { closeAllServers, errorBody } from './helpers/server-harness';
import { bytesOf, frameOf } from './helpers/user-map-kit';
import type { GridPackage } from './helpers/user-map-kit';

// English map names: the built-in maps keep their digest and get a names file of their own next to the package; uploads may
// carry optional English names in presentation.json.

afterEach(closeAllServers);

const MAPS = fileURLToPath(new URL('../../../maps/', import.meta.url));
/** The digests of the built-in maps before the English names: a change would halt their running matches. */
const DIGESTS = {
  dev: '4d1698a310b46a6507fd128dad87f20873065d44a71b2ee5a78c062eb5c1e679',
  'spain-provinces': '8b451492f6af2bc1910db0092339d74f329cf44e6ddfa646741d35674c512756',
  'world-countries': 'ce15eb716990a5006eb10da52735479d1cf85d5ed46f5aa10cc350c1b67181d0',
} as const;

const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/** A copy of the dev package with the given names file (none when undefined). */
function devCopy(dir: string, names: string | undefined): string {
  const folder = join(dir, 'map');
  mkdirSync(folder);
  for (const file of MAP_FILE_NAMES) copyFileSync(join(DEV_DIR, file), join(folder, file));
  if (names !== undefined) writeFileSync(join(folder, MAP_NAMES_FILE), names);
  return folder;
}

describe('the built-in maps', () => {
  for (const [id, digest] of Object.entries(DIGESTS)) {
    it(`${id} keeps its digest and has English names for every faction and territory`, () => {
      const folder = join(MAPS, id);
      expect(createMapCatalog({ [id]: folder }).load(id)!.digest).toBe(digest);
      const presentation = json<PresentationData>(join(folder, 'presentation.json'));
      const named = withEnglishNames(presentation, json(join(folder, MAP_NAMES_FILE)));
      expect(named).not.toBe(presentation);
      expect(named.factions.every((f) => f.nameEn !== undefined)).toBe(true);
      expect(named.territories.every((t) => t.nameEn !== undefined)).toBe(true);
      expect(englishNameProblems(named.factions, named.territories)).toStrictEqual([]);
    });
  }
});

describe('the names file and matches', () => {
  it('a match in progress advances with the names file present, corrupt, of another map, or removed', async () => {
    await withTempDirAsync(async (dir) => {
      const folder = devCopy(dir, readFileSync(join(DEV_DIR, MAP_NAMES_FILE), 'utf8'));
      const h = await startReads({ service: { folders: { dev: folder } } });
      const m = makeMatch(h);
      expect(publicOf(h, m.id).mapDigest).toBe(DIGESTS.dev);
      advanceSteps(h, m.id, 1);
      for (const content of ['{ not json', '{"v":1,"factions":[],"territories":[]}', undefined]) {
        if (content === undefined) rmSync(join(folder, MAP_NAMES_FILE));
        else writeFileSync(join(folder, MAP_NAMES_FILE), content);
        advanceSteps(h, m.id, 1);
        expect(publicOf(h, m.id).stage, String(content)).not.toBe('halted');
      }
      expect(publicOf(h, m.id).appliedRounds).toBeGreaterThan(0);
      await closeAllServers();
    });
  });
});

describe('serving the names file', () => {
  const statusAndText = async (h: Awaited<ReturnType<typeof startReads>>, path: string): Promise<[number, string]> => {
    const reply = await get(h, path);
    return [reply.status, reply.text];
  };

  it('answers the stored bytes to anyone, and no other file name', async () => {
    const h = await startReads();
    const reply = await raw(h.port, [head('GET', `/maps/dev/${MAP_NAMES_FILE}`, { connection: 'close' })]);
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe('application/json');
    expect(Buffer.from(reply.body, 'latin1').equals(readFileSync(join(DEV_DIR, MAP_NAMES_FILE)))).toBe(true);
    for (const file of ['names.json', 'names-es.json', `${MAP_NAMES_FILE}.bak`, 'NAMES-EN.json', '..%2Fnames-en.json', 'package.json']) {
      expect(await statusAndText(h, `/maps/dev/${file}`), file).toStrictEqual([404, errorBody('unknown-path')]);
    }
    expect(await statusAndText(h, `/maps/other/${MAP_NAMES_FILE}`)).toStrictEqual([404, errorBody('unknown-map')]);
    expect((await get(h, `/maps/dev/${MAP_NAMES_FILE}?x=1`)).status).toBe(400);
  });

  it('answers unknown-path for a map without one, a folder in its place or an oversized file', async () => {
    await withTempDirAsync(async (dir) => {
      const folder = devCopy(dir, undefined);
      const h = await startReads({ service: { folders: { dev: folder } } });
      const path = `/maps/dev/${MAP_NAMES_FILE}`;
      expect(await statusAndText(h, path)).toStrictEqual([404, errorBody('unknown-path')]);
      mkdirSync(join(folder, MAP_NAMES_FILE));
      expect(await statusAndText(h, path)).toStrictEqual([404, errorBody('unknown-path')]);
      rmSync(join(folder, MAP_NAMES_FILE), { recursive: true });
      writeFileSync(join(folder, MAP_NAMES_FILE), ' '.repeat(NAMES_FILE_MAX_BYTES + 1));
      expect(await statusAndText(h, path)).toStrictEqual([404, errorBody('unknown-path')]);
      await closeAllServers();
    });
  });

  it('is not a file of the match-scoped or account map routes', async () => {
    const h = await startReads();
    const m = makeMatch(h);
    expect((await get(h, `/matches/${m.id}/map/${MAP_NAMES_FILE}`)).status).toBe(404);
    expect((await get(h, `/account/maps/u-${'a'.repeat(26)}/files/${MAP_NAMES_FILE}`)).status).toBe(404);
  });
});

describe('English names in an upload', () => {
  const LIMITS: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
  type Entries = { id: number; name: string; nameEn?: unknown; shortNameEn?: unknown }[];
  const edited = (pkg: GridPackage, edit: (factions: Entries, territories: Entries) => void): GridPackage => {
    const data = JSON.parse(new TextDecoder().decode(pkg.presentation)) as { factions: Entries; territories: Entries };
    edit(data.factions, data.territories);
    return { ...pkg, presentation: bytesOf(JSON.stringify(data)) };
  };
  const pkg = rowPackage(3);

  it('leaves a package without the fields as before: same files, same digest', async () => {
    const verdict = await validatePackage(frameOf(pkg), LIMITS);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(verdict.digest).toBe(digestOf(pkg));
    expect(Buffer.from(verdict.files['presentation.json']).equals(Buffer.from(pkg.presentation))).toBe(true);
  });

  it('stores valid ones as sent', async () => {
    const named = edited(pkg, (factions, territories) => {
      factions[0]!.nameEn = 'One';
      factions[0]!.shortNameEn = 'O';
      territories[0]!.nameEn = 'Land';
      territories[1]!.nameEn = 'Land';
    });
    const verdict = await validatePackage(frameOf(named), LIMITS);
    if (!verdict.ok) throw new Error(JSON.stringify(verdict));
    expect(Buffer.from(verdict.files['presentation.json']).equals(Buffer.from(named.presentation))).toBe(true);
  });

  it('refuses a value that is no name, in a faction or a territory', async () => {
    for (const value of ['', ' One', 'x'.repeat(81), 5, null]) {
      for (const at of ['nameEn', 'shortNameEn', 'territory'] as const) {
        const bad = edited(pkg, (factions, territories) => {
          if (at === 'territory') territories[0]!.nameEn = value;
          else factions[0]![at] = value;
        });
        expect(await validatePackage(frameOf(bad), LIMITS), `${at} ${JSON.stringify(value)}`).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['invalid-english-name'] });
      }
    }
  });

  it('refuses two factions drawing one English name, or the original name of another', async () => {
    const original = (JSON.parse(new TextDecoder().decode(pkg.presentation)) as { factions: Entries }).factions[1]!.name;
    for (const values of [['Same', 'Same'], [original]]) {
      const bad = edited(pkg, (factions) => {
        values.forEach((v, i) => {
          factions[i]!.nameEn = v;
        });
      });
      expect(await validatePackage(frameOf(bad), LIMITS), values.join()).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['duplicate-english-name'] });
    }
  });
});
