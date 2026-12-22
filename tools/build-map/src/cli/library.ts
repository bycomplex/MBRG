// Spec 052 map library: offline generator. Reads a Natural Earth 1:10m admin-1 GeoJSON and writes
// apps/web/public/library/index.json, one compact file per country and PROVENANCE.md.
// Thin CLI: the data logic lives in ../library/*; countries run in bounded child processes.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildCountry, type CountryReport } from '../library/country';
import { extractZones } from '../library/zones';

export interface LibraryCliDeps {
  root: string;
  stdout(text: string): void;
  stderr(text: string): void;
}

interface WorkerLine {
  kind: 'country';
  report: CountryReport;
  gzipBytes?: number;
  ms: number;
  fatal?: string;
}

const DEFAULT_OUT = 'apps/web/public/library';
const DEFAULT_NAMES = 'tools/build-map/data/library/countries.json';
const DEFAULT_DATE = '2026-12-22';
const SOURCE_URL = 'https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_1_states_provinces.geojson';
const SOURCE_LABEL = 'Natural Earth 1:10m Admin 1 - States, Provinces (ne_10m_admin_1_states_provinces.geojson)';
const MAX_COUNTRY_GZIP = 250 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const USAGE =
  'usage: library-map --source=<ne_10m_admin_1_states_provinces.geojson> [--out=<dir>] [--names=<countries.json>] ' +
  '[--workers=<n>] [--ids=ES,FR] [--date=<yyyy-mm-dd>]';

interface Options {
  source: string;
  out: string;
  names: string;
  workers: number;
  ids?: string[];
  date: string;
}

function parseArgs(args: string[], root: string): Options | string {
  const seen = new Map<string, string>();
  const allowed = ['--source', '--out', '--names', '--workers', '--ids', '--date'];
  for (const arg of args) {
    const at = arg.indexOf('=');
    const flag = at < 0 ? arg : arg.slice(0, at);
    const value = at < 0 ? '' : arg.slice(at + 1);
    if (!allowed.includes(flag)) return `unknown option: ${arg}`;
    if (value === '') return `missing value for ${flag}`;
    if (seen.has(flag)) return `duplicate option: ${flag}`;
    seen.set(flag, value);
  }
  const sourceArg = seen.get('--source');
  if (sourceArg === undefined) return 'the --source file is required';
  const resolvePath = (value: string): string => (isAbsolute(value) ? value : resolve(root, value));
  const workersRaw = seen.get('--workers') ?? '0';
  if (!/^\d+$/.test(workersRaw)) return `--workers must be a whole number: ${workersRaw}`;
  let workers = Number(workersRaw);
  if (workers === 0) workers = Math.max(1, Math.min(4, cpus().length - 1));
  if (workers < 1 || workers > 16) return '--workers must be 1 to 16';
  const idsRaw = seen.get('--ids');
  const ids = idsRaw === undefined ? undefined : idsRaw.split(',').filter((id) => id !== '');
  if (ids !== undefined && ids.some((id) => !/^[A-Z]{2}$/.test(id))) return '--ids must be comma-separated two-letter codes';
  const date = seen.get('--date') ?? DEFAULT_DATE;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return `--date must be yyyy-mm-dd: ${date}`;
  return {
    source: resolvePath(sourceArg),
    out: resolvePath(seen.get('--out') ?? DEFAULT_OUT),
    names: resolvePath(seen.get('--names') ?? DEFAULT_NAMES),
    workers,
    ...(ids === undefined ? {} : { ids }),
    date,
  };
}

function provenanceText(sourceSha256: string, date: string): string {
  return [
    '# Provenance: map library (spec 052)',
    '',
    `- Dataset: ${SOURCE_LABEL}`,
    `- URL: ${SOURCE_URL}`,
    `- Download date: ${date}`,
    `- SHA-256 of the source file: ${sourceSha256}`,
    '- Licence: Public domain (Natural Earth; https://www.naturalearthdata.com/about/terms-of-use/)',
    '- Country names: stored in tools/build-map/data/library/countries.json',
    '- Generator: tools/build-map/src/cli/library.ts (generated files; do not edit by hand)',
    '',
  ].join('\n');
}

/** Accent- and case-insensitive sort key for a country name, independent of the engine's collation tables. */
function sortKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function indexText(entries: readonly { id: string; name: string; zones: number; regions: number; bytes: number }[]): string {
  const sorted = [...entries].sort((a, b) => {
    const ka = sortKey(a.name);
    const kb = sortKey(b.name);
    if (ka !== kb) return ka < kb ? -1 : 1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const countries = sorted.map((e) => ({ id: e.id, name: e.name, zones: e.zones, regions: e.regions, bytes: e.bytes }));
  return JSON.stringify({ v: 1, countries }) + '\n';
}

async function runWorkerSelf(args: string[], root: string): Promise<number> {
  const parsed = parseArgs(
    args.filter((a) => a !== '--worker'),
    root,
  );
  if (typeof parsed === 'string') {
    process.stderr.write(`${parsed}\n`);
    return 2;
  }
  const names = JSON.parse(readFileSync(parsed.names, 'utf8')) as Record<string, string>;
  const regionsPath = join(dirname(parsed.names), 'regions.json');
  const regionsTable = existsSync(regionsPath) ? (JSON.parse(readFileSync(regionsPath, 'utf8')) as Record<string, Record<string, string>>) : {};
  const sourceJson = JSON.parse(readFileSync(parsed.source, 'utf8')) as unknown;
  const zonesByIso = extractZones(sourceJson, 4);
  const ids = parsed.ids ?? Object.keys(names).sort();
  const countriesDir = join(parsed.out, 'countries');
  mkdirSync(countriesDir, { recursive: true });
  const emit = (line: WorkerLine): void => {
    process.stdout.write(JSON.stringify(line) + '\n');
  };
  for (const id of ids) {
    const started = Date.now();
    const name = names[id] ?? id;
    const zones = zonesByIso.get(id);
    if (zones === undefined) {
      emit({
        kind: 'country',
        ms: 0,
        report: {
          id,
          name,
          ok: false,
          zones: 0,
          playable: 0,
          regions: 0,
          insets: 0,
          excluded: [],
          droppedPieces: [],
          bytes: 0,
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          attempts: 0,
          error: 'source-has-no-country',
        },
      });
      continue;
    }
    try {
      const outcome = buildCountry({ id, name, zones }, { regions: regionsTable[id] ?? {} });
      const ms = Date.now() - started;
      if (!outcome.ok) {
        emit({ kind: 'country', report: outcome.report, ms });
        continue;
      }
      const gzipBytes = gzipSync(outcome.bytes).length;
      if (gzipBytes > MAX_COUNTRY_GZIP) {
        emit({
          kind: 'country',
          ms,
          gzipBytes,
          report: { ...outcome.report, ok: false, bytes: 0, error: `gzip-too-big:${gzipBytes}` },
        });
        continue;
      }
      writeFileSync(join(countriesDir, `${id}.json`), outcome.bytes);
      emit({ kind: 'country', report: outcome.report, gzipBytes, ms });
    } catch (error) {
      emit({
        kind: 'country',
        ms: Date.now() - started,
        report: {
          id,
          name,
          ok: false,
          zones: zones.length,
          playable: 0,
          regions: 0,
          insets: 0,
          excluded: [],
          droppedPieces: [],
          bytes: 0,
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          attempts: 0,
          error: `exception:${error instanceof Error ? error.message : String(error)}`,
        },
      });
    }
  }
  return 0;
}

function spawnWorker(scriptPath: string, opts: Options, ids: readonly string[], root: string): Promise<WorkerLine[]> {
  return new Promise((resolvePromise) => {
    const args = [
      '--import',
      'tsx',
      scriptPath,
      '--worker',
      `--source=${opts.source}`,
      `--out=${opts.out}`,
      `--names=${opts.names}`,
      `--date=${opts.date}`,
      `--ids=${ids.join(',')}`,
    ];
    const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    const lines: WorkerLine[] = [];
    let failed = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line !== '') {
          try {
            lines.push(JSON.parse(line) as WorkerLine);
          } catch {
            // ignore non-JSON output of the worker
          }
        }
        at = buffer.indexOf('\n');
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      process.stderr.write(chunk);
    });
    child.on('error', (error) => {
      failed = true;
      for (const id of ids) lines.push({ kind: 'country', ms: 0, report: { id, name: id, ok: false, zones: 0, playable: 0, regions: 0, insets: 0, excluded: [], droppedPieces: [], bytes: 0, params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false }, attempts: 0, error: `worker-error:${error.message}` } });
      resolvePromise(lines);
    });
    child.on('close', (code) => {
      if (code !== 0 && !failed) {
        for (const id of ids) {
          if (!lines.some((l) => l.report.id === id)) {
            lines.push({ kind: 'country', ms: 0, report: { id, name: id, ok: false, zones: 0, playable: 0, regions: 0, insets: 0, excluded: [], droppedPieces: [], bytes: 0, params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false }, attempts: 0, error: `worker-exit:${code}` } });
          }
        }
      }
      resolvePromise(lines);
    });
  });
}

/** Runs the generator command. Exit status: 0 success with every country included, 1 fatal or any country left out, 2 usage. */
export async function runLibrary(args: string[], deps: LibraryCliDeps): Promise<number> {
  const scriptPath = fileURLToPath(import.meta.url);
  if (args.includes('--worker')) return runWorkerSelf(args.slice(1).filter((a) => a !== '--worker'), deps.root);
  const opts = parseArgs(args, deps.root);
  if (typeof opts === 'string') {
    deps.stderr(`${opts}\n${USAGE}\n`);
    return 2;
  }
  if (!existsSync(opts.source)) {
    deps.stderr(`source file not found: ${opts.source}\n`);
    return 1;
  }
  if (!existsSync(opts.names)) {
    deps.stderr(`names file not found: ${opts.names}\n`);
    return 1;
  }
  const names = JSON.parse(readFileSync(opts.names, 'utf8')) as Record<string, string>;
  const ids = opts.ids ?? Object.keys(names).sort();
  const sourceBytes = readFileSync(opts.source);
  const sourceSha256 = createHash('sha256').update(sourceBytes).digest('hex');

  const countriesDir = join(opts.out, 'countries');
  if (existsSync(countriesDir)) rmSync(countriesDir, { recursive: true, force: true });
  mkdirSync(countriesDir, { recursive: true });

  const workerCount = Math.max(1, Math.min(opts.workers, ids.length));
  const chunks: string[][] = Array.from({ length: workerCount }, () => []);
  ids.forEach((id, i) => chunks[i % workerCount]!.push(id));
  const started = Date.now();
  const results = (await Promise.all(chunks.filter((c) => c.length > 0).map((chunk) => spawnWorker(scriptPath, opts, chunk, deps.root)))).flat();
  const elapsed = Date.now() - started;

  const byId = new Map(results.map((r) => [r.report.id, r]));
  const ordered = ids.map((id) => byId.get(id)).filter((r): r is WorkerLine => r !== undefined);
  const okLines = ordered.filter((r) => r.report.ok);
  const failedLines = ordered.filter((r) => !r.report.ok);
  const indexBytes = new TextEncoder().encode(
    indexText(
      okLines.map((r) => ({
        id: r.report.id,
        name: r.report.name,
        zones: r.report.playable,
        regions: r.report.regions,
        bytes: r.report.bytes,
      })),
    ),
  );
  writeFileSync(join(opts.out, 'index.json'), indexBytes);
  writeFileSync(join(opts.out, 'PROVENANCE.md'), provenanceText(sourceSha256, opts.date));

  const totalBytes = okLines.reduce((n, r) => n + r.report.bytes, 0) + indexBytes.length;
  const maxGzip = okLines.reduce((m, r) => Math.max(m, r.gzipBytes ?? 0), 0);

  const out: string[] = [];
  out.push(`library: ${okLines.length} countries included, ${failedLines.length} left out, ${(totalBytes / 1024).toFixed(1)} KiB uncompressed, largest gzip ${(maxGzip / 1024).toFixed(1)} KiB, ${(elapsed / 1000).toFixed(1)} s`);
  if (totalBytes > MAX_TOTAL_BYTES) out.push(`BUDGET EXCEEDED: total ${totalBytes} > ${MAX_TOTAL_BYTES}`);
  for (const line of failedLines) out.push(`left out: ${line.report.id} ${line.report.name}: ${line.report.error ?? 'unknown'}`);
  for (const line of okLines) {
    if (line.report.excluded.length > 0) {
      const names = line.report.excluded.map((e) => e.name).join(', ');
      out.push(`excluded zones: ${line.report.id} ${line.report.name}: ${names}`);
    }
    for (const dropped of line.report.droppedPieces) {
      for (const piece of dropped.pieces) {
        out.push(
          `dropped piece: ${line.report.id} ${line.report.name}: ${dropped.key} ${dropped.name}: piece ${piece.index} lon ${piece.bbox.west.toFixed(2)}..${piece.bbox.east.toFixed(2)} lat ${piece.bbox.south.toFixed(2)}..${piece.bbox.north.toFixed(2)} gap ${piece.gap.toFixed(1)} deg area ${piece.area.toFixed(4)}`,
        );
      }
    }
    if (line.report.insets > 0) {
      out.push(`insets: ${line.report.id} ${line.report.name}: ${line.report.insets}`);
    }
  }
  out.push('per country:');
  for (const line of okLines) {
    const r = line.report;
    out.push(
      `  ${r.id} ${r.name}: zones=${r.playable} regions=${r.regions} insets=${r.insets} bytes=${r.bytes} gzip=${line.gzipBytes ?? 0} attempts=${r.attempts} ms=${line.ms}`,
    );
  }
  deps.stdout(out.join('\n') + '\n');
  return totalBytes > MAX_TOTAL_BYTES || failedLines.length > 0 ? 1 : 0;
}

async function main(): Promise<number> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  return runLibrary(process.argv.slice(2), {
    root,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}

// Run only as a script, never when a test imports runLibrary.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = await main();
}
