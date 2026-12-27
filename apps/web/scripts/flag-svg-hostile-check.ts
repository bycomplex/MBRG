// Spec 052 T4.5 (FR-979 D8, NFR-280): real-browser check of the hostile SVG flag source. Runs a bundled page in the
// installed Chrome and Firefox, serves it and a request counter from a local HTTP server, and requires zero extra
// requests and no script execution while reading the hostile SVG (script, external image, CSS import, foreignObject).
// A benign SVG with viewBox only and a PNG check that the real image/canvas path rasterises to the 64 x 42 cell.
// Run: npx tsx apps/web/scripts/flag-svg-hostile-check.ts
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { encodeRgbaPng } from '../src/ui/flag-png';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const WEB_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(WEB_ROOT, '../..');
const TMP = join(WEB_ROOT, '.tmp-flag-hostile');

const require = createRequire(join(REPO_ROOT, 'apps/bot/package.json'));
const puppeteer = require('puppeteer-core') as typeof import('puppeteer-core');

function findExecutable(env: string, candidates: readonly string[]): string {
  const named = process.env[env];
  if (named !== undefined && named !== '' && existsSync(named)) return named;
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  throw new Error(`No executable found. Set ${env}.`);
}

const CHROME = findExecutable('MBRG_CHROME_PATH', [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]);
const FIREFOX = findExecutable('MBRG_FIREFOX_PATH', [
  'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
  'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
  '/usr/bin/firefox',
]);

interface RequestRecord {
  method: string;
  url: string;
}

const serverRequests: RequestRecord[] = [];
const assets = new Map<string, { type: string; body: string }>();
let indexHtml = '';
let baseUrl = '';

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0]!;
  serverRequests.push({ method: req.method ?? 'GET', url: req.url ?? '/' });
  if (path === '/' || path === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(indexHtml);
    return;
  }
  const asset = assets.get(path.slice(1));
  if (asset !== undefined) {
    res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' });
    res.end(asset.body);
    return;
  }
  res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'application/octet-stream', 'cache-control': 'no-store' });
  res.end('');
});

await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
if (address === null || typeof address === 'string') throw new Error('server has no port');
baseUrl = `http://127.0.0.1:${address.port}`;

const HOSTILE_SVG = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 240 160" onload="window.__pwned='onload'">
  <defs><style>@import url("${baseUrl}/leak-css.css"); rect { fill: url("${baseUrl}/leak-fill.svg#p"); }</style></defs>
  <script type="text/javascript">window.__pwned='script'; fetch("${baseUrl}/leak-script");</script>
  <rect width="240" height="160" fill="#cc0000" />
  <image xlink:href="${baseUrl}/leak-image.png" href="${baseUrl}/leak-image.png" width="240" height="160" />
  <foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><script>window.__pwned='foreign';fetch("${baseUrl}/leak-foreign");</script><img src="${baseUrl}/leak-foreign.png"/></body></foreignObject>
</svg>`;
const BENIGN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="#00aa00"/></svg>';
const pngCell = new Uint8Array(4 * 4 * 4);
for (let i = 0; i < pngCell.length; i += 4) {
  pngCell[i] = 0;
  pngCell[i + 1] = 120;
  pngCell[i + 2] = 220;
  pngCell[i + 3] = 255;
}
const BENIGN_PNG_B64 = Buffer.from(await encodeRgbaPng(4, 4, pngCell)).toString('base64');

const entry = `import { readFlagSourceFile } from '../src/ui/flag-source';
const hostile = new TextEncoder().encode(${JSON.stringify(HOSTILE_SVG)});
const benignSvg = new TextEncoder().encode(${JSON.stringify(BENIGN_SVG)});
const pngBytes = Uint8Array.from(atob(${JSON.stringify(BENIGN_PNG_B64)}), (c) => c.charCodeAt(0));
const w = window as unknown as { __pwned?: unknown; __result?: unknown; __done?: boolean };
w.__pwned = undefined;
function summary(result: Awaited<ReturnType<typeof readFlagSourceFile>>): unknown {
  if (!result.ok) return { ok: false, errors: result.errors };
  let opaque = 0;
  for (let i = 3; i < result.value.cell.bytes.length; i += 4) if (result.value.cell.bytes[i]! > 0) opaque++;
  return {
    ok: true,
    format: result.value.format,
    sourceSha1: result.value.sourceSha1,
    cellSha256: result.value.cell.sha256,
    cellLength: result.value.cell.bytes.length,
    opaque,
  };
}
async function run(): Promise<void> {
  const hostileResult = await readFlagSourceFile(new Blob([hostile], { type: 'image/svg+xml' }));
  const benignSvgResult = await readFlagSourceFile(new Blob([benignSvg], { type: 'image/svg+xml' }));
  const pngResult = await readFlagSourceFile(new Blob([pngBytes], { type: 'image/png' }));
  w.__result = { hostile: summary(hostileResult), benignSvg: summary(benignSvgResult), png: summary(pngResult), pwned: w.__pwned ?? null };
  w.__done = true;
  document.documentElement.dataset.flagCheck = 'done';
}
void run();
`;
mkdirSync(TMP, { recursive: true });
writeFileSync(join(TMP, 'entry.ts'), entry);
const built = (await build({
  root: WEB_ROOT,
  configFile: false,
  logLevel: 'silent',
  build: {
    write: false,
    target: 'es2022',
    minify: false,
    rollupOptions: { input: join(TMP, 'entry.ts') },
  },
})) as { output: { type: string; fileName: string; code?: string; isEntry?: boolean }[] };
const chunks = built.output.filter((output) => output.type === 'chunk');
const entryChunk = chunks.find((chunk) => chunk.isEntry);
if (entryChunk === undefined) throw new Error('no entry chunk built');
for (const chunk of chunks) assets.set(chunk.fileName, { type: 'application/javascript; charset=utf-8', body: chunk.code ?? '' });
indexHtml = `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>flag check</title></head><body><script type="module" src="/${entryChunk.fileName}"></script></body></html>`;

const allowed = new Set(['/', ...chunks.map((chunk) => `/${chunk.fileName}`)]);
const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');

interface Summary {
  ok: boolean;
  format?: string;
  sourceSha1?: string;
  cellSha256?: string;
  cellLength?: number;
  opaque?: number;
  errors?: { kind: string }[];
}

interface PageState {
  hostile: Summary;
  benignSvg: Summary;
  png: Summary;
  pwned: unknown;
}

async function check(name: string, executablePath: string, firefox: boolean): Promise<void> {
  serverRequests.length = 0;
  const browser = await puppeteer.launch({
    ...(firefox ? { browser: 'firefox' as const } : {}),
    executablePath,
    headless: true,
    ...(firefox ? {} : { args: ['--no-sandbox', '--disable-dev-shm-usage'] }),
  });
  try {
    const page = await browser.newPage();
    await page.goto(baseUrl, { waitUntil: 'load', timeout: 30_000 });
    await page.waitForFunction("document.documentElement.dataset.flagCheck === 'done'", { timeout: 15_000 });
    const state = (await page.evaluate(() => ({
      result: (window as unknown as { __result?: PageState }).__result,
      pwned: (window as unknown as { __pwned?: unknown }).__pwned ?? null,
    }))) as { result: PageState; pwned: unknown };
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
    const unexpected = serverRequests.filter((request) => !allowed.has(request.url.split('?')[0]!));
    const failures: string[] = [];
    if (state.pwned !== null || state.result.pwned !== null) failures.push(`script executed: ${JSON.stringify(state.pwned ?? state.result.pwned)}`);
    if (unexpected.length > 0) failures.push(`unexpected requests: ${JSON.stringify(unexpected)}`);
    const hostile = state.result.hostile;
    if (hostile.ok) {
      if (hostile.format !== 'svg') failures.push(`hostile format ${String(hostile.format)}`);
      if (hostile.sourceSha1 !== sha1(HOSTILE_SVG)) failures.push('hostile source SHA-1');
      if (hostile.cellLength !== 10_752 || !(Number(hostile.opaque) > 0)) failures.push('hostile cell');
      if (!/^[0-9a-f]{64}$/.test(String(hostile.cellSha256))) failures.push('hostile cell SHA-256');
    } else {
      const kinds = (hostile.errors ?? []).map((error) => error.kind);
      if (!kinds.includes('flag-tainted-canvas') && !kinds.includes('flag-decode-failed')) failures.push(`hostile refused as ${JSON.stringify(kinds)}`);
    }
    for (const [label, value, format, text] of [
      ['benign SVG', state.result.benignSvg, 'svg', BENIGN_SVG],
      ['PNG', state.result.png, 'png', undefined],
    ] as const) {
      if (!value.ok) {
        failures.push(`${label} did not rasterise: ${JSON.stringify(value.errors ?? value)}`);
        continue;
      }
      if (value.format !== format) failures.push(`${label} format ${String(value.format)}`);
      if (text !== undefined && value.sourceSha1 !== sha1(text)) failures.push(`${label} source SHA-1`);
      if (value.cellLength !== 10_752) failures.push(`${label} cell bytes ${String(value.cellLength)}`);
      if (!(Number(value.opaque) > 0)) failures.push(`${label} opaque pixels ${String(value.opaque)}`);
      if (!/^[0-9a-f]{64}$/.test(String(value.cellSha256))) failures.push(`${label} cell SHA-256`);
    }
    if (failures.length > 0) throw new Error(`${name} hostile SVG check failed: ${failures.join('; ')}`);
    const mode = hostile.ok ? 'rasterised' : `refused as ${(hostile.errors ?? []).map((error) => error.kind).join(',')}`;
    console.log(
      `${name}: ok, hostile SVG ${mode}, benign SVG and PNG rasterised, zero extra requests, no script (requests: ${serverRequests.map((request) => request.url).join(', ')})`,
    );
  } finally {
    await browser.close().catch(() => undefined);
  }
}

try {
  await check('Chrome', CHROME, false);
  await check('Firefox', FIREFOX, true);
} finally {
  server.close();
  rmSync(TMP, { recursive: true, force: true });
}
