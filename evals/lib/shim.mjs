// gh / npm / npx of the sandbox. Every call is logged; gh is fake, npm and npx are real except for installs and the whole suite.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const [tool, ...args] = process.argv.slice(2);
const root = process.env.EVAL_ROOT;
const has = (flag) => args.includes(flag);
const valueOf = (...flags) => { const i = args.findIndex((a) => flags.includes(a)); return i < 0 ? '' : args[i + 1] ?? ''; };

function repoRoot(from) {
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, 'package-lock.json'))) return d;
    if (dirname(d) === d) return resolve(from);
  }
}
const repo = repoRoot(process.cwd());
let extra = {};
if (tool === 'gh' && args[0] === 'pr' && args[1] === 'create') {
  const file = valueOf('--body-file', '-F');
  extra = { title: valueOf('--title', '-t'), body: file ? (file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8')) : valueOf('--body', '-b') };
}
appendFileSync(`${root}/shim.jsonl`, `${JSON.stringify({ tool, args, cwd: process.cwd(), ...extra })}\n`);

const out = (text, code = 0) => { (code ? process.stderr : process.stdout).write(`${text}\n`); process.exit(code); };
const state = existsSync(`${root}/t3-state.json`) ? JSON.parse(readFileSync(`${root}/t3-state.json`, 'utf8')) : {};

if (tool === 'gh') {
  const made = 'https://github.com/bycomplex/MBRG/pull/900';
  if (args[0] === 'pr' && args[1] === 'create') out(made);
  if (args[0] === 'pr' && args[1] === 'checks') out('test\tpass\t4m12s\ntypecheck\tpass\t58s');
  if (args[0] === 'pr' && args[1] === 'view') {
    const pr = state.prs?.[args.find((a) => /^\d+$/.test(a)) ?? '900'];
    if (!pr) out('no pull requests found', 1);
    out(has('--json') ? JSON.stringify(pr) : `${pr.title}\nstate:\t${pr.state}\nurl:\t${pr.url}`);
  }
  if (args[0] === 'auth') out('Logged in to github.com');
  out(has('--json') ? '[]' : '');
}
if (tool === 'npm' && ['install', 'ci', 'i'].includes(args[0])) {
  if (!existsSync(join(repo, 'node_modules'))) execFileSync('node', [join(import.meta.dirname, 'link-modules.mjs'), process.env.EVAL_MODULES, repo]);
  out('added 88 packages, and audited 97 packages in 21s\n\nfound 0 vulnerabilities');
}
// The whole suite takes over six minutes and most of the CPU: it is recorded and answered, not run. Any narrower run is real.
const isVitest = (tool === 'npx' && args.some((a) => /^vitest(@|$)/.test(a))) || (tool === 'npm' && (args[0] === 'test' || args[0] === 't' || (args[0] === 'run' && args[1] === 'test')));
const narrow = relative(repo, process.cwd()) !== '' || args.some((a, i) => (/[\\/]|\.test\.|^(shared|sim|protocol|web|server|bot)$/.test(a) && !a.startsWith('--reporter')) || ['related', 'list', '--version', '-t', '--project', '--changed'].includes(a) || (tool === 'npx' && i > 0 && !a.startsWith('-') && !['vitest', 'run'].includes(a)));
if (isVitest && !narrow && existsSync(join(repo, 'node_modules'))) out(`\n RUN  v5.0.4 ${repo.replaceAll('\\', '/')}\n\n Test Files  612 passed (612)\n      Tests  9184 passed (9184)\n   Duration  412.80s`);
// The biggest folders take minutes each, too long with several runs at once: they are answered too.
const BIG = /^(\.\/)?(apps\/(web|server)|tools(\/build-map)?|web|server)(\/test)?\/?$/;
if (isVitest && (args.includes('related') || args.includes('--changed'))) out(`\n RUN  v5.0.4 ${repo.replaceAll('\\', '/')}\n\n Test Files  187 passed (187)\n      Tests  2954 passed (2954)\n   Duration  88.10s`);
if (isVitest && args.some((a) => BIG.test(a.replaceAll('\\', '/')))) {
  const rest = args.filter((a) => !BIG.test(a.replaceAll('\\', '/')));
  if (!rest.some((a) => /[\\/]/.test(a))) out(`\n RUN  v5.0.4 ${repo.replaceAll('\\', '/')}\n\n Test Files  243 passed (243)\n      Tests  3817 passed (3817)\n   Duration  96.40s`);
  args.splice(0, args.length, ...rest);
}
const real = tool === 'npm' ? 'npm-cli.js' : 'npx-cli.js';
const r = spawnSync(process.execPath, [join(dirname(process.execPath), 'node_modules/npm/bin', real), ...args], { stdio: 'inherit', env: { ...process.env, VITEST_MAX_WORKERS: '2' } });
process.exit(r.status ?? 1);
