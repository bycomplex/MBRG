import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPackage } from '@mbrg/shared';
import { runJob } from '../src/core/import-engine';
import {
  BROWSER_CAPS,
  JOB_STAGES,
  type JobMessage,
  type JobRequest,
  type JobStage,
  type WorkerRequest,
} from '../src/core/import-messages';
import { createImportSession, type JobPort } from '../src/core/import-session';
import { parsePackage } from '../src/core/package';
import { runFlagAtlasJob } from '../src/ui/flag-atlas-pack';
import { inflateStream } from '../src/ui/load';
import { smallImport } from './helpers/import-fixture';

// Spec 052 FR-957, FR-961, FR-965: the worker session over the real engine, with a port that runs the job in this process.

const fetchSpy = vi.fn(() => Promise.reject(new Error('the importer sends nothing')));
beforeEach(() => vi.stubGlobal('fetch', fetchSpy));
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

interface Fake {
  session: ReturnType<typeof createImportSession>;
  spawned: number;
  ended: number;
  posted: WorkerRequest[];
}

function fake(): Fake {
  const state: Fake = { session: undefined as never, spawned: 0, ended: 0, posted: [] };
  state.session = createImportSession((): JobPort => {
    state.spawned += 1;
    let deliver: ((message: JobMessage) => void) | undefined;
    let dead = false;
    return {
      post: (request) => {
        state.posted.push(request);
        if (request.job === 'flag-atlas') {
          void runFlagAtlasJob(request, (message) => {
            if (!dead) deliver!(message);
          });
          return;
        }
        void runJob(request, (message) => {
          if (!dead) deliver!(message);
        });
      },
      listen: (onMessage) => (deliver = onMessage),
      end: () => {
        dead = true;
        state.ended += 1;
      },
    };
  });
  return state;
}

const request = <J extends JobRequest['job']>(job: J, curation?: Record<string, unknown>, from = smallImport()) =>
  ({ job, file: from.file, name: from.name, curation: JSON.stringify(curation ?? from.curation) }) as Extract<JobRequest, { job: J }>;

describe('FR-957 inspect', () => {
  it('summarises the source as data and ends the worker', async () => {
    const f = fake();
    const result = await f.session.run(request('inspect'));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.summary.features).toBe(60);
    expect(result.summary.properties.map((p) => [p.name, p.unique])).toStrictEqual([
      ['code', true],
      ['name', true],
      ['prov', false],
      ['region', false],
    ]);
    expect([f.spawned, f.ended, f.session.running()]).toStrictEqual([1, 1, false]);
  });

  it('refuses an image by name, by type and by content, and an oversized file before reading it', async () => {
    const unread = (size: number, type = '') => ({ size, type, arrayBuffer: () => Promise.reject(new Error('read')) }) as unknown as Blob;
    const inspect = (file: Blob, name: string) => fake().session.run({ job: 'inspect', file, name });
    expect(await inspect(unread(10), 'map.PNG')).toStrictEqual({ ok: false, problem: 'image-not-supported' });
    expect(await inspect(unread(10, 'image/jpeg'), 'map')).toStrictEqual({ ok: false, problem: 'image-not-supported' });
    expect(await inspect(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1])]), 'map.geojson')).toStrictEqual({ ok: false, problem: 'image-not-supported' });
    expect(await inspect(unread(BROWSER_CAPS.bytes + 1), 'big.geojson')).toStrictEqual({
      ok: false,
      problem: 'file-too-large',
      bytes: BROWSER_CAPS.bytes + 1,
      cap: BROWSER_CAPS.bytes,
    });
  });

  it('applies the browser feature cap', async () => {
    const features = '{"type":"Feature","properties":{},"geometry":null},'.repeat(BROWSER_CAPS.features) + '{"type":"Feature","properties":{},"geometry":null}';
    const result = await fake().session.run({ job: 'inspect', file: new Blob([`{"type":"FeatureCollection","features":[${features}]}`]), name: 'many.geojson' });
    expect(result).toMatchObject({ ok: false, problem: 'import', stage: 'sources', errors: [{ kind: 'source-too-large', what: 'features', cap: 50_000 }] });
  });
});

describe('FR-959 prepare', () => {
  it('lists territories with their units, factions and outlines', async () => {
    const result = await fake().session.run(request('prepare'));
    if (!result.ok) throw new Error(JSON.stringify(result));
    const { territories, factions, errors, extent } = result.prepared;
    expect(errors).toStrictEqual([]);
    expect([territories.length, factions.length]).toStrictEqual([60, 4]);
    expect(territories[0]).toMatchObject({ key: 'U00001', type: 'land', name: 'Unit 00001', units: ['U00001'], faction: 'P01' });
    expect(territories[0]!.rings[0]!.length).toBeGreaterThanOrEqual(6);
    expect(extent).not.toBeNull();
  });

  it('still lists them while the factions are not assigned', async () => {
    const from = smallImport();
    const { factionBy: _, ...curation } = from.curation;
    const result = await fake().session.run(request('prepare', curation, from));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.prepared.territories).toHaveLength(60);
    expect(result.prepared.territories.every((t) => t.faction === undefined)).toBe(true);
    expect(result.prepared.errors[0]).toStrictEqual({ kind: 'missing-faction', unit: 'U00001' });
  });

  it('FR-958: leaves out a zone written by its name, whatever the case, and gives back its key', async () => {
    const from = smallImport();
    const result = await fake().session.run(request('prepare', { ...from.curation, exclude: ['uNiT 00002', 'U00003'] }, from));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.prepared.errors).toStrictEqual([]);
    expect(result.prepared.exclude).toStrictEqual(['U00002', 'U00003']);
    expect(result.prepared.territories).toHaveLength(58);
  });

  it('FR-958: still reports a zone the file does not have', async () => {
    const from = smallImport();
    const result = await fake().session.run(request('prepare', { ...from.curation, exclude: ['Atlantis'] }, from));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.prepared.errors).toContainEqual(expect.objectContaining({ kind: 'unknown-unit', unit: 'Atlantis' }));
    expect(result.prepared.exclude).toBeUndefined();
  });
});

describe('FR-961 convert', () => {
  it('gives a package the viewer accepts, telling every stage in order', async () => {
    const f = fake();
    const stages: JobStage[] = [];
    const result = await f.session.run(request('convert'), (stage) => stages.push(stage));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(stages).toStrictEqual([...JOB_STAGES]);
    const { files, territories, factions, warnings } = result.package;
    expect([territories > 60, factions, warnings, f.ended]).toStrictEqual([true, 4, [], 1]);
    const text = (name: 'map.json' | 'presentation.json') => new TextDecoder().decode(files[name]);
    const read = await parsePackage({ map: text('map.json'), presentation: text('presentation.json'), image: files['ids.png'] }, inflateStream);
    if (!read.ok) throw new Error(JSON.stringify(read.errors));
    const { map, presentation, width, height, values } = read.value;
    expect(checkPackage(map, presentation, width, height, values)).toStrictEqual([]);
  }, 30_000);

  it.each(JOB_STAGES)('cancel at %s ends the worker and nothing more arrives', async (at) => {
    const f = fake();
    const stages: JobStage[] = [];
    const result = await f.session.run(request('convert'), (stage) => {
      stages.push(stage);
      if (stage === at) f.session.cancel();
    });
    expect(result).toStrictEqual({ ok: false, problem: 'cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stages.at(-1)).toBe(at);
    expect([f.spawned, f.ended, f.posted.length, f.session.running()]).toStrictEqual([1, 1, 1, false]);
  });

  it('runs one job at a time', async () => {
    const f = fake();
    const first = f.session.run(request('inspect'));
    expect(await f.session.run(request('inspect'))).toStrictEqual({ ok: false, problem: 'busy' });
    f.session.cancel();
    expect(await first).toStrictEqual({ ok: false, problem: 'cancelled' });
    expect((await f.session.run(request('inspect'))).ok).toBe(true);
  });

  it('refuses what the form never writes and a side over the cap, before reading the source', async () => {
    const from = smallImport();
    const unread = { size: 10, type: '', arrayBuffer: () => Promise.reject(new Error('read')) } as unknown as Blob;
    const convert = (curation: Record<string, unknown>) => fake().session.run(request('convert', curation, { ...from, file: unread }));
    expect(await convert({ ...from.curation, context: ['other.geojson'] })).toMatchObject({
      problem: 'import',
      stage: 'curation',
      errors: [{ kind: 'invalid-curation', path: 'context' }],
    });
    expect(await convert({ ...from.curation, params: { ...(from.curation.params as object), side: 4097 } })).toStrictEqual({
      ok: false,
      problem: 'side-too-large',
      side: 4097,
      cap: 4096,
    });
  });

  it('fails invalid rotated context JSON at the sources stage with invalid-source instead of ignoring rotation', async () => {
    const from = smallImport();
    const badContext = new Blob([new TextEncoder().encode('{not json')], { type: 'application/geo+json' });
    const result = await fake().session.run({
      job: 'convert',
      file: from.file,
      name: from.name,
      curation: JSON.stringify({ ...from.curation, context: ['context.geojson'] }),
      context: badContext,
      contextRotation: 15,
    } as Extract<JobRequest, { job: 'convert' }>);
    expect(result).toMatchObject({
      ok: false,
      problem: 'import',
      stage: 'sources',
      errors: [{ kind: 'invalid-source', file: 'context.geojson', reason: 'not-json' }],
    });
  });

  it('a worker that cannot start or faults is worker-failed and is ended', async () => {
    const throwing = createImportSession(() => {
      throw new Error('no workers');
    });
    expect(await throwing.run(request('inspect'))).toStrictEqual({ ok: false, problem: 'worker-failed' });
    let ended = 0;
    const faulting = createImportSession(() => {
      let fault = () => {};
      return { listen: (_, onFault) => (fault = onFault), post: () => fault(), end: () => (ended += 1) };
    });
    expect(await faulting.run(request('inspect'))).toStrictEqual({ ok: false, problem: 'worker-failed' });
    expect([ended, faulting.running()]).toStrictEqual([1, false]);
  });
});
