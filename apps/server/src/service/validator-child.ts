// The validator child process (spec 052 FR-964, NFR-279). One process per job, started by `package-validator.ts` with an EMPTY
// environment: it holds no credential, token or secret. It reads the staged upload, runs the package checks, and only when
// they all pass writes the three files into the folder it was given (each file and the folder are flushed to disk).
// The one message it sends over the IPC channel is the verdict; the parent owns the queue, the timeout, the kill and the exit
// codes. Nothing it sends, and no exit code, carries a message, a value or a path. (It never writes to the process output: only
// `main.ts` does, and a scan pins that.)

import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { validatePackage } from './package-validation';
import type { CheckedFlags } from './flag-package';
import type { PackageBytes, ValidationLimits } from './package-validation';

/** What the parent passes as the one argument (JSON): the staged upload, the folder to create, and the caps. */
export interface ChildJob {
  readonly staged: string;
  readonly outDir: string;
  readonly limits: ValidationLimits;
}

/** The one message the child sends. Only closed fields. */
export type ChildReply =
  | { readonly ok: true; readonly name: string; readonly digest: string; readonly territories: number; readonly factions: number; readonly bytes: number; readonly flags?: CheckedFlags }
  | { readonly ok: false; readonly kind: 'invalid-package'; readonly items: readonly string[] };

const FILE_ORDER = ['map.json', 'ids.png', 'presentation.json', 'flags.png'] as const;

function writeFlushed(path: string, bytes: Uint8Array): void {
  const fd = openSync(path, 'wx');
  try {
    let at = 0;
    while (at < bytes.length) at += writeSync(fd, bytes, at, bytes.length - at);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Flushes the folder entry itself where the platform allows it (POSIX); on Windows a directory cannot be opened for it. */
function flushFolder(path: string): void {
  try {
    const fd = openSync(path, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Not supported here: the files themselves are already flushed.
  }
}

function store(outDir: string, files: PackageBytes): number {
  mkdirSync(outDir);
  let total = 0;
  try {
    for (const name of FILE_ORDER) {
      const bytes = files[name];
      if (bytes === undefined) continue;
      writeFlushed(join(outDir, name), bytes);
      total += bytes.length;
    }
    flushFolder(outDir);
  } catch (error) {
    rmSync(outDir, { recursive: true, force: true });
    throw error;
  }
  return total;
}

/** Runs one job and returns the reply. Exported so a test can drive it in-process; `main` below is the process entry. */
export async function runJob(job: ChildJob): Promise<ChildReply> {
  if (statSync(job.staged).size > job.limits.uploadBytes) return { ok: false, kind: 'invalid-package', items: ['size-mismatch'] };
  const verdict = await validatePackage(new Uint8Array(readFileSync(job.staged)), job.limits);
  if (!verdict.ok) return verdict;
  const bytes = store(job.outDir, verdict.files);
  return { ok: true, name: verdict.name, digest: verdict.digest, territories: verdict.territories, factions: verdict.factions, bytes, ...(verdict.flags === undefined ? {} : { flags: verdict.flags }) };
}

async function main(): Promise<void> {
  const job = JSON.parse(process.argv[2] ?? '') as ChildJob;
  const reply = await runJob(job);
  // One message, then a normal exit once it is sent. Started without a channel (by hand): nothing to answer to.
  if (process.send === undefined) process.exit(2);
  process.send(reply, () => process.exit(0));
}

// Started as a process (`node --import tsx validator-child.ts <job>`), not when a test imports `runJob`.
if (process.argv[1] !== undefined && /validator-child\.[cm]?[jt]s$/.test(process.argv[1].replace(/\\/g, '/'))) {
  main().catch(() => process.exit(2));
}
