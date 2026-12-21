import { afterEach, describe, expect, it } from 'vitest';
import { curationJson } from '../../web/src/core/import-curation';
import { runJob } from '../../web/src/core/import-engine';
import type { JobRequest, JobResults } from '../../web/src/core/import-messages';
import { suggestImportState } from '../../web/src/core/import-form-model';
import { autoAssignColors, prepareErrors, prepareState, renameFaction } from '../../web/src/core/import-prepare';
import { createPlayNet } from '../../web/src/ui/live-net';
import { ANA, browser, signInAs } from './helpers/account-flow';
import { publicOf } from './helpers/http-reads-kit';
import { privateHarness, removeVolumes, TIMING } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import { startViewer, until } from './helpers/viewer-kit';

// Spec 052 T3.10 E2E: browser importer -> PlayNet upload -> create & play match to end -> re-import while running -> automatic promotion.
afterEach(async () => {
  await closeAllServers();
  await removeVolumes();
});

/** Small 4-territory 2x2 grid in WGS84 degrees, touching along shared edges. */
const E2E_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { codigo: 'A', nombre: 'Norte' }, geometry: { type: 'Polygon', coordinates: [[[-2, 42], [0, 42], [0, 44], [-2, 44], [-2, 42]]] } },
    { type: 'Feature', properties: { codigo: 'B', nombre: 'Este' }, geometry: { type: 'Polygon', coordinates: [[[0, 42], [2, 42], [2, 44], [0, 44], [0, 42]]] } },
    { type: 'Feature', properties: { codigo: 'C', nombre: 'Oeste' }, geometry: { type: 'Polygon', coordinates: [[[-2, 40], [0, 40], [0, 42], [-2, 42], [-2, 40]]] } },
    { type: 'Feature', properties: { codigo: 'D', nombre: 'Sur' }, geometry: { type: 'Polygon', coordinates: [[[0, 40], [2, 40], [2, 42], [0, 42], [0, 40]]] } },
  ],
});

async function runImportJob<J extends JobRequest['job']>(request: Extract<JobRequest, { job: J }>): Promise<JobResults[J]> {
  let done: JobResults[J] | undefined;
  await runJob(request, (msg) => {
    if (msg.type === 'done') done = msg.result as JobResults[J];
  });
  if (done === undefined) throw new Error('job produced no result');
  return done;
}

function fetchWithSession(session: string): typeof fetch {
  const headers = browser(session);
  return (input, init) => {
    const merged = new Headers(init?.headers);
    if (init?.credentials === 'include') {
      for (const [k, v] of Object.entries(headers)) merged.set(k, v);
    }
    return fetch(input, { ...init, headers: merged });
  };
}

describe('Spec 052 M3 E2E: import, upload, play to end, re-import while running, promotion', () => {
  it(
    'imports a GeoJSON via the browser engine, uploads via PlayNet, plays to end, re-imports while running, and promotes on finish',
    async () => {
      const { h, discord } = await privateHarness({}, true);
      const ownerSession = await signInAs(h, discord, ANA);
      const base = `http://127.0.0.1:${h.port}`;
      const net = createPlayNet({ base, fetch: fetchWithSession(ownerSession) });

      // 1. Inspect + Prepare + Convert using the exact browser import engine
      const sourceBlob = new Blob([new TextEncoder().encode(E2E_GEOJSON)], { type: 'application/geo+json' });

      const inspected = await runImportJob({ job: 'inspect', file: sourceBlob, name: 'sample.geojson' });
      expect(inspected.ok).toBe(true);
      if (!inspected.ok) throw new Error('inspect failed');

      let state = suggestImportState('sample.geojson', inspected.summary, 'Mapa E2E v1');
      state = {
        ...state,
        params: { ...state.params, side: 256, minPieceSize: 4, tiling: false },
      };

      const prep = await runImportJob({ job: 'prepare', file: sourceBlob, name: 'sample.geojson', curation: curationJson(state) });
      expect(prep.ok).toBe(true);
      if (!prep.ok) throw new Error('prepare failed');

      state = autoAssignColors(prepareState(state, prep.prepared));
      expect(prepareErrors(state, prep.prepared)).toStrictEqual([]);

      const conv1 = await runImportJob({ job: 'convert', file: sourceBlob, name: 'sample.geojson', curation: curationJson(state) });
      expect(conv1.ok).toBe(true);
      if (!conv1.ok) throw new Error('convert v1 failed');

      // 2. Upload v1 through PlayNet
      const up1 = await net.uploadOwnMap('Mapa E2E v1', [
        { name: 'map.json', bytes: conv1.package.files['map.json'] },
        { name: 'ids.png', bytes: conv1.package.files['ids.png'] },
        { name: 'presentation.json', bytes: conv1.package.files['presentation.json'] },
      ]);
      expect(up1.ok).toBe(true);
      if (!up1.ok) throw new Error(`upload v1 failed: ${up1.outcome}`);
      const mapId = up1.value.id;
      expect(up1.value.version).toBe(1);
      expect(up1.value.pending).toBeUndefined();

      const list1 = await net.ownMaps();
      expect(list1.ok && list1.value.some((m) => m.id === mapId && m.name === 'Mapa E2E v1')).toBe(true);

      // 3. Create match on own map, join, start, and open headless viewer
      const created = await net.createOnOwnMap(mapId, { timing: TIMING, requestId: 'req-e2e-1' });
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error(`create failed: ${created.outcome}`);
      const { matchId, hostToken } = created.value;

      const joined = await net.joinAsAccount(matchId, 'req-join-1');
      expect(joined.ok).toBe(true);

      const started = await net.start(matchId, hostToken, 'req-start-1');
      expect(started.ok).toBe(true);

      const viewer = startViewer({ port: h.port, matchId });
      await until(() => viewer.scene.draws.length === 1, 'initial round 0 draw');
      expect(viewer.scene.failures).toStrictEqual([]);

      // 4. Re-import while the match is running -> saved as pending version 2
      const firstFaction = state.factions[0]!;
      const stateV2 = renameFaction({ ...state, mapName: 'Mapa E2E v2' }, firstFaction.key, `${firstFaction.name} V2`);
      const conv2 = await runImportJob({ job: 'convert', file: sourceBlob, name: 'sample.geojson', curation: curationJson(stateV2) });
      expect(conv2.ok).toBe(true);
      if (!conv2.ok) throw new Error('convert v2 failed');

      const up2 = await net.uploadOwnMapVersion(mapId, 'Mapa E2E v2', [
        { name: 'map.json', bytes: conv2.package.files['map.json'] },
        { name: 'ids.png', bytes: conv2.package.files['ids.png'] },
        { name: 'presentation.json', bytes: conv2.package.files['presentation.json'] },
      ]);
      expect(up2.ok).toBe(true);
      if (!up2.ok) throw new Error(`upload v2 failed: ${up2.outcome}`);
      expect(up2.value.version).toBe(1);
      expect(up2.value.pending).toStrictEqual({ version: 2, runningMatches: 1 });

      // While pending, new match creation on this map is refused
      const blocked = await net.createOnOwnMap(mapId, { timing: TIMING, requestId: 'req-e2e-blocked' });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.outcome).toBe('map-edit-pending');

      // 5. Play match to end; viewer follows every round and finishes cleanly
      for (let round = 1; publicOf(h, matchId).stage !== 'finished'; round++) {
        for (const step of ['phase-1-close', 'phase-2-close', 'application'] as const) {
          const adv = h.base.service.advance({ credential: hostToken, matchId, body: { round, step } });
          expect(adv.ok).toBe(true);
          await until(() => viewer.model().lastSeq === publicOf(h, matchId).lastSeq, `viewer catch-up r${round} ${step}`);
        }
      }
      await until(() => viewer.model().stage === 'finished', 'viewer finished');
      expect(viewer.model().winner).toBe(publicOf(h, matchId).winner);
      expect(viewer.scene.failures).toStrictEqual([]);

      // 6. Pending version 2 is now promoted automatically
      const listAfter = await net.ownMaps();
      expect(listAfter.ok).toBe(true);
      if (!listAfter.ok) throw new Error('ownMaps after finish failed');
      const promoted = listAfter.value.find((m) => m.id === mapId);
      expect(promoted).toBeDefined();
      expect(promoted!.version).toBe(2);
      expect(promoted!.name).toBe('Mapa E2E v2');
      expect(promoted!.pending).toBeUndefined();
    },
    120_000,
  );
});
