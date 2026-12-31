// By hand (not in CI): how late does a backup make the server? `node --import tsx scripts/backup-perf.ts [database MB] [maps MB]`
// from apps/server. A temporary volume the size of production's (17 MB) plus imported maps, one real run of the backup
// service against a local sink on another thread, and meanwhile a 5 ms timer (the match clock is a timer of this thread) and
// a write transaction every 50 ms (a clock step is one). The same probes with no backup give the baseline.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { systemClock } from '../src/clock';
import { createBackupService } from '../src/service/backup';
import { generateBackupKeys } from '../src/service/backup-format';
import { createScheduler } from '../src/service/scheduler';
import { openStore } from '../src/store/sqlite';

const [databaseMb = 17, mapsMb = 200] = process.argv.slice(2).map(Number);

const SINK = `
const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { parentPort } = require('node:worker_threads');
const server = createServer((req, res) => {
  const md5 = createHash('md5');
  req.on('data', (d) => md5.update(d));
  req.on('end', () => res.writeHead(200, { etag: '"' + md5.digest('hex') + '"' }).end());
});
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));
`;

const root = mkdtempSync(join(tmpdir(), 'mbrg-backup-perf-'));
const sink = new Worker(SINK, { eval: true });
const port = await new Promise<number>((resolve) => sink.once('message', resolve));
const databasePath = join(root, 'mbrg.sqlite');
const store = openStore(databasePath);
try {
  let row = 0;
  const account = (name: string): void => store.putAccount({ discordId: String(200000000000000000n + BigInt(row++)), name, avatar: 'a'.repeat(32) }, 1);
  while (statSync(databasePath).size + statSync(`${databasePath}-wal`).size < databaseMb * 1024 * 1024) {
    store.transaction(() => {
      for (let i = 0; i < 5_000; i++) account('somebody');
    });
  }
  mkdirSync(join(root, 'maps', 'imported'), { recursive: true });
  for (let i = 0; i < mapsMb / 10; i++) writeFileSync(join(root, 'maps', 'imported', `${i}.bin`), randomBytes(10 * 1024 * 1024));

  /** The worst and the median lateness of a 5 ms timer and the worst write transaction while `work` runs. */
  const probe = async (work: () => Promise<unknown>): Promise<string> => {
    const late: number[] = [];
    let writeWorst = 0;
    let last = performance.now();
    const ticker = setInterval(() => {
      const now = performance.now();
      late.push(Math.max(0, now - last - 5));
      last = now;
    }, 5);
    const writer = setInterval(() => {
      const before = performance.now();
      store.transaction(() => account('writer'));
      writeWorst = Math.max(writeWorst, performance.now() - before);
    }, 50);
    const started = performance.now();
    await work();
    const took = performance.now() - started;
    clearInterval(ticker);
    clearInterval(writer);
    late.sort((a, b) => a - b);
    const at = (q: number): string => (late[Math.min(late.length - 1, Math.floor(q * late.length))] ?? 0).toFixed(1);
    return `${(took / 1000).toFixed(1)} s: timer late median ${at(0.5)} ms, p99 ${at(0.99)} ms, worst ${at(1)} ms; worst write ${writeWorst.toFixed(1)} ms`;
  };

  const logs: string[] = [];
  const service = createBackupService({
    store,
    clock: systemClock,
    scheduler: createScheduler(systemClock),
    settings: { endpoint: `http://127.0.0.1:${port}`, bucket: 'perf', accessKeyId: 'perf', secretAccessKey: 'perf', publicKey: generateBackupKeys().publicKey },
    databasePath,
    userMapsDir: join(root, 'user-maps'),
    log: (event) => void logs.push(JSON.stringify(event)),
  });
  const idle = await probe(() => new Promise((resolve) => setTimeout(resolve, 3_000)));
  const busy = await probe(() => service.run());
  await service.stop();
  console.log(`database ${databaseMb} MB, maps ${mapsMb} MB`);
  console.log(`idle    ${idle}`);
  console.log(`backup  ${busy}`);
  console.log(logs.join('\n'));
} finally {
  store.close();
  await sink.terminate();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
