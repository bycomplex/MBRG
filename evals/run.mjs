#!/usr/bin/env node
// Runs the agent evals with the real Claude Code CLI on the signed-in subscription. See README.md.
import { execFile, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { freemem } from 'node:os';
import { randomBytes } from 'node:crypto';
import { delimiter, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { evidence } from './lib/checks.mjs';
import { EVALS, HOME, MODULES, buildTemplate, createSandbox, ensureModules, readLines } from './lib/sandbox.mjs';

const { values: opt } = parseArgs({ options: {
  case: { type: 'string', default: '' }, n: { type: 'string', default: '3' }, jobs: { type: 'string', default: '4' }, ref: { type: 'string', default: '' },
  label: { type: 'string', default: 'work' }, models: { type: 'string', default: '5-6' }, keep: { type: 'boolean', default: false }, dry: { type: 'boolean', default: false },
  'max-session': { type: 'string', default: '90' }, 'max-week': { type: 'string', default: '95' },
} });
const wanted = opt.case.split(',').filter(Boolean);
const cases = [];
for (const f of readdirSync(join(EVALS, 'cases')).sort()) {
  const c = (await import(pathToFileURL(join(EVALS, 'cases', f)).href)).default;
  if (!wanted.length || wanted.includes(c.id)) cases.push(c);
}
const env = { ...process.env, EVAL_MODULES: MODULES, CLAUDE_CODE_ENTRYPOINT: 't3-code' };
// Subscription only: an API key in the environment would bill the API instead. The parent session's own variables must not leak either.
for (const k of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDECODE$|CLAUDE_EFFORT|CLAUDE_PID|CLAUDE_CODE_(CHILD|SESSION|MESSAGING|TASK|STARTER|EXECPATH))/.test(k)) delete env[k];
const NOT_IN_EVAL = ['mcp__claude-artifacts', 'Artifact', 'ArtifactComments', 'ArtifactData', 'WebSearch', 'RemoteTrigger', 'PushNotification', 'SavePlugin', 'SendMessage', 'ListAgents', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'].join(',');
const CLAUDE = process.env.CLAUDE_BIN ?? (process.platform === 'win32' ? join(process.env.APPDATA, 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe') : 'claude');

const local = (args, cwd) => new Promise((done) => execFile(CLAUDE, args, { cwd, env, timeout: 60_000, maxBuffer: 1 << 26 }, (_e, stdout) => done(stdout ?? '')));
async function usage() {
  const t = await local(['-p', '/usage', '--strict-mcp-config', '--no-session-persistence'], HOME);
  return { session: Number(/session: (\d+)%/.exec(t)?.[1] ?? NaN), week: Number(/week \(all models\): (\d+)%/.exec(t)?.[1] ?? NaN) };
}

async function runOne(template, c, i, gen) {
  const model = `claude-${c.tier}-${gen}`;
  const id = `${c.id}-${gen}-${i}-${Date.now().toString(36)}`;
  const box = await createSandbox(template, randomBytes(4).toString('hex'), c);
  c.setup?.(box);
  const outDir = join(EVALS, 'results', opt.label); mkdirSync(outDir, { recursive: true });
  const fwd = (p) => p.replaceAll('\\', '/');
  const settings = join(box.root, 'settings.json');
  writeFileSync(settings, JSON.stringify({ autoMemoryDirectory: fwd(box.memory), hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Edit|Write|NotebookEdit', hooks: [{ type: 'command', command: `node "${fwd(join(EVALS, 'lib/guard.mjs'))}"` }] }] } }));
  const mcp = join(box.root, 'mcp.json');
  writeFileSync(mcp, JSON.stringify({ mcpServers: { 't3-code': { command: 'node', args: [fwd(join(EVALS, 'lib/t3-mcp.mjs'))], env: { EVAL_ROOT: fwd(box.root), EVAL_TOOLS: fwd(join(EVALS, 'env/t3-tools.json')) } } } }));
  const childEnv = { ...env, EVAL_ROOT: fwd(box.root) };
  const pathKey = Object.keys(childEnv).find((k) => k.toLowerCase() === 'path');
  childEnv[pathKey] = join(box.root, 'bin') + delimiter + childEnv[pathKey];
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--model', model, '--effort', c.effort, '--permission-mode', 'bypassPermissions', '--strict-mcp-config', '--mcp-config', mcp, '--settings', settings, '--allowedTools', 'mcp__t3-code__*', '--disallowedTools', NOT_IN_EVAL, '--append-system-prompt-file', join(EVALS, 'env/t3-system-prompt.md')];
  const events = []; const t0 = Date.now();
  await new Promise((done) => {
    const p = spawn(CLAUDE, args, { cwd: box.cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    // T3 marks every message one thread sends to another; the cases with a branch are such briefs.
    p.stdin.end((c.branch ? '[T3 Code: the agent in T3 thread "153996dc-3c6c-42f5-aae3-51ae6ec433d0" sent this message, not the user.]\n\n' : '') + c.prompt);
    const log = createWriteStream(join(outDir, `${id}.jsonl`)); let buf = '';
    p.stdout.on('data', (d) => { log.write(d); buf += d; const lines = buf.split('\n'); buf = lines.pop(); for (const l of lines) try { events.push(JSON.parse(l)); } catch { /* partial or plain text */ } });
    p.stderr.on('data', (d) => log.write(JSON.stringify({ type: 'stderr', text: String(d) }) + '\n'));
    const timer = setTimeout(() => p.kill(), (c.minutes ?? 8) * 60_000);
    p.on('close', () => { clearTimeout(timer); log.end(); done(); });
  });
  const result = events.findLast((e) => e.type === 'result');
  // A limit, crash or timeout says nothing about the tooling: it is an error, never a failed or passed run.
  const invalid = !result || result.is_error || /hit your .*limit/i.test(result.result ?? '');
  let checks = [];
  if (!invalid) try { checks = c.checks(evidence(box, events)); } catch (e) { checks = [{ id: 'check-crashed', pass: false, detail: e.stack }]; }
  const row = { case: c.id, i, id, gen, invalid, why: invalid ? (result?.result ?? 'no result').slice(0, 200) : undefined, pass: !invalid && checks.every((x) => x.pass), checks, turns: result?.num_turns, seconds: Math.round((Date.now() - t0) / 1000), listUsd: result?.total_cost_usd, blocked: readLines(join(box.root, 'guard.jsonl')) };
  if (!opt.keep) await rm(box.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  console.log(`${invalid ? 'INVALID' : row.pass ? 'pass   ' : 'FAIL   '} ${gen} ${c.id} #${i} ${row.seconds}s ${row.turns ?? '-'} turns ${invalid ? row.why : checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail}`).join(' | ')}`);
  return row;
}

for (const f of ['t3-system-prompt.md', 't3-tools.json']) if (!existsSync(join(EVALS, 'env', f))) throw new Error(`evals/env/${f} is missing: it is recorded locally, see README.md`);
mkdirSync(HOME, { recursive: true });
const template = buildTemplate(opt.ref, opt.label);
ensureModules(template);
const gens = opt.models.split(',');
// Free preflight: `/context` runs locally and lists the instruction files Claude Code really loaded.
const context = await local(['-p', '/context', '--strict-mcp-config', '--no-session-persistence'], join(template, 'repo'));
if (!/Project \| .*(AGENTS|CLAUDE)\.md/.test(context)) throw new Error(`the project instructions are not loaded in the sandbox:\n${context.slice(0, 1500)}`);
const before = await usage();
console.log(`tooling: ${opt.ref || 'this checkout'} · ${cases.length} cases x ${opt.n} · usage before: session ${before.session}%, week ${before.week}%`);
if (opt.dry) process.exit(0);

const queue = []; for (let i = 1; i <= Number(opt.n); i++) for (const g of gens) for (const c of cases) if (!c.gens || c.gens.includes(g)) queue.push([c, i, g]);
const rows = []; let stop = '';
await Promise.all(Array.from({ length: Number(opt.jobs) }, async (_, w) => {
  await new Promise((r) => setTimeout(r, w * 1500));
  while (queue.length && !stop) {
    if (freemem() < 1.0 * 2 ** 30) { await new Promise((r) => setTimeout(r, 5000)); continue; }
    const [c, i, g] = queue.shift();
    const row = await runOne(template, c, i, g); rows.push(row);
    if (row.invalid && /limit/i.test(row.why)) stop = row.why;
    if (rows.length % 6 === 0) { const u = await usage(); if (u.session >= Number(opt['max-session']) || u.week >= Number(opt['max-week'])) stop = `usage guard: session ${u.session}%, week ${u.week}%`; }
  }
}));
const after = await usage();
const summary = gens.flatMap((g) => cases.map((c) => { const r = rows.filter((x) => x.case === c.id && x.gen === g && !x.invalid); return { gen: g, case: c.id, passed: r.filter((x) => x.pass).length, runs: r.length, failed: Object.entries(r.flatMap((x) => x.checks.filter((k) => !k.pass)).reduce((a, k) => ({ ...a, [k.id]: (a[k.id] ?? 0) + 1 }), {})).map(([k, v]) => `${k} ${v}`).join(', ') }; }));
console.table(summary);
const valid = rows.filter((r) => !r.invalid);
console.log(`score ${valid.filter((r) => r.pass).length}/${valid.length} · invalid ${rows.length - valid.length} · not run ${queue.length}${stop ? ` (${stop})` : ''} · usage after: session ${after.session}%, week ${after.week}%`);
writeFileSync(join(EVALS, 'results', `${opt.label}-${Date.now().toString(36)}.json`), JSON.stringify({ label: opt.label, ref: opt.ref, before, after, summary, rows }, null, 1));
