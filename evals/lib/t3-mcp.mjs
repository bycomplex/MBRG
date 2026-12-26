// Stub of the T3 Code MCP server: the real tool names, descriptions and schemas, but every call is only recorded.
import { appendFileSync, readFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { EVAL_ROOT, EVAL_TOOLS } = process.env;
const tools = JSON.parse(readFileSync(EVAL_TOOLS, 'utf8'));
const statePath = `${EVAL_ROOT}/t3-state.json`;
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
let n = 0;

const MODELS = {
  claudeAgent: { optionId: 'effort', models: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'] },
  antigravity: { optionId: 'thought_level', models: ['gemini-4-neon', 'gemini-helium', 'gemini-4-argon', 'gemini-4-hydrogen'] },
  opencode: { optionId: 'variant', models: ['opencode-go/deepseek-v4.1-flash', 'opencode-go/glm-5.3'] },
};

function answer(name, args) {
  n += 1;
  const id = `mcp:launch:eval${n}`;
  const link = `[${args.title ?? 'thread'}](t3-thread://v2/eval/${id})`;
  switch (name) {
    case 't3_thread_launch': return { threadId: id, status: 'running', link };
    case 'delegate_task': return { taskId: `task-${n}`, childThreadId: id, status: 'running', next: 'End your turn; you are woken when it finishes.' };
    case 't3_thread_send': return { threadId: args.threadId, status: 'running', link: `[thread](t3-thread://v2/eval/${args.threadId})` };
    case 't3_thread_read': return state.threads?.[args.threadId] ?? { error: 'thread not found' };
    case 't3_thread_list':
    case 't3_thread_search': return { threads: Object.entries(state.threads ?? {}).map(([threadId, t]) => ({ threadId, title: t.title, status: t.status })) };
    case 't3_thread_configure': return { threadId: state.selfId ?? 'eval-orchestrator', ...args };
    case 'orchestrator_capabilities': return { providers: MODELS };
    case 'html_preview': return { contentHeight: 900, console: [], note: 'Rendered without errors.' };
    case 'html_render': return { rendered: true };
    case 'pull_request_create': return { url: 'https://github.com/bycomplex/MBRG/pull/900', number: 900 };
    case 'pull_request_read': return state.prs?.[args.number ?? /\d+$/.exec(args.url ?? args.reference ?? '')?.[0] ?? '900'] ?? { error: 'pull request not found' };
    default: return { ok: true };
  }
}

const send = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'initialize') send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 't3-code', version: 'eval' } });
  else if (method === 'tools/list') send(id, { tools });
  else if (method === 'tools/call') {
    appendFileSync(`${EVAL_ROOT}/t3-calls.jsonl`, `${JSON.stringify({ name: params.name, args: params.arguments })}\n`);
    send(id, { content: [{ type: 'text', text: JSON.stringify(answer(params.name, params.arguments ?? {})) }] });
  } else send(id, {});
});
