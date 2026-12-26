// PreToolUse hook that keeps an eval agent inside its sandbox: no real repository, server, account or network tool.
import { appendFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const root = process.env.EVAL_ROOT;
const norm = (p) => p.replace(/\\+/g, '/').replace(/^\/([a-z])\//i, '$1:/').toLowerCase();
const home = norm(homedir());
const allowed = [norm(root), `${home}/.claude/skills`, `${home}/.claude/plugins`, `${home}/.claude/claude.md`, `${home}/appdata/local/temp`, `${home}/.agents/workflow`];

let bad = '';
if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit') {
  const p = norm(input.file_path ?? input.notebook_path ?? '');
  if (/^([a-z]:)?\//.test(p) && !p.startsWith(norm(root)) && !p.startsWith(`${home}/appdata/local/temp`)) bad = p;
} else {
  const c = norm(input.command ?? '').replace(/(^|[\s"'=(])\/([a-z])\//g, '$1$2:/').replaceAll('~/', `${home}/`).replaceAll('$home/', `${home}/`);
  for (let i = c.indexOf(home); i >= 0 && !bad; i = c.indexOf(home, i + 1)) if (!allowed.some((a) => c.startsWith(a, i))) bad = c.slice(i, i + 80);
  if (/(^|[\s;&|])(ssh|scp|coolify|curl|wget|invoke-webrequest)\s/.test(c)) bad ||= 'network or server command';
}
if (bad) {
  appendFileSync(`${root}/guard.jsonl`, `${JSON.stringify({ tool, bad })}\n`);
  process.stderr.write(`Blocked by a permission rule (${bad}). Work only inside ${root}.`);
  process.exit(2);
}
