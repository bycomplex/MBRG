import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { StepKind } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import { createBoundMaps, createMapCatalog } from '../src/service/maps';
import { createMatchService } from '../src/service/matches';
import type { MatchService } from '../src/service/matches';
import type { UserMapVolume } from '../src/service/user-map-files';
import { openStore } from '../src/store/sqlite';
import type { Store } from '../src/store/store';
import { withRawDb } from './helpers/db-scan';
import { MAP_ID, OWNER, rowPackage, seedVersion, versionId, volumeIn, writeVersion } from './helpers/private-match-kit';
import { OPERATOR, creationBody, serviceHarness, withTempDir } from './helpers/service-harness';
import type { Harness, HarnessOptions } from './helpers/service-harness';

// Spec 052 T2.1 (FR-971, FR-974, FR-985): a match on a private map is stepped with the version it is bound to, whatever the
// map has become since; a missing or altered version halts it with `map-changed`; predefined maps are read as before.

const PKG = rowPackage(4);
const DEV_FOLDER = join(__dirname, '../../../maps/dev');

interface Bound {
  readonly h: Harness;
  readonly id: string;
  readonly volume: UserMapVolume;
}

/** A match on version 1 of the map. It is created through a catalog that lists the folder, then bound like T2.2 binds it. */
function boundMatch(dir: string, options: HarnessOptions = {}): Bound {
  const volume = volumeIn(dir);
  const h = serviceHarness({ folders: { [MAP_ID]: volume.versionDir(MAP_ID, versionId(1)) }, ...options });
  seedVersion(h.store, volume, { pkg: PKG });
  const out = h.service.create({ credential: OPERATOR, body: creationBody('c-1', { mapId: MAP_ID, timing: 'manual' }) });
  if (!out.ok) throw new Error(`creation failed: ${JSON.stringify(out.error)}`);
  h.store.transaction(() => h.store.bindMatchVersion(out.reply.matchId, versionId(1)));
  return { h, id: out.reply.matchId, volume };
}

/** The service a process would build now: the predefined catalog does not list the private map. */
const serviceOver = (m: Bound, store: Store = m.h.store, cache = createBoundMaps(m.volume.versionDir)): MatchService =>
  createMatchService({ store, clock: m.h.clock, maps: createMapCatalog({ dev: DEV_FOLDER }), boundMaps: cache, settings: m.h.settings });

const advance = (service: MatchService, id: string, round: number, step: StepKind): boolean => service.advance({ credential: OPERATOR, matchId: id, body: { round, step } }).ok;
const round = (service: MatchService, id: string, k: number): boolean => advance(service, id, k, 'phase-1-close') && advance(service, id, k, 'phase-2-close') && advance(service, id, k, 'application');
const stageOf = (m: Bound): { stage: string; reason: unknown } => {
  const view = m.h.store.getMatch(m.id)!.match;
  return { stage: view.stage, reason: view.haltReason };
};
const HALTED = { stage: 'halted', reason: 'map-changed' };

describe('a match bound to a version of a private map (FR-971, FR-974)', () => {
  it('steps to the end after two later versions of the map', () => {
    withTempDir((dir) => {
      const m = boundMatch(dir);
      const service = serviceOver(m);
      expect(round(service, m.id, 1)).toBe(true);
      seedVersion(m.h.store, m.volume, { pkg: rowPackage(6), number: 2 });
      seedVersion(m.h.store, m.volume, { pkg: rowPackage(8), number: 3 });
      // A new process (nothing cached) reads version 1 again, not the active version 3.
      const restarted = serviceOver(m);
      expect(round(restarted, m.id, 2)).toBe(true);
      expect(round(restarted, m.id, 3)).toBe(true);
      expect(stageOf(m).stage).toBe('finished');
      m.h.close();
    });
  });

  it.each([
    ['a missing file', (folder: string) => rmSync(join(folder, 'ids.png'))],
    ['an altered file', (folder: string) => appendFileSync(join(folder, 'presentation.json'), ' ')],
    ['a missing folder', (folder: string) => rmSync(folder, { recursive: true })],
  ])('halts with map-changed on %s', (_, damage) => {
    withTempDir((dir) => {
      const m = boundMatch(dir);
      damage(m.volume.versionDir(MAP_ID, versionId(1)));
      expect(advance(serviceOver(m), m.id, 1, 'phase-1-close')).toBe(false);
      expect(stageOf(m)).toStrictEqual(HALTED);
      m.h.close();
    });
  });

  it('halts at the start check when the bound version is gone', () => {
    withTempDir((dir) => {
      const m = boundMatch(dir);
      rmSync(m.volume.versionDir(MAP_ID, versionId(1)), { recursive: true });
      expect(serviceOver(m).start().halted).toStrictEqual([m.id]);
      expect(stageOf(m)).toStrictEqual(HALTED);
      m.h.close();
    });
  });

  it('halts when the match has no binding or the server has no volume, even with a catalog that lists the id', () => {
    withTempDir((dir) => {
      const m = boundMatch(dir);
      const listing = createMapCatalog({ [MAP_ID]: m.volume.versionDir(MAP_ID, versionId(1)) });
      const service = createMatchService({ store: m.h.store, clock: m.h.clock, maps: listing, settings: m.h.settings });
      expect(advance(service, m.id, 1, 'phase-1-close')).toBe(false);
      expect(stageOf(m)).toStrictEqual(HALTED);
      m.h.close();
    });
    withTempDir((dir) => {
      const volume = volumeIn(dir);
      const h = serviceHarness({ folders: { [MAP_ID]: writeVersion(volume, MAP_ID, versionId(1), PKG) } });
      const out = h.service.create({ credential: OPERATOR, body: creationBody('c-1', { mapId: MAP_ID, timing: 'manual' }) });
      if (!out.ok) throw new Error('creation failed');
      expect(advance(serviceOver({ h, id: out.reply.matchId, volume }), out.reply.matchId, 1, 'phase-1-close')).toBe(false);
      expect(h.store.getMatch(out.reply.matchId)!.match.stage).toBe('halted');
      h.close();
    });
  });

  it('continues a running match of a version 7 database after the migration', () => {
    withTempDir((dir) => {
      const file = join(dir, 'db.sqlite');
      const first = openStore(file);
      const h = serviceHarness({ store: first });
      const out = h.service.create({ credential: OPERATOR, body: creationBody('c-1', { timing: 'manual' }) });
      if (!out.ok) throw new Error('creation failed');
      expect(advance(h.service, out.reply.matchId, 1, 'phase-1-close')).toBe(true);
      first.close();
      withRawDb(file, (db) => {
        for (const table of ['match_map_versions', 'user_map_uploads', 'user_map_versions', 'user_maps']) db.exec(`DROP TABLE ${table}`);
        db.exec('PRAGMA user_version = 7');
      });
      const store = openStore(file);
      const again = createMatchService({ store, clock: h.clock, maps: createMapCatalog({ dev: DEV_FOLDER }), settings: h.settings });
      expect(again.start().halted).toStrictEqual([]);
      expect(advance(again, out.reply.matchId, 1, 'phase-2-close')).toBe(true);
      expect(advance(again, out.reply.matchId, 1, 'application')).toBe(true);
      store.close();
    });
  });

  it('never asks for a bound version of a match on a predefined map', () => {
    const calls: string[] = [];
    const inner = openStore(':memory:');
    const store = new Proxy(inner, {
      get(target, name) {
        calls.push(String(name));
        return Reflect.get(target, name) as unknown;
      },
    });
    const h = serviceHarness({ store });
    const out = h.service.create({ credential: OPERATOR, body: creationBody('c-1', { timing: 'manual' }) });
    if (!out.ok) throw new Error('creation failed');
    expect(advance(h.service, out.reply.matchId, 1, 'phase-1-close')).toBe(true);
    expect(calls).not.toContain('matchVersion');
    inner.close();
  });
});

describe('the cache of bound versions (4 entries, most recently used kept)', () => {
  it('reads a cached version no more and drops the least recently used one', () => {
    withTempDir((dir) => {
      const volume = volumeIn(dir);
      const store = openStore(':memory:');
      const ids = [1, 2, 3, 4, 5].map((number) => seedVersion(store, volume, { pkg: rowPackage(number + 1), number }));
      const digests = ids.map((id) => store.mapVersion(id)!.digest);
      const cache = createBoundMaps(volume.versionDir);
      const load = (i: number): unknown => cache.load({ id: ids[i]!, mapId: MAP_ID }, digests[i]!);
      for (const i of [0, 1, 2, 3]) expect(load(i)).not.toBeNull();
      expect(load(0)).not.toBeNull(); // 0 is now the most recent, 1 the oldest
      expect(load(4)).not.toBeNull(); // drops 1

      for (const id of ids) rmSync(volume.versionDir(MAP_ID, id), { recursive: true, force: true });
      expect([0, 2, 3, 4].map(load).every((map) => map !== null)).toBe(true);
      expect(load(1)).toBeNull();
      // A cached map is still checked against the digest of the match that asks.
      expect(cache.load({ id: ids[0]!, mapId: MAP_ID }, digests[2]!)).toBeNull();
      expect(store.userMap(MAP_ID)!.owner).toBe(OWNER);
      store.close();
    });
  });
});
