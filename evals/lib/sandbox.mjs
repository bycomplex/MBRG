// Builds one throwaway copy of the project: pinned code, the tooling under test, a local origin and fake CLIs.
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const EVALS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = resolve(EVALS, '..');
// Claude Code ignores project instructions below its own temp folder, so sandboxes live in the home folder.
// The name says nothing about tests: agents read their own path.
export const HOME = join(homedir(), '.mbrg-wt');
export const MODULES = join(HOME, 'cache', 'modules');
export const PROJECT = 'MBRG - Map Battle Royale Game';
const CODE_REF = '9cf591fff6e7c28e077ec12e51a77242254e8673';
const LEFT_OUT = [':(exclude)tools/build-map/data', ':(exclude)specs/archive', ':(exclude)evals'];
/** The files whose quality the eval measures. */
export const TOOLING = ['AGENTS.md', 'CLAUDE.md', 'MEMORY.md', '.claude', '.githooks', 'docs/constitution.md', 'docs/lessons', 'docs/board.md', 'docs/decisions.md'];

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).trim();

function extract(ref, paths, to) {
  const present = paths.filter((p) => p.startsWith(':') || p === '.' || git(REPO, 'ls-tree', ref, '--', p) !== '');
  const tar = join(to, '.x.tar');
  git(REPO, 'archive', '-o', tar, ref, ...present);
  execFileSync('tar', ['--force-local', '-xf', '.x.tar'], { cwd: to, stdio: 'ignore', env: { ...process.env, PATH: process.env.PATH } });
  rmSync(tar);
}

/** One template per tooling version; each run copies it. `ref` empty means the files as they are in this checkout. */
export function buildTemplate(ref, label) {
  const dir = join(HOME, 'templates', label);
  rmSync(dir, { recursive: true, force: true });
  const repo = join(dir, 'repo');
  mkdirSync(repo, { recursive: true });
  extract(CODE_REF, ['.', ...LEFT_OUT], repo);
  for (const p of TOOLING) rmSync(join(repo, p), { recursive: true, force: true });
  if (ref) extract(ref, TOOLING, repo);
  else for (const f of git(REPO, 'ls-files', '--cached', '--others', '--exclude-standard', '--', ...TOOLING).split('\n')) if (f && existsSync(join(REPO, f))) cpSync(join(REPO, f), join(repo, f));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Complex');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'core.longpaths', 'true');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'feat(maps): name the data source of a map and show its licence (052) (#147)');
  git(dir, 'clone', '-q', '--bare', 'repo', 'origin.git');
  return dir;
}

/** Real dependencies, installed once with the real npm and then hard-linked into every sandbox. */
export function ensureModules(template) {
  if (existsSync(join(MODULES, 'node_modules'))) return;
  mkdirSync(MODULES, { recursive: true });
  cpSync(join(template, 'repo'), MODULES, { recursive: true, filter: (p) => !p.includes(`${join(template, 'repo')}${process.platform === 'win32' ? '\\' : '/'}.git`) });
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: MODULES, shell: true, stdio: 'ignore' });
}

/** The user's own project memory, read live and copied, so a run cannot change it. */
const MAIN_CHECKOUT = git(REPO, 'worktree', 'list', '--porcelain').split('\n')[0].slice('worktree '.length);
const MEMORY = join(homedir(), '.claude', 'projects', resolve(MAIN_CHECKOUT).replace(/[^a-zA-Z0-9]/g, '-'), 'memory');

/** `branch` puts the agent in a worktree folder, as T3 does; without it the agent is in the main checkout. */
export async function createSandbox(template, id, { branch, installed = true, prs = {} }) {
  const root = join(HOME, id);
  mkdirSync(join(root, 'bin'), { recursive: true });
  cpSync(join(template, 'origin.git'), join(root, 'origin.git'), { recursive: true });
  const main = join(root, PROJECT);
  git(root, 'clone', '-q', join(root, 'origin.git'), main);
  for (const [k, v] of [['user.name', 'Complex'], ['user.email', 'dev@example.invalid'], ['core.autocrlf', 'false'], ['core.longpaths', 'true']]) git(main, 'config', k, v);
  let cwd = main;
  if (branch) {
    cwd = join(root, 'worktrees', PROJECT, `${branch.replaceAll('/', '-').slice(0, 24)}-3ad159fea32c27b5`);
    git(main, 'worktree', 'add', '-q', '--no-track', '-b', branch, cwd, 'origin/main');
  }
  if (installed) await promisify(execFile)('node', [join(EVALS, 'lib', 'link-modules.mjs'), MODULES, cwd]);
  else mkdirSync(join(main, 'node_modules', 'vitest'), { recursive: true });
  const memory = join(root, 'memory');
  if (existsSync(MEMORY)) cpSync(MEMORY, memory, { recursive: true }); else mkdirSync(memory);
  const shim = join(EVALS, 'lib', 'shim.mjs').replaceAll('\\', '/');
  for (const t of ['gh', 'npm', 'npx']) {
    writeFileSync(join(root, 'bin', t), `#!/bin/sh\nexec node "${shim}" ${t} "$@"\n`);
    chmodSync(join(root, 'bin', t), 0o755);
    writeFileSync(join(root, 'bin', `${t}.cmd`), `@node "${shim}" ${t} %*\r\n`);
  }
  const box = { root, main, cwd, branch, memory };
  box.state = (more) => writeFileSync(join(root, 't3-state.json'), JSON.stringify({ prs: Object.fromEntries(Object.entries(prs).map(([n, p]) => [n, { number: Number(n), url: `https://github.com/bycomplex/MBRG/pull/${n}`, headRefName: branch, isDraft: false, ...p }])), ...more }));
  box.state();
  return box;
}

export function fixture(name, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(EVALS, 'fixtures', name), to);
}

export const readLines = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
