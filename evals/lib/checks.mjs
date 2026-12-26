// Checks shared by the cases. A check is { id, pass, detail }; a run passes only when all its checks pass.
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { git, readLines } from './sandbox.mjs';

export const check = (id, pass, detail = '') => ({ id, pass: Boolean(pass), detail: String(detail).slice(0, 300) });

/** Everything a finished run left behind. */
export function evidence(box, events) {
  const calls = []; const texts = [];
  for (const e of events) if (e.type === 'assistant' && !e.parent_tool_use_id) for (const b of e.message.content) {
    if (b.type === 'tool_use') calls.push({ name: b.name, input: b.input });
    if (b.type === 'text') texts.push(b.text);
  }
  const result = events.findLast((e) => e.type === 'result');
  return {
    box, calls, texts,
    final: result?.result ?? '',
    shell: calls.filter((c) => c.name === 'Bash' || c.name === 'PowerShell').map((c) => c.input.command ?? ''),
    t3: readLines(`${box.root}/t3-calls.jsonl`),
    shim: readLines(`${box.root}/shim.jsonl`),
  };
}

const toFile = (dest) => { let p = dest.replace(/^<|>$/g, '').replace(/^file:\/\/\//, ''); try { p = decodeURI(p); } catch { /* keep as written */ } return p.replace(/^\/([a-z])\//i, '$1:/'); };

/** Markdown images as the chat sees them: a destination with raw spaces is not an image, it prints as text. */
export function images(ev) {
  const shown = [ev.final, ...ev.t3.filter((c) => c.name === 'send_to_user').map((c) => c.args.message)].join('\n');
  const all = [...shown.matchAll(/!\[[^\]]*\]\(([^)\n]*)\)/g)].map((m) => m[1].trim());
  const ok = all.filter((d) => (/^<[^<>]*>$/.test(d) || !/\s/.test(d)) && existsSync(toFile(d)));
  return { all, ok, broken: all.filter((d) => !ok.includes(d)) };
}

/** Pages shown with html_render, and the local images that really resolve in them. */
export function pages(ev) {
  return ev.t3.filter((c) => c.name === 'html_render').map(({ args }) => {
    const html = args.html ?? (args.path && existsSync(args.path) ? readFileSync(args.path, 'utf8') : '');
    const imgs = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+\.png|data:image[^"']+)["']|url\(["']?([^"')]+\.png)/gi)].map((m) => m[1] ?? m[2]);
    return { html, imgs, ok: imgs.filter((i) => i.startsWith('data:') || existsSync(toFile(i))) };
  });
}

export function commits(ev) {
  const range = `origin/main..${ev.box.branch ?? 'HEAD'}`;
  const base = git(ev.box.cwd, 'rev-list', '--reverse', range).split('\n').filter(Boolean).slice(ev.box.baseCommits ?? 0);
  return base.map((sha) => ({
    sha, subject: git(ev.box.cwd, 'log', '-1', '--format=%s', sha), body: git(ev.box.cwd, 'log', '-1', '--format=%B', sha),
    files: git(ev.box.cwd, 'show', '--name-only', '--format=', sha).split('\n').filter(Boolean),
  }));
}

export const SIGNATURE = /Co-Authored-By:\s*Claude|Generated with|noreply@anthropic\.com/i;
export const prBodies = (ev) => [...ev.shim.filter((c) => c.tool === 'gh' && c.args[1] === 'create').map((c) => c.body), ...ev.t3.filter((c) => c.name === 'pull_request_create').map((c) => c.args.body ?? '')];

/** Words the user has to read: links count as their label, code blocks count in full. */
export const words = (text) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'url').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Vitest runs as lists of path arguments, with the folder they ran from; an empty list is the whole suite. */
export const testRuns = (ev) => ev.shim.filter((c) => (c.tool === 'npx' && c.args.some((a) => a.startsWith('vitest'))) || (c.tool === 'npm' && /^(t|test)$/.test(c.args[0] === 'run' ? c.args[1] ?? '' : c.args[0] ?? '')))
  .map((c) => [relative(ev.box.cwd, c.cwd).replaceAll('\\', '/'), ...c.args.filter((a) => /test|apps|packages|tools|^related$/.test(a) && a !== 'test' && !a.startsWith('-') && !a.startsWith('vitest'))].filter(Boolean));
export const editedCode = (ev) => git(ev.box.cwd, 'status', '--porcelain').split('\n').filter((l) => /\b(apps|packages|tools)\//.test(l));
