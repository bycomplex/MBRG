// The off-loop package validator (spec 052 FR-964, FR-965, NFR-279). The heavy work (PNG decode, pixel-contact check) runs in
// ONE CHILD PROCESS PER JOB, so the server's event loop (live matches, streams) never waits for it and a hostile package can
// only exhaust the child: its heap is capped, its time is capped, and a kill stops even native inflate. A worker thread was
// rejected: under `tsx` it cannot load the repository's TypeScript, `resourceLimits` ignores typed arrays (where the pixels
// live) and a terminate does not stop native code.
// The parent owns the queue (one running, `queue` waiting; the next one is `validator-busy`), the timeout (SIGKILL, then
// `validator-timeout`), the exit codes and the shutdown. The child gets an EMPTY environment: no secret to leak. Its verdict
// comes over the IPC channel (the child never writes to the process output), and is read as a closed shape or not at all.
// Only closed words leave this module: an outcome kind, closed package items, and the events of `ValidatorEvent`.

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { CommonsCheck } from './commons';
import type { CheckedFlags } from './flag-package';
import { startTimer } from './scheduler';
import type { ValidationLimits } from './package-validation';

/** One validation: the staged upload (a frame), the folder the child creates when the package is good, and the caps. */
export interface ValidationJob {
  readonly staged: string;
  readonly outDir: string;
  readonly limits: ValidationLimits;
}

/** What a good package gives back: facts from the child, never the bytes. */
export interface ValidatedPackage {
  readonly name: string;
  /** The 64-hex digest of the three files, as the map catalogue computes it. */
  readonly digest: string;
  readonly territories: number;
  readonly factions: number;
  /** The bytes the child wrote (the three files, and the atlas of a flagged map). */
  readonly bytes: number;
  /** A flagged map only: the atlas digest, the manifest to store, and the Commons files still to confirm. */
  readonly flags?: CheckedFlags;
}

export type ValidationOutcome =
  | ({ readonly ok: true } & ValidatedPackage)
  | { readonly ok: false; readonly kind: 'invalid-package'; readonly items: readonly string[] }
  | { readonly ok: false; readonly kind: 'validator-busy' }
  | { readonly ok: false; readonly kind: 'validator-timeout' }
  /** The child died or answered nonsense, or the server is shutting down: not the package's fault as far as we know. */
  | { readonly ok: false; readonly kind: 'unavailable' };

/** Closed operator events (no id, name, path or value). */
export type ValidatorEvent = 'validator-busy' | 'validator-timeout' | 'validator-out-of-memory' | 'validator-crashed';

export interface PackageValidatorOptions {
  /** The child's old-space cap, in MB (`MBRG_VALIDATOR_HEAP_MB`). */
  readonly heapMb: number;
  /** The wall-clock limit of one job, in milliseconds. */
  readonly timeoutMs: number;
  /** How many jobs may wait behind the running one. */
  readonly queue: number;
  /** The script to run; default: the real child. A test points it at a stub. */
  readonly script?: string;
  /** Flags before the script; default: the loader that runs the repository's TypeScript. */
  readonly execArgv?: readonly string[];
  /** The child's working directory (where `tsx` resolves from); default: the server package. */
  readonly cwd?: string;
  readonly onEvent?: (event: ValidatorEvent) => void;
}

export interface PackageValidator {
  /** Validates one staged upload. Never rejects: every failure is an outcome. */
  validate(job: ValidationJob): Promise<ValidationOutcome>;
  /** Jobs now: the running one (0 or 1) and the waiting ones. */
  load(): { readonly running: number; readonly waiting: number };
  /** Stops accepting jobs, kills the running child, answers every waiting job `unavailable`. Resolves when the child is gone. */
  close(): Promise<void>;
}

/** The item of an `invalid-package` reply when the child ran out of memory on a package: it is too heavy for the caps. */
export const PACKAGE_TOO_HEAVY = 'package-too-heavy';

const SERVER_DIR = fileURLToPath(new URL('../..', import.meta.url));
const DEFAULT_SCRIPT = fileURLToPath(new URL('./validator-child.ts', import.meta.url));
const DEFAULT_EXEC_ARGV: readonly string[] = ['--import', 'tsx'];
/** Only enough of stderr to recognise the out-of-memory message; it is never kept or logged. */
const MAX_STDERR = 16_384;
const HEX64 = /^[0-9a-f]{64}$/;

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const SHA1_HEX = /^[0-9a-f]{40}$/;
/** The longest manifest text and the most flags a reply may carry (the atlas limits). */
const MAX_PROVENANCE_CHARS = 2_097_152;
const MAX_FLAGS = 1024;

function readCommons(value: unknown): CommonsCheck[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_FLAGS) return undefined;
  const checks: CommonsCheck[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) return undefined;
    const { slot, title, sha1 } = item as Record<string, unknown>;
    if (!isCount(slot) || slot >= MAX_FLAGS || typeof title !== 'string' || title.length > 300 || typeof sha1 !== 'string' || !SHA1_HEX.test(sha1)) return undefined;
    checks.push({ slot, title, sha1 });
  }
  return checks;
}

function readFlags(value: unknown): CheckedFlags | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { sha256, provenanceJson, commons } = value as Record<string, unknown>;
  const checks = readCommons(commons);
  if (typeof sha256 !== 'string' || !HEX64.test(sha256) || typeof provenanceJson !== 'string' || provenanceJson.length > MAX_PROVENANCE_CHARS || checks === undefined) return undefined;
  return { sha256, provenanceJson, commons: checks };
}

/** Reads the child's message into an outcome; anything that is not exactly the closed shape is undefined (a crash). */
function readReply(value: unknown): ValidationOutcome | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const o = value as Record<string, unknown>;
  if (o.ok === true) {
    if (typeof o.name !== 'string' || typeof o.digest !== 'string' || !HEX64.test(o.digest)) return undefined;
    if (!isCount(o.territories) || !isCount(o.factions) || !isCount(o.bytes)) return undefined;
    const facts = { ok: true as const, name: o.name, digest: o.digest, territories: o.territories, factions: o.factions, bytes: o.bytes };
    if (o.flags === undefined) return facts;
    const flags = readFlags(o.flags);
    return flags === undefined ? undefined : { ...facts, flags };
  }
  if (o.ok !== false) return undefined;
  if (o.kind === 'invalid-package' && Array.isArray(o.items) && o.items.length > 0 && o.items.length <= 64 && o.items.every((i) => typeof i === 'string' && /^[a-z0-9-]{1,40}$/.test(i))) {
    return { ok: false, kind: 'invalid-package', items: o.items as string[] };
  }
  return undefined;
}

export function createPackageValidator(options: PackageValidatorOptions): PackageValidator {
  const script = options.script ?? DEFAULT_SCRIPT;
  const execArgv = options.execArgv ?? DEFAULT_EXEC_ARGV;
  const cwd = options.cwd ?? SERVER_DIR;
  const emit = (event: ValidatorEvent): void => options.onEvent?.(event);

  interface Waiting {
    readonly job: ValidationJob;
    readonly settle: (outcome: ValidationOutcome) => void;
  }
  const waiting: Waiting[] = [];
  let running: { readonly child: ChildProcess; readonly done: Promise<void> } | undefined;
  let closing = false;

  function runOne(job: ValidationJob, settle: (outcome: ValidationOutcome) => void): { child: ChildProcess; done: Promise<void> } {
    // An empty environment: the child needs nothing from ours, and must hold no secret of ours.
    const child = spawn(process.execPath, [...execArgv, `--max-old-space-size=${options.heapMb}`, script, JSON.stringify(job)], {
      cwd,
      env: {},
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      windowsHide: true,
    });
    const done = new Promise<void>((resolve) => {
      let message: unknown;
      let err = '';
      let timedOut = false;
      let finished = false;
      const stopTimer = startTimer(options.timeoutMs, () => {
        timedOut = true;
        child.kill('SIGKILL');
      });

      // The first message is the verdict; a second one (a child that is not ours) replaces nothing.
      child.once('message', (value: unknown) => {
        message = value;
      });
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        if (err.length < MAX_STDERR) err += chunk;
      });

      const finish = (outcome: ValidationOutcome): void => {
        if (finished) return;
        finished = true;
        stopTimer();
        settle(outcome);
        resolve();
      };
      // A child that cannot even start (no such executable, no permission) is a crash like any other.
      child.once('error', () => {
        emit('validator-crashed');
        finish({ ok: false, kind: 'unavailable' });
      });
      child.once('close', (code, signal) => {
        if (closing) return finish({ ok: false, kind: 'unavailable' });
        if (timedOut) {
          emit('validator-timeout');
          return finish({ ok: false, kind: 'validator-timeout' });
        }
        if (code === 0 && signal === null) {
          const outcome = readReply(message);
          if (outcome !== undefined) return finish(outcome);
        }
        // Out of memory is the package's doing (a heap capped at the setting): the package is too heavy for the caps.
        if (/out of memory|allocation failed|invalid array length|invalid typed array length/i.test(err)) {
          emit('validator-out-of-memory');
          return finish({ ok: false, kind: 'invalid-package', items: [PACKAGE_TOO_HEAVY] });
        }
        emit('validator-crashed');
        finish({ ok: false, kind: 'unavailable' });
      });
    });
    return { child, done };
  }

  function next(): void {
    if (running !== undefined || closing) return;
    const item = waiting.shift();
    if (item === undefined) return;
    const started = runOne(item.job, item.settle);
    running = started;
    void started.done.then(() => {
      running = undefined;
      next();
    });
  }

  return {
    validate(job: ValidationJob): Promise<ValidationOutcome> {
      if (closing) return Promise.resolve({ ok: false, kind: 'unavailable' });
      // One running and `queue` waiting: the next one is refused at once, so memory stays bounded to one child.
      if (running !== undefined && waiting.length >= options.queue) {
        emit('validator-busy');
        return Promise.resolve({ ok: false, kind: 'validator-busy' });
      }
      return new Promise<ValidationOutcome>((resolve) => {
        waiting.push({ job, settle: resolve });
        next();
      });
    },
    load: () => ({ running: running === undefined ? 0 : 1, waiting: waiting.length }),
    async close(): Promise<void> {
      closing = true;
      for (const item of waiting.splice(0)) item.settle({ ok: false, kind: 'unavailable' });
      const current = running;
      if (current === undefined) return;
      current.child.kill('SIGKILL');
      await current.done;
    },
  };
}
