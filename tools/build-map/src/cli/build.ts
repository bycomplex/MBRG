import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildInMemory } from '../core/build';
import { FLAG_SOURCE_MAX_BYTES } from '../core/flag-atlas';
import { parseBuildInputs } from '../core/parse-inputs';
import { previewRgb } from '../core/preview';
import type { BuildFlagInput, InputName, PngCodec, PreviewSource } from '../core/types';
import { realFs, type FsOps } from '../io/fs-ops';
import { pngCodec } from '../io/png-codec';
import { readInputTexts } from '../io/read-inputs';
import { writePackage } from '../io/write-package';

/** What `runBuild` needs from its environment; tests pass a temporary root and a faulty file system. */
export interface BuildDeps {
  fs: FsOps;
  codec: PngCodec;
  /** Repository root: the default directories and relative option paths resolve against it. */
  root: string;
  stdout(text: string): void;
  stderr(text: string): void;
}

const USAGE = 'usage: build-map [--data=<dir>] [--out=<dir>] [--preview[=<file>]]';

/** FR-111, FR-126: the default input directory, package directory and preview file under the root. */
const DEFAULT_DATA = join('tools', 'build-map', 'data');
const DEFAULT_OUT = join('maps', 'dev');
const DEFAULT_PREVIEW = join('tools', 'build-map', 'out', 'preview.png');

interface Options {
  data: string;
  out: string;
  preview?: string;
}

function parseArgs(args: string[], root: string): Options | string {
  const options: Options = { data: resolve(root, DEFAULT_DATA), out: resolve(root, DEFAULT_OUT) };
  for (const arg of args) {
    const value = (flag: string): string | undefined =>
      arg.startsWith(flag + '=') && arg.length > flag.length + 1 ? arg.slice(flag.length + 1) : undefined;
    if (arg === '--preview') options.preview = resolve(root, DEFAULT_PREVIEW);
    else if (value('--preview') !== undefined) options.preview = resolve(root, value('--preview')!);
    else if (value('--data') !== undefined) options.data = resolve(root, value('--data')!);
    else if (value('--out') !== undefined) options.out = resolve(root, value('--out')!);
    else return `unknown option: ${arg}`;
  }
  return options;
}

const FLAG_KEY = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Spec 050 FR-909, FR-912: optional `flags.json` in the map data folder (faction key -> flag key) and the PNGs of the
 * shared catalogue at `../flags/<flag key>.png`. Absent means a flagless build; an empty mapping too.
 */
function readFlagInput(
  dataDir: string,
  fs: FsOps,
): { ok: true; value: BuildFlagInput | undefined } | { ok: false; errors: { kind: 'invalid-input'; reason: string }[] } {
  const fail = (reason: string) => ({ ok: false as const, errors: [{ kind: 'invalid-input' as const, reason }] });
  let bytes: Uint8Array;
  try {
    bytes = fs.readFile(join(dataDir, 'flags.json'));
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return { ok: true, value: undefined };
    return fail('flags: unreadable flags.json');
  }
  let root: unknown;
  try {
    root = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return fail('flags: flags.json is not valid JSON');
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) return fail('flags: flags.json must be an object');
  const mapping: Record<string, string> = {};
  for (const key of Object.keys(root)) {
    const value = (root as Record<string, unknown>)[key];
    if (typeof value !== 'string' || !FLAG_KEY.test(value)) return fail(`flags: invalid flag key for ${key}`);
    mapping[key] = value;
  }
  if (Object.keys(mapping).length === 0) return { ok: true, value: undefined };
  const catalogue = join(dirname(dataDir), 'flags');
  const sources: { key: string; bytes: Uint8Array }[] = [];
  for (const key of [...new Set(Object.values(mapping))].sort()) {
    let image: Uint8Array;
    try {
      image = fs.readFile(join(catalogue, key + '.png'));
    } catch {
      return fail(`flags: missing source ${key}`);
    }
    if (image.length > FLAG_SOURCE_MAX_BYTES) return fail(`flags: source too large ${key}`);
    sources.push({ key, bytes: image });
  }
  return { ok: true, value: { mapping, sources } };
}

/** True when `file` is the package directory or lies inside it, after normalisation (case-blind on Windows). */
function insidePackage(file: string, outDir: string): boolean {
  const rel = relative(outDir, file);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
}

/** FR-126: writes the preview image (outside the package); false (after a `preview-write-failed` JSON line) when it could not be written. */
function writePreview(file: string, source: PreviewSource, deps: BuildDeps): boolean {
  try {
    const png = deps.codec.encode(source.width, source.height ?? source.width, previewRgb(source));
    deps.fs.mkdir(dirname(file));
    deps.fs.writeFile(file, png);
    return true;
  } catch {
    try {
      deps.fs.unlink(file);
    } catch {
      // nothing half written to remove
    }
    deps.stderr(JSON.stringify({ kind: 'preview-write-failed', preview: file }) + '\n');
    return false;
  }
}

/**
 * FR-111: the one build command. Reads the local input files, builds in memory, then writes the
 * package (FR-123) and, when asked, the preview (FR-126). Errors are printed one JSON object per
 * line on stderr; the report goes to stdout. Exit status: 0 success, 1 build or write failure,
 * 2 usage error. A failed build creates, modifies and deletes no package artifact.
 */
export function runBuild(args: string[], deps: BuildDeps): number {
  const options = parseArgs(args, deps.root);
  if (typeof options === 'string') {
    deps.stderr(`${options}\n${USAGE}\n`);
    return 2;
  }
  const printErrors = (errors: readonly unknown[]): void => {
    for (const error of errors) deps.stderr(JSON.stringify(error) + '\n');
  };

  // FR-126: the preview lives outside the package; a path inside it is a usage error, before any read or write.
  if (options.preview !== undefined && insidePackage(options.preview, options.out)) {
    printErrors([{ kind: 'usage-error', reason: 'preview-inside-package', preview: options.preview }]);
    deps.stderr(`${USAGE}\n`);
    return 2;
  }

  const texts = readInputTexts(options.data, deps.fs);
  const parsed = parseBuildInputs(texts as Record<InputName, string>);
  if (!parsed.ok) {
    printErrors(parsed.errors);
    return 1;
  }

  const flags = readFlagInput(options.data, deps.fs);
  if (!flags.ok) {
    printErrors(flags.errors);
    return 1;
  }
  const inputs = flags.value === undefined ? parsed.value : { ...parsed.value, flags: flags.value };
  const outcome = buildInMemory(inputs, deps.codec);
  if (!outcome.ok) {
    printErrors(outcome.errors);
    if (options.preview !== undefined && outcome.preview !== undefined) {
      writePreview(options.preview, outcome.preview, deps);
    }
    return 1;
  }

  // The preview is outside the package; a requested preview that fails stops the build before the package changes.
  if (options.preview !== undefined && !writePreview(options.preview, outcome.preview, deps)) return 1;
  const written = writePackage(options.out, outcome.files, deps.fs);
  if (!written.ok) {
    printErrors(written.errors);
    return 1;
  }
  deps.stdout(outcome.report);
  return 0;
}

/** The real command: repository root from this file's location (tools/build-map/src/cli). */
function main(): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  return runBuild(process.argv.slice(2), {
    fs: realFs,
    codec: pngCodec,
    root,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}

// Run only as a script, never when a test imports `runBuild`.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
