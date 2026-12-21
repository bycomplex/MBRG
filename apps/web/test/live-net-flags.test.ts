import type { FlagsDescriptor, PresentationData } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { loadFlagAtlas } from '../src/ui/flag-atlas';
import { createLiveNet } from '../src/ui/live-net';
import type { DigestApi, FetchLike } from '../src/ui/live-net';

// Spec 050 T6: one request for the whole atlas, verified against the descriptor, and silence on any failure (FR-915..917).

const BASE = 'https://mbrg.test';
const REAL: DigestApi = {
  available: () => true,
  sha256Hex: async (bytes) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', copy))].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
};
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** Signature + IHDR of a PNG of the given size (all the viewer checks of the header), then `extra` junk bytes. */
const pngHead = (width: number, height: number, extra = 0): Uint8Array =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52, ...be32(width), ...be32(height), 8, 6, 0, 0, 0, 0, 0, 0, 0, ...new Array<number>(extra).fill(7)]);

/** 4 columns of 64 x 42, 6 slots: 256 x 84. */
const describe6 = async (bytes: Uint8Array, over: Partial<FlagsDescriptor> = {}): Promise<FlagsDescriptor> => ({
  file: 'flags.png',
  width: 64,
  height: 42,
  columns: 4,
  count: 6,
  sha256: await REAL.sha256Hex(bytes),
  ...over,
});

interface Seen {
  url: string;
  credentials: RequestCredentials | undefined;
  headers: unknown;
}

/** A fetch that answers `reply` to everything and records what it was asked. */
function server(reply: () => Response | Promise<Response>): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  return {
    seen,
    fetch: async (url, init) => {
      seen.push({ url, credentials: init?.credentials, headers: init?.headers });
      return reply();
    },
  };
}
const ok = (bytes: Uint8Array): (() => Response) => () => new Response(bytes as BodyInit, { status: 200 });

describe('FR-915 FR-916 one verified request for the whole atlas', () => {
  it('FR-915 FR-916 asks once for /maps/<id>/<file>?v=<sha256>, credential-free, and returns the bytes', async () => {
    const bytes = pngHead(256, 84, 40);
    const desc = await describe6(bytes);
    const s = server(ok(bytes));
    const got = await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'world' }, desc);
    expect(got).toStrictEqual(bytes);
    expect(s.seen).toStrictEqual([{ url: `${BASE}/maps/world/flags.png?v=${desc.sha256}`, credentials: 'omit', headers: undefined }]);
  });

  it('FR-916 the file name of the descriptor is the path (webp)', async () => {
    const bytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 17, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, 5, 0, 0, 0, 0x2f, 0, 0, 0, 0]);
    // 256 x 84: width - 1 = 255 in 14 bits, height - 1 = 83 in the next 14 bits
    const bits = 255 | (83 << 14);
    bytes.set([bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255], 21);
    const desc = await describe6(bytes, { file: 'flags.webp' });
    const s = server(ok(bytes));
    expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, desc)).toStrictEqual(bytes);
    expect(s.seen[0]?.url).toBe(`${BASE}/maps/m/flags.webp?v=${desc.sha256}`);
  });

  it('FR-915 a trailing slash on the origin is dropped', async () => {
    const bytes = pngHead(256, 84);
    const s = server(ok(bytes));
    await createLiveNet({ base: `${BASE}/`, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, await describe6(bytes));
    expect(s.seen[0]?.url.startsWith(`${BASE}/maps/m/`)).toBe(true);
  });
});

describe('FR-917 every failure is silence', () => {
  const failing = async (name: string, reply: () => Response | Promise<Response>, bytes = pngHead(256, 84)): Promise<void> => {
    const s = server(reply);
    const got = await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, await describe6(bytes));
    expect([name, got, s.seen.length]).toStrictEqual([name, undefined, 1]);
  };

  it('FR-917 HTTP 404, 500, 503 and a redirect status give undefined', async () => {
    for (const status of [404, 500, 503, 302]) await failing(String(status), () => new Response('no', { status }));
  });

  it('FR-917 a status other than 200 is refused even when the body is the right atlas', async () => {
    const bytes = pngHead(256, 84);
    for (const status of [201, 203, 404, 500]) await failing(String(status), () => new Response(bytes as BodyInit, { status }), bytes);
  });

  it('FR-907 a declared length over 2 MiB is refused before the body is read', async () => {
    const bytes = pngHead(256, 84);
    await failing('declared', () => new Response(bytes as BodyInit, { status: 200, headers: { 'content-length': String(2_097_153) } }), bytes);
    // exactly the limit is not refused by the declaration (the bytes then fail or pass on their own checks)
    const s = server(() => new Response(bytes as BodyInit, { status: 200, headers: { 'content-length': '2097152' } }));
    expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, await describe6(bytes))).toStrictEqual(bytes);
  });

  it('FR-917 a network error and a body that fails while it is read give undefined', async () => {
    await failing('network', () => {
      throw new TypeError('network');
    });
    await failing('rejected', () => Promise.reject(new Error('x')));
    await failing('stream', () => new Response(new ReadableStream({ start: (c) => c.error(new Error('boom')) })));
  });

  it('FR-917 bytes whose sha256 is not the descriptor one give undefined (a tampered or stale atlas)', async () => {
    const good = pngHead(256, 84);
    const other = pngHead(256, 84, 1);
    const s = server(ok(other));
    const desc = await describe6(good);
    expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, desc)).toBeUndefined();
  });

  it('FR-917 an atlas whose header is the wrong size, or not a PNG, gives undefined even with a matching sha256', async () => {
    for (const bytes of [pngHead(255, 84), pngHead(256, 85), new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="84"></svg>'), new Uint8Array(0)]) {
      const s = server(ok(bytes));
      expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, await describe6(bytes))).toBeUndefined();
    }
  });

  it('FR-917 a webp descriptor with PNG bytes gives undefined', async () => {
    const bytes = pngHead(256, 84);
    const s = server(ok(bytes));
    expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, await describe6(bytes, { file: 'flags.webp' }))).toBeUndefined();
  });

  it('FR-907 an atlas over 2 MiB gives undefined even when its header and sha256 are right', async () => {
    const big = pngHead(256, 84, 2_097_152);
    const s = server(ok(big));
    expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL }).readFlagAtlas({ mapId: 'm' }, await describe6(big))).toBeUndefined();
  });

  it('FR-917 with no digest function nothing is requested at all (fail closed), and the answer is undefined', async () => {
    const bytes = pngHead(256, 84);
    const s = server(ok(bytes));
    const none: DigestApi = { available: () => false, sha256Hex: REAL.sha256Hex };
    expect(await createLiveNet({ base: BASE, fetch: s.fetch, digest: none }).readFlagAtlas({ mapId: 'm' }, await describe6(bytes))).toBeUndefined();
    expect(s.seen).toStrictEqual([]);
  });
});

describe('FR-922 NFR-264 a flagless map makes no flag request', () => {
  const flagless: PresentationData = { factions: [{ id: 1, name: 'Uno' }], territories: [] };

  it('NFR-264 loadFlagAtlas does not touch the network when the presentation has no descriptor', async () => {
    const s = server(() => new Response('x'));
    const net = createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL });
    expect(await loadFlagAtlas(net, { mapId: 'dev' }, flagless)).toBeUndefined();
    expect(s.seen).toStrictEqual([]);
  });

  it('FR-916 loadFlagAtlas returns the descriptor and the verified bytes of a flagged map, in one request', async () => {
    const bytes = pngHead(256, 84, 9);
    const descriptor = await describe6(bytes);
    const s = server(ok(bytes));
    const net = createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL });
    const got = await loadFlagAtlas(net, { mapId: 'world' }, { factions: [{ id: 1, name: 'Uno', flag: 0 }], territories: [], flags: descriptor });
    expect(got).toStrictEqual({ descriptor, bytes });
    expect(s.seen).toHaveLength(1);
  });

  it('FR-917 loadFlagAtlas is undefined when the atlas fails', async () => {
    const bytes = pngHead(256, 84);
    const descriptor = await describe6(bytes);
    const s = server(() => new Response('', { status: 500 }));
    const net = createLiveNet({ base: BASE, fetch: s.fetch, digest: REAL });
    expect(await loadFlagAtlas(net, { mapId: 'world' }, { factions: [], territories: [], flags: descriptor })).toBeUndefined();
  });
});
