import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkFlagProvenance, decodeRgbaPng, FLAG_CELL, isCatalogueFlag, validateMap } from '@mbrg/shared';
import type { FlagProvenance, FlagsDescriptor, MapData } from '@mbrg/shared';
import { getState, playRoundWithSeed, totalRounds } from '@mbrg/sim';
import type { MatchState } from '@mbrg/sim';
import type { PublicMatch } from '@mbrg/protocol';
import { loadFlagCatalogue, loadRegionalFlagCatalogue } from '../../web/src/core/flag-catalogue';
import { curationJson } from '../../web/src/core/import-curation';
import { runJob } from '../../web/src/core/import-engine';
import type { JobRequest, JobResults } from '../../web/src/core/import-messages';
import { suggestImportState } from '../../web/src/core/import-form-model';
import { autoAssignColors, prepareErrors, prepareState } from '../../web/src/core/import-prepare';
import { createImportSession, type JobPort } from '../../web/src/core/import-session';
import { ownWorkFlagProvenance } from '../../web/src/core/own-file-provenance';
import { createCommonsFlags } from '../../web/src/ui/commons-flags';
import { runFlagAtlasJob } from '../../web/src/ui/flag-atlas-pack';
import { packageFlags } from '../../web/src/ui/flag-package';
import type { PreparedFlagEntry } from '../../web/src/ui/import-flags';
import { createPlayNet } from '../../web/src/ui/live-net';
import { createCommonsClient, createCommonsVerifier } from '../src/service/commons';
import { roundSeed } from '../src/secret';
import { ANA, browser, signInAs } from './helpers/account-flow';
import { publicOf } from './helpers/http-reads-kit';
import { privateHarness, removeVolumes, TIMING } from './helpers/private-server-kit';
import { closeAllServers } from './helpers/server-harness';
import { RecordingScene, startViewer, until } from './helpers/viewer-kit';
import { createLiveNet } from '../../web/src/ui/live-net';
import type { MapFiles } from '../../web/src/ui/live-net';

// Spec 052 T4.7 E2E: a user map with one flag from each source (built-in CC BY-SA regional catalogue, built-in world
// catalogue, Wikimedia Commons search via local fake, and own-work uploaded file) prepared through real client code,
// uploaded to a real test server, opened by link and played to the end with anti-spoiler checks.

const E2E_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { codigo: 'A', nombre: 'Norte' }, geometry: { type: 'Polygon', coordinates: [[[-2, 42], [0, 42], [0, 44], [-2, 44], [-2, 42]]] } },
    { type: 'Feature', properties: { codigo: 'B', nombre: 'Este' }, geometry: { type: 'Polygon', coordinates: [[[0, 42], [2, 42], [2, 44], [0, 44], [0, 42]]] } },
    { type: 'Feature', properties: { codigo: 'C', nombre: 'Oeste' }, geometry: { type: 'Polygon', coordinates: [[[-2, 40], [0, 40], [0, 42], [-2, 42], [-2, 40]]] } },
    { type: 'Feature', properties: { codigo: 'D', nombre: 'Sur' }, geometry: { type: 'Polygon', coordinates: [[[0, 40], [2, 40], [2, 42], [0, 42], [0, 40]]] } },
  ],
});

const COMMONS_TITLE = 'File:Flag of Testland.svg';
const COMMONS_SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 42"><rect width="64" height="42" fill="#0055aa"/></svg>',
);
const COMMONS_SHA1 = createHash('sha1').update(COMMONS_SVG).digest('hex');
const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const base64ToBytes = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, 'base64'));

const inflate = async (zlib: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([zlib.slice()]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

async function rgbaFromCataloguePng(pngBase64: string): Promise<{ bytes: Uint8Array; sha256: string }> {
  const pngBytes = base64ToBytes(pngBase64);
  const decoded = await decodeRgbaPng(pngBytes, inflate);
  if (!decoded.ok) throw new Error(`catalogue PNG failed to decode: ${decoded.errors.join(', ')}`);
  return { bytes: decoded.value.data, sha256: sha256Hex(decoded.value.data) };
}

function solidCell(r: number, g: number, b: number): { bytes: Uint8Array; sha256: string } {
  const bytes = new Uint8Array(FLAG_CELL.width * FLAG_CELL.height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = r;
    bytes[i + 1] = g;
    bytes[i + 2] = b;
    bytes[i + 3] = 255;
  }
  return { bytes, sha256: sha256Hex(bytes) };
}

function createFakeCommonsFetch(calls: string[]): typeof fetch {
  const jsonResponse = (body: unknown): Response =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const uploadUrl = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag_of_Testland.svg';

  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const parsed = new URL(url);
    if (parsed.hostname === 'upload.wikimedia.org') {
      return new Response(COMMONS_SVG, {
        status: 200,
        headers: { 'content-type': 'image/svg+xml', 'content-length': String(COMMONS_SVG.byteLength) },
      });
    }
    if (parsed.hostname !== 'commons.wikimedia.org') {
      throw new Error(`unexpected outbound host in test: ${parsed.hostname}`);
    }
    if (parsed.searchParams.has('gsrsearch')) {
      return jsonResponse({
        batchcomplete: true,
        query: {
          pages: {
            101: {
              title: COMMONS_TITLE,
              index: 1,
              imageinfo: [
                {
                  url: uploadUrl,
                  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Flag_of_Testland.svg/120px.png',
                  sha1: COMMONS_SHA1,
                  extmetadata: {
                    LicenseShortName: { value: 'Public domain' },
                    Artist: { value: 'Test Author' },
                  },
                },
              ],
            },
          },
        },
      });
    }
    // Metadata / licence verification query used by both browser client and server verifier
    return jsonResponse({
      batchcomplete: true,
      query: {
        pages: [
          {
            title: COMMONS_TITLE,
            ns: 6,
            imageinfo: [
              {
                sha1: COMMONS_SHA1,
                extmetadata: {
                  LicenseShortName: { value: 'Public domain' },
                  Artist: { value: 'Test Author' },
                },
              },
            ],
            categories: [{ title: 'Category:Flags' }],
            templates: [{ title: 'Template:PD-old' }],
          },
        ],
      },
    });
  }) as typeof fetch;
}

function stubBrowserImageDecoder(): void {
  const cell = solidCell(0, 85, 170).bytes;
  vi.stubGlobal('document', {
    createElement: (tag: string): unknown => {
      if (tag === 'img') {
        return {
          naturalWidth: 64,
          naturalHeight: 42,
          setAttribute: () => undefined,
          decode: () => Promise.resolve(),
        };
      }
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: () => undefined,
            drawImage: () => undefined,
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(cell), width: w, height: h }),
          }),
        };
      }
      throw new Error(`unexpected element ${tag}`);
    },
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:e2e-commons-svg');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
}

async function runImportJob<J extends JobRequest['job']>(request: Extract<JobRequest, { job: J }>): Promise<JobResults[J]> {
  let done: JobResults[J] | undefined;
  await runJob(request, (msg) => {
    if (msg.type === 'done') done = msg.result as JobResults[J];
  });
  if (done === undefined) throw new Error('job produced no result');
  return done;
}

function createDirectSession() {
  return createImportSession((): JobPort => {
    let deliver: ((message: unknown) => void) | undefined;
    let dead = false;
    return {
      post: (request) => {
        if (request.job === 'flag-atlas') {
          void runFlagAtlasJob(request, (message) => {
            if (!dead) deliver?.(message);
          });
          return;
        }
        void runJob(request, (message) => {
          if (!dead) deliver?.(message);
        });
      },
      listen: (onMessage) => {
        deliver = onMessage as (message: unknown) => void;
      },
      end: () => {
        dead = true;
      },
    };
  });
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

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await closeAllServers();
  await removeVolumes();
});

interface PlannedRound {
  readonly round: number;
  readonly victim: number;
  readonly absorber: number;
}

function deriveOraclePlan(mapJsonBytes: Uint8Array, secret: Uint8Array): PlannedRound[] {
  const parsed = validateMap(JSON.parse(new TextDecoder().decode(mapJsonBytes)) as unknown);
  if (!parsed.ok) throw new Error('oracle map invalid');
  const map: MapData = parsed.value;
  const init = getState(map, 0, 0);
  if (!init.ok) throw new Error('oracle initial state invalid');
  let state: MatchState = init.value;
  const rounds: PlannedRound[] = [];
  const total = totalRounds(map);
  if (!total.ok) throw new Error('oracle totalRounds failed');
  for (let round = 1; round <= total.value; round++) {
    const out = playRoundWithSeed(map, state, roundSeed(secret, round));
    if (!out.ok) throw new Error(`oracle round ${round} failed`);
    rounds.push({ round, victim: out.value.record.eliminated, absorber: out.value.record.absorber });
    state = out.value.state;
  }
  return rounds;
}

function assertNoFutureLeak(
  bodies: readonly string[],
  planned: readonly PlannedRound[],
  appliedRounds: number,
  revealedVictimRound: number | undefined,
  secretHex: string,
): void {
  const byRound = new Map(planned.map((p) => [p.round, p]));
  const inspectNode = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) inspectNode(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const round = typeof obj.round === 'number' ? obj.round : typeof obj.r === 'number' ? obj.r : undefined;
    if (round !== undefined && round > appliedRounds) {
      const plan = byRound.get(round);
      if (obj.type === 'round-applied') {
        throw new Error(`secret leak: round-applied for future round ${round} (applied=${appliedRounds})`);
      }
      if (plan !== undefined) {
        if (obj.absorber === plan.absorber || obj.annexer === plan.absorber) {
          throw new Error(`secret leak: future round ${round} absorber ${plan.absorber} revealed (applied=${appliedRounds})`);
        }
        if (round !== revealedVictimRound && (obj.victim === plan.victim || obj.eliminated === plan.victim)) {
          throw new Error(`secret leak: future round ${round} victim ${plan.victim} revealed (applied=${appliedRounds})`);
        }
      }
    }
    for (const value of Object.values(obj)) inspectNode(value);
  };

  for (const raw of bodies) {
    if (raw.includes(secretHex)) {
      throw new Error(`secret leak: raw match secret appeared before finish (applied=${appliedRounds})`);
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    try {
      inspectNode(JSON.parse(trimmed) as unknown);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('secret leak:')) throw err;
    }
  }
}

class FlagRecordingScene extends RecordingScene {
  flagDescriptor: FlagsDescriptor | undefined;
  flagSlots: number[] = [];
  flagAtlasSha256: string | undefined;
  constructor(private readonly readAtlas: (descriptor: FlagsDescriptor) => Promise<Uint8Array | undefined>) {
    super();
  }
  override async open(match: PublicMatch, files?: MapFiles): Promise<{ ok: true; round: number }> {
    if (files !== undefined) {
      const pres = JSON.parse(new TextDecoder().decode(files['presentation.json'])) as {
        flags?: FlagsDescriptor;
        factions: { id: number; flag?: number }[];
      };
      this.flagDescriptor = pres.flags;
      this.flagSlots = pres.factions.map((f) => f.flag).filter((s): s is number => typeof s === 'number');
      if (pres.flags !== undefined) {
        const atlasBytes = await this.readAtlas(pres.flags);
        if (atlasBytes !== undefined) this.flagAtlasSha256 = sha256Hex(atlasBytes);
      }
    }
    return super.open(match);
  }
}

describe('Spec 052 T4.7 E2E: flagged map from all sources', () => {
  it(
    'prepares one flag per source (regional CC BY-SA, world catalogue, Commons fake, own file), uploads, plays to end, preserves credits and keeps future rounds secret',
    async () => {
      const serverCommonsCalls: string[] = [];
      const browserCommonsCalls: string[] = [];
      const commonsVerifier = createCommonsVerifier({
        client: createCommonsClient({ fetch: createFakeCommonsFetch(serverCommonsCalls) }),
        clock: { now: () => 1_700_000_000_000 },
      });

      const { h, discord } = await privateHarness({}, true, undefined, undefined, commonsVerifier);
      const ownerSession = await signInAs(h, discord, ANA);
      const base = `http://127.0.0.1:${h.port}`;
      const net = createPlayNet({ base, fetch: fetchWithSession(ownerSession) });

      // 1. Inspect, prepare and convert the 4-territory GeoJSON with the real browser engine
      const sourceBlob = new Blob([new TextEncoder().encode(E2E_GEOJSON)], { type: 'application/geo+json' });
      const inspected = await runImportJob({ job: 'inspect', file: sourceBlob, name: 'flags-e2e.geojson' });
      expect(inspected.ok).toBe(true);
      if (!inspected.ok) throw new Error('inspect failed');

      let state = suggestImportState('flags-e2e.geojson', inspected.summary, 'Mapa Banderas E2E');
      state = { ...state, params: { ...state.params, side: 256, minPieceSize: 4, tiling: false } };
      const prep = await runImportJob({ job: 'prepare', file: sourceBlob, name: 'flags-e2e.geojson', curation: curationJson(state) });
      expect(prep.ok).toBe(true);
      if (!prep.ok) throw new Error('prepare failed');

      state = autoAssignColors(prepareState(state, prep.prepared));
      expect(prepareErrors(state, prep.prepared)).toStrictEqual([]);
      expect(state.factions).toHaveLength(4);

      const conv = await runImportJob({ job: 'convert', file: sourceBlob, name: 'flags-e2e.geojson', curation: curationJson(state) });
      expect(conv.ok).toBe(true);
      if (!conv.ok) throw new Error('convert failed');

      // 2. Build one flag entry from each source through the real client modules
      const worldCatalogue = await loadFlagCatalogue();
      const regionalCatalogue = await loadRegionalFlagCatalogue();
      const regionalCcBySa = regionalCatalogue.find((f) => f.licence.startsWith('CC-BY-SA-'));
      expect(regionalCcBySa, 'at least one CC BY-SA regional flag exists').toBeDefined();
      const worldFlag = worldCatalogue.find((f) => f.id === 'world:esp') ?? worldCatalogue.find((f) => f.group === 'world');
      expect(worldFlag, 'world catalogue flag exists').toBeDefined();

      // Source A: built-in regional CC BY-SA flag
      const regEntry: PreparedFlagEntry = {
        id: regionalCcBySa!.id,
        label: regionalCcBySa!.name,
        status: 'ok',
        cell: await rgbaFromCataloguePng(regionalCcBySa!.png),
        provenance: {
          origin: 'catalogue',
          licence: regionalCcBySa!.licence,
          licenceUrl: regionalCcBySa!.licenceUrl,
          sourceUrl: regionalCcBySa!.sourceUrl,
          ...(regionalCcBySa!.author === undefined ? {} : { author: regionalCcBySa!.author }),
        },
      };

      // Source B: built-in world catalogue flag (PD/CC0)
      const worldEntry: PreparedFlagEntry = {
        id: worldFlag!.id,
        label: worldFlag!.name,
        status: 'ok',
        cell: await rgbaFromCataloguePng(worldFlag!.png),
        provenance: {
          origin: 'catalogue',
          licence: worldFlag!.licence,
          licenceUrl: worldFlag!.licenceUrl,
          sourceUrl: worldFlag!.sourceUrl,
          ...(worldFlag!.author === undefined ? {} : { author: worldFlag!.author }),
        },
      };

      // Source C: Wikimedia Commons search via the real browser client with a local fake fetch
      stubBrowserImageDecoder();
      const commonsClient = createCommonsFlags({ fetch: createFakeCommonsFetch(browserCommonsCalls) });
      const searchRes = await commonsClient.search('Testland');
      expect(searchRes.ok).toBe(true);
      if (!searchRes.ok) throw new Error('commons search failed');
      expect(searchRes.value).toHaveLength(1);
      const chosenRes = await commonsClient.choose(searchRes.value[0]!);
      expect(chosenRes.ok).toBe(true);
      if (!chosenRes.ok) throw new Error('commons choose failed');
      const commonsEntry: PreparedFlagEntry = {
        id: `commons:${COMMONS_SHA1}`,
        label: chosenRes.value.name,
        status: 'ok',
        cell: chosenRes.value.cell,
        provenance: chosenRes.value.provenance,
      };
      expect(browserCommonsCalls.every((u) => new URL(u).hostname.endsWith('wikimedia.org'))).toBe(true);

      // Source D: own uploaded file (own-work CC0)
      const ownProv = ownWorkFlagProvenance(ANA.displayName);
      expect(ownProv.ok).toBe(true);
      if (!ownProv.ok) throw new Error('own-work provenance failed');
      const ownEntry: PreparedFlagEntry = {
        id: 'own:sur',
        label: 'Sur propia',
        status: 'ok',
        cell: solidCell(200, 30, 40),
        provenance: ownProv.value,
      };

      const flagByFactionKey = new Map<string, PreparedFlagEntry>([
        [state.factions[0]!.key, regEntry],
        [state.factions[1]!.key, worldEntry],
        [state.factions[2]!.key, commonsEntry],
        [state.factions[3]!.key, ownEntry],
      ]);

      // 3. Pack flags.png, provenance.json and presentation.json via the real packager
      const session = createDirectSession();
      const packed = await packageFlags({
        session,
        pkg: conv.package,
        flags: flagByFactionKey,
        factions: state.factions.map((f) => ({ key: f.key, name: f.name })),
      });
      expect(packed.ok).toBe(true);
      if (!packed.ok || packed.files === undefined) throw new Error('packageFlags failed');

      // 4. Upload all 5 files to the real server (verifies Commons via fake verifier)
      const uploaded = await net.uploadOwnMap('Mapa Banderas E2E', [
        { name: 'map.json', bytes: conv.package.files['map.json'] },
        { name: 'ids.png', bytes: conv.package.files['ids.png'] },
        { name: 'presentation.json', bytes: packed.files.presentation },
        { name: 'flags.png', bytes: packed.files.atlas },
        { name: 'provenance.json', bytes: packed.files.provenance },
      ]);
      expect(uploaded.ok).toBe(true);
      if (!uploaded.ok) throw new Error(`upload failed: ${uploaded.outcome} ${JSON.stringify(uploaded.items)}`);
      const mapId = uploaded.value.id;
      expect(serverCommonsCalls.length).toBeGreaterThan(0);

      // 5. Create match on own map, join, start, and fetch match-scoped flag assets by link
      const created = await net.createOnOwnMap(mapId, { timing: TIMING, requestId: 'req-m4-flags-1' });
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error(`create failed: ${created.outcome}`);
      const { matchId, hostToken } = created.value;
      expect((await net.joinAsAccount(matchId, 'req-m4-join-1')).ok).toBe(true);
      expect((await net.start(matchId, hostToken, 'req-m4-start-1')).ok).toBe(true);

      const presRes = await fetch(`${base}/matches/${matchId}/map/presentation.json`);
      expect(presRes.status).toBe(200);
      expect(presRes.headers.get('cache-control')).toBe('private, no-store');
      const servedPres = (await presRes.json()) as {
        flags?: FlagsDescriptor;
        factions: { id: number; name?: string; flag?: number }[];
      };
      expect(servedPres.flags).toBeDefined();
      expect(servedPres.flags!.file).toBe('flags.png');
      expect(servedPres.flags!.count).toBe(4);
      const slots = servedPres.factions.map((f) => f.flag);
      expect(slots.every((s) => typeof s === 'number')).toBe(true);
      expect(new Set(slots).size).toBe(4);

      const atlasRes = await fetch(`${base}/matches/${matchId}/map/flags.png`);
      expect(atlasRes.status).toBe(200);
      expect(atlasRes.headers.get('cache-control')).toBe('private, no-store');
      const servedAtlas = new Uint8Array(await atlasRes.arrayBuffer());
      expect(sha256Hex(servedAtlas)).toBe(servedPres.flags!.sha256);

      // Stored provenance preserves every source/licence/author and passes shared validation
      const binding = h.base.store.matchVersion(matchId);
      expect(binding).toBeDefined();
      expect(binding!.flagsSha256).toBe(servedPres.flags!.sha256);
      expect(binding!.provenanceJson).not.toBeNull();
      const storedProv = JSON.parse(binding!.provenanceJson!) as FlagProvenance;
      expect(storedProv.flags).toHaveLength(4);
      const provCheck = checkFlagProvenance(storedProv, {
        descriptor: servedPres.flags!,
        cellSha256: storedProv.flags.map((f) => f.cellSha256),
        isCatalogueFlag,
      });
      expect(provCheck.ok).toBe(true);
      expect(storedProv.flags.some((f) => f.origin === 'catalogue' && f.licence === regionalCcBySa!.licence && f.sourceUrl === regionalCcBySa!.sourceUrl)).toBe(true);
      expect(storedProv.flags.some((f) => f.origin === 'catalogue' && f.licence === worldFlag!.licence)).toBe(true);
      expect(storedProv.flags.some((f) => f.origin === 'wikimedia-commons' && f.licence === 'PD')).toBe(true);
      expect(storedProv.flags.some((f) => f.origin === 'own-work' && f.licence === 'CC0' && f.author === ANA.displayName)).toBe(true);

      // credits.html contains the CC BY-SA regional flag's author, licence and Commons source
      const creditsHtml = readFileSync(new URL('../../web/public/credits.html', import.meta.url), 'utf8');
      expect(creditsHtml).toContain(regionalCcBySa!.sourceUrl);
      expect(creditsHtml).toContain(regionalCcBySa!.licenceUrl);
      if (regionalCcBySa!.author) expect(creditsHtml).toContain(regionalCcBySa!.author);

      // 6. Derive the real oracle eliminations from the stored match secret, open viewer by link,
      //    capture JSON + SSE bodies, verify the viewer itself received flags, and check secrecy before every advance.
      const storedMatch = h.base.store.getMatch(matchId);
      expect(storedMatch).toBeDefined();
      const secretHex = Buffer.from(storedMatch!.secret).toString('hex');
      const planned = deriveOraclePlan(conv.package.files['map.json'], storedMatch!.secret);
      expect(planned).toHaveLength(3);

      const seenBodies: string[] = [];
      const recordFetch = (inner: typeof fetch): typeof fetch => async (url, init) => {
        const res = await inner(url, init);
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('json')) {
          seenBodies.push(await res.clone().text());
        } else if (ct.includes('text/event-stream') && res.body !== null) {
          const [viewerBranch, spyBranch] = res.body.tee();
          void (async () => {
            const reader = spyBranch.getReader();
            const decoder = new TextDecoder();
            let buf = '';
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                const lines = buf.split('\n');
                buf = lines.pop() ?? '';
                for (const line of lines) {
                  if (line.startsWith('data:')) seenBodies.push(line.slice(5));
                }
              }
            } catch {
              // stream aborted when viewer closes
            }
          })();
          return new Response(viewerBranch, { status: res.status, statusText: res.statusText, headers: res.headers });
        }
        return res;
      };

      let viewerNet!: ReturnType<typeof createLiveNet>;
      const flagScene = new FlagRecordingScene((descriptor) => viewerNet.readFlagAtlas({ matchId }, descriptor));
      const viewer = startViewer({
        port: h.port,
        matchId,
        scene: flagScene,
        wrap: (inner) => {
          const wrapped = recordFetch(inner as typeof fetch);
          viewerNet = createLiveNet({ base: `http://127.0.0.1:${h.port}`, fetch: wrapped });
          return wrapped;
        },
      });
      await until(() => viewer.scene.draws.length === 1, 'initial round 0 draw');

      // Viewer itself requested and verified the match flag atlas with all 4 slots.
      expect(flagScene.flagDescriptor?.sha256).toBe(servedPres.flags!.sha256);
      expect(flagScene.flagAtlasSha256).toBe(servedPres.flags!.sha256);
      expect(flagScene.flagSlots).toHaveLength(4);
      expect(new Set(flagScene.flagSlots).size).toBe(4);
      expect(viewer.requests.some((r) => r.url.includes(`/matches/${matchId}/map/flags.png?v=${servedPres.flags!.sha256}`))).toBe(true);

      for (let round = 1; publicOf(h, matchId).stage !== 'finished'; round++) {
        for (const step of ['phase-1-close', 'phase-2-close', 'application'] as const) {
          const before = publicOf(h, matchId);
          // Before phase-1-close, round `round`'s victim is secret; after phase-1-close it is legitimately revealed.
          const revealedVictimRound = step === 'phase-1-close' ? undefined : round;
          assertNoFutureLeak(seenBodies, planned, before.appliedRounds, revealedVictimRound, secretHex);
          const adv = h.base.service.advance({ credential: hostToken, matchId, body: { round, step } });
          expect(adv.ok).toBe(true);
          await until(() => viewer.model().lastSeq === publicOf(h, matchId).lastSeq, `viewer catch-up r${round} ${step}`);
          const pub = publicOf(h, matchId);
          expect(viewer.model().applied).toBeLessThanOrEqual(pub.appliedRounds);
        }
      }
      await until(() => viewer.model().stage === 'finished', 'viewer finished');
      expect(viewer.model().winner).toBe(publicOf(h, matchId).winner);
      expect(viewer.scene.failures).toStrictEqual([]);
      expect(seenBodies.length).toBeGreaterThan(0);
    },
    120_000,
  );
});
