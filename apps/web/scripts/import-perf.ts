// Spec 052 NFR-285 (T3.9): measures 5 runs of the 1,000-unit 2,048 px reference import on the
// production web build in headless Chrome using the bot's puppeteer-core.
// Reports per-run duration, median, p95, and longest main-thread task (budget: median <= 15 s, longest task <= 100 ms).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { generateScaleFixture } from '../../../tools/build-map/src/importer/scale-fixture';
import { scaleCuration } from '../../../tools/build-map/src/cli/scale-import';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const WEB_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(WEB_ROOT, '../..');
const DIST_DIR = join(WEB_ROOT, 'dist');
const TMP_DIR = join(WEB_ROOT, '.tmp-import-perf');

const RUNS = 5;
const BUDGET_MEDIAN_MS = 15_000;
const BUDGET_LONGTASK_MS = 100;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function findChrome(): string {
  const candidates = [
    process.env.MBRG_CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== '' && existsSync(c)) return c;
  }
  throw new Error('No Chrome/Chromium executable found. Set MBRG_CHROME_PATH.');
}

function loadPuppeteer(): typeof import('puppeteer-core') {
  const req = createRequire(join(REPO_ROOT, 'apps/bot/package.json'));
  return req('puppeteer-core') as typeof import('puppeteer-core');
}

function buildReferenceFixture(): { geojsonPath: string; curationPath: string } {
  mkdirSync(TMP_DIR, { recursive: true });
  // Matches the T3.2 reference fixture (1,000 units, 2,048 px, tiling off, no insets).
  const fixture = generateScaleFixture({
    units: 1000,
    islandUnits: 12,
    columns: 40,
    factions: 52,
    seas: 59,
    verticesPerSide: 154,
    side: 2048,
    minPieceSize: 8,
    insetAt: [10, 1785],
  });
  const rawCuration = JSON.parse(new TextDecoder().decode(scaleCuration(fixture, 'prov', 'prov'))) as Record<string, unknown>;
  const params = (rawCuration.params ?? {}) as Record<string, unknown>;
  params.tiling = false;
  rawCuration.params = params;
  rawCuration.insets = [];
  rawCuration.context = [];

  const geojsonPath = join(TMP_DIR, 'ref-1000.geojson');
  const curationPath = join(TMP_DIR, 'ref-1000-curation.json');
  writeFileSync(geojsonPath, fixture.primary);
  writeFileSync(curationPath, JSON.stringify(rawCuration, null, 2) + '\n', 'utf8');
  return { geojsonPath, curationPath };
}

function startStaticServer(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/config') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            maps: ['dev'],
            minInterval: 15,
            maxInterval: 600,
            minPhase1: 5,
            minPhase2: 5,
            maxPlayers: 100,
            enabled: true,
            signIn: true,
            userMaps: true,
          }),
        );
        return;
      }
      if (url.pathname === '/me') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            signedIn: true,
            discordId: '100000000000000001',
            name: 'PerfUser',
            avatar: null,
            admin: false,
          }),
        );
        return;
      }
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const full = join(DIST_DIR, rel);
      if (!full.startsWith(DIST_DIR) || !existsSync(full)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
      res.end(readFileSync(full));
    });
    server.on('error', rejectServer);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') return rejectServer(new Error('bad address'));
      resolveServer({
        port: addr.port,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

function percentile(sorted: readonly number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

async function main(): Promise<void> {
  if (!existsSync(join(DIST_DIR, 'index.html'))) {
    throw new Error('apps/web/dist not found. Run `npm run build --workspace=@mbrg/web` first.');
  }

  const chromePath = findChrome();
  const puppeteer = loadPuppeteer();
  const { geojsonPath, curationPath } = buildReferenceFixture();
  const srv = await startStaticServer();

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    await page.evaluateOnNewDocument(() => {
      const w = window as unknown as { __longTasks: number[]; __resetLongTasks: () => void };
      w.__longTasks = [];
      w.__resetLongTasks = () => {
        w.__longTasks = [];
      };
      if (typeof PerformanceObserver !== 'undefined') {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) w.__longTasks.push(entry.duration);
        });
        obs.observe({ entryTypes: ['longtask'] });
      }
    });

    await page.goto(`http://127.0.0.1:${srv.port}/?import=1`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('#import-map-name', { timeout: 15_000 });

    const fileInputs = await page.$$('input[type="file"]');
    if (fileInputs.length < 2) throw new Error('Expected source and draft file inputs');

    // Load saved curation draft first, then source GeoJSON
    await fileInputs[1]!.uploadFile(curationPath);
    await page.waitForFunction(() => {
      const box = document.querySelector('.import-notice');
      return box !== null && !box.hasAttribute('hidden') && (box.textContent ?? '').length > 0;
    });

    await fileInputs[0]!.uploadFile(geojsonPath);
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('.import-footer-actions button.primary') as HTMLButtonElement | null;
        return btn !== null && !btn.disabled;
      },
      { timeout: 60_000 },
    );

    // Go to Step 2 (Prepare)
    await page.click('.import-footer-actions button.primary');
    await page.waitForSelector('.prep-footer button.primary', { timeout: 60_000 });

    const durations: number[] = [];
    const maxTasks: number[] = [];

    for (let i = 0; i < RUNS; i++) {
      await page.evaluate(() => {
        (window as unknown as { __resetLongTasks: () => void }).__resetLongTasks();
      });
      const t0 = performance.now();
      await page.click('.prep-footer button.primary');
      await page.waitForSelector('.conv-prev-layout', { timeout: 60_000 });
      const elapsed = performance.now() - t0;
      const tasks = await page.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks);
      const maxTask = tasks.length > 0 ? Math.max(...tasks) : 0;
      durations.push(Math.round(elapsed));
      maxTasks.push(Math.round(maxTask));
      console.log(`Run ${i + 1}/${RUNS}: ${Math.round(elapsed)} ms | longest main-thread task: ${Math.round(maxTask)} ms (${tasks.length} long tasks)`);

      if (i < RUNS - 1) {
        // Click "Volver a preparar" for the next run
        await page.click('.conv-prev-actions button:not(.primary)');
        await page.waitForSelector('.prep-footer button.primary', { timeout: 15_000 });
      }
    }

    const sorted = [...durations].sort((a, b) => a - b);
    const median = percentile(sorted, 50);
    const p95 = percentile(sorted, 95);
    const longestTask = Math.max(...maxTasks);

    console.log('');
    console.log(`NFR-285 Chrome perf (5 runs, 1,000 units, 2,048 px, production build):`);
    console.log(`  runs (ms): ${durations.join(', ')}`);
    console.log(`  median: ${median} ms (budget <= ${BUDGET_MEDIAN_MS} ms)`);
    console.log(`  p95: ${p95} ms`);
    console.log(`  longest main-thread task: ${longestTask} ms (budget <= ${BUDGET_LONGTASK_MS} ms)`);

    if (median > BUDGET_MEDIAN_MS || longestTask > BUDGET_LONGTASK_MS) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await srv.close();
    rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

void main();
