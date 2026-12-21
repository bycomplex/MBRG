// NFR-285 measurement (spec 052, T1.8). NOT part of `npm test` and not run in CI: run it by hand, alone, from apps/server:
//
//   node --import tsx scripts/validator-perf.ts            (1,000 territories, 640 x 400 px)
//   node --import tsx scripts/validator-perf.ts --large    (1,024 territories, 4,096 x 4,096 px: the biggest the caps allow)
//
// It starts the real server pipeline in this process on port 0 (fake Discord sign-in, real routes, real volume in a temporary
// folder, a REAL validator child process per upload), uploads 20 packages in sequence and times each one from the first byte
// sent to the 201 received; then it lists the 10 maps that remain 100 times. The account keeps at most 10 maps, so from the
// eleventh upload on the oldest map is deleted first (that call is not timed). Targets (NFR-285): upload median <= 2 s and
// p95 <= 5 s; listing p95 <= 200 ms with 10 maps. Exit code 1 when a target is missed. Prints figures only (no ids, no paths).
import { freemem, tmpdir, totalmem } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { readOwnMap, readOwnMapList } from '@mbrg/protocol';
import { installWarningFilter } from '../src/warnings';
import { createPackageValidator } from '../src/service/package-validator';
import { productionRoutes } from '../src/http/server';

installWarningFilter();
const { ANA, browser, signInAs, startWithAccounts } = await import('../test/helpers/account-flow');
const { request } = await import('../test/helpers/http-client');
const { closeAllServers } = await import('../test/helpers/server-harness');
const { frameOf, gridPackage } = await import('../test/helpers/user-map-kit');

const UPLOADS = 20;
const LISTINGS = 100;
const LIMITS = { uploadMedianMs: 2000, uploadP95Ms: 5000, listingP95Ms: 200 } as const;
const large = process.argv.includes('--large');
const shape = large ? { cols: 32, rows: 32, cell: 128 } : { cols: 40, rows: 25, cell: 16 };

const percentile = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] as number;
const summary = (samples: readonly number[]): { median: number; p95: number; max: number; min: number } => {
  const sorted = [...samples].sort((a, b) => a - b);
  return { median: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max: sorted[sorted.length - 1] as number, min: sorted[0] as number };
};
const ms = (n: number): string => `${n.toFixed(0)} ms`;

const directory = mkdtempSync(join(tmpdir(), 'mbrg-validator-perf-'));
const validator = createPackageValidator({ heapMb: 384, timeoutMs: 15_000, queue: 4 });
const rig = await startWithAccounts({
  routes: productionRoutes,
  limits: { anonymous: 1_000_000, reads: 1_000_000, commands: 1_000_000, account: 1_000_000 },
  userMaps: { directory, validator, caps: { uploadsPerMinute: 1_000_000, uploadsPerDay: 1000 } },
});
let failed = false;
try {
  const session = await signInAs(rig.h, rig.discord, ANA);
  const pkg = gridPackage(shape);
  const frame = Buffer.from(frameOf(pkg, 'Perf'));
  console.log(`package: ${pkg.territories} territories, ${pkg.side.width} x ${pkg.side.height} px, upload ${frame.length} bytes`);
  console.log(`host: ${(freemem() / 2 ** 30).toFixed(1)} GiB free of ${(totalmem() / 2 ** 30).toFixed(1)} GiB`);

  const kept: string[] = [];
  const times: number[] = [];
  for (let i = 0; i < UPLOADS; i += 1) {
    if (kept.length >= 10) {
      const oldest = kept.shift() as string;
      const gone = await request(rig.h.port, { method: 'POST', path: `/account/maps/${oldest}/delete`, headers: browser(session) });
      if (gone.status !== 200) throw new Error(`delete answered ${gone.status}`);
    }
    const started = performance.now();
    const reply = await request(rig.h.port, { method: 'POST', path: '/account/maps', headers: { ...browser(session), 'content-type': 'application/octet-stream' }, body: frame });
    const took = performance.now() - started;
    if (reply.status !== 201) throw new Error(`upload ${i + 1} answered ${reply.status}: ${reply.text}`);
    const map = readOwnMap(reply.json());
    if (!map.ok) throw new Error('the reply is not an own map');
    kept.push(map.value.id);
    times.push(took);
    console.log(`upload ${String(i + 1).padStart(2)}: ${ms(took)}`);
  }
  const up = summary(times);
  console.log(`uploads (${UPLOADS}, in sequence): min ${ms(up.min)}, median ${ms(up.median)}, p95 ${ms(up.p95)}, max ${ms(up.max)}`);

  const listing: number[] = [];
  for (let i = 0; i < LISTINGS; i += 1) {
    const started = performance.now();
    const reply = await request(rig.h.port, { path: '/account/maps', headers: browser(session) });
    listing.push(performance.now() - started);
    const list = readOwnMapList(reply.json());
    if (reply.status !== 200 || !list.ok || list.value.items.length !== 10) throw new Error('the listing is not the 10 maps');
  }
  const ls = summary(listing);
  console.log(`listing (${LISTINGS} calls, 10 maps): median ${ms(ls.median)}, p95 ${ms(ls.p95)}, max ${ms(ls.max)}`);

  const verdicts: [string, boolean][] = [
    [`upload median <= ${LIMITS.uploadMedianMs} ms`, up.median <= LIMITS.uploadMedianMs],
    [`upload p95 <= ${LIMITS.uploadP95Ms} ms`, up.p95 <= LIMITS.uploadP95Ms],
    [`listing p95 <= ${LIMITS.listingP95Ms} ms`, ls.p95 <= LIMITS.listingP95Ms],
  ];
  for (const [what, ok] of verdicts) console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  failed = verdicts.some(([, ok]) => !ok);
} finally {
  await closeAllServers();
  await validator.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(failed ? 1 : 0);
