import { describe, expect, it } from 'vitest';

// Spec 052 NFR-280: the server calls out from two places only, `service/discord.ts` (sign-in) and `service/commons.ts` (the flag
// licence check). A new outbound caller is a decision, not a detail: this scan stops it.

const server = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const STRING_LITERAL = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/;
const TOKENS = new RegExp(`(${STRING_LITERAL.source})|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/.*$`, 'gm');
const stripComments = (src: string): string => src.replace(TOKENS, (_m, s: string | undefined) => s ?? '');
const codeOnly = (src: string): string => src.replace(TOKENS, (_m, s: string | undefined) => (s === undefined ? '' : '""'));
const shortName = (file: string): string => file.replace(/^.*\/src\//, '');

/** Ways out of the process over the network. `node:http` is the listener's; only its client calls are a way out. */
const calls = (raw: string): boolean =>
  /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\b/.test(codeOnly(raw)) ||
  /(?:\bfrom|\bimport\s*\(?)\s*['"](?:(?:node:)?(?:https|net|tls|dns|dgram|http2)(?:\/[a-z]+)?|undici)['"]/.test(stripComments(raw)) ||
  /\bhttp\s*\.\s*(?:request|get)\s*\(|import\s*\{[^}]*\b(?:request|get)\b[^}]*\}\s*from\s*['"](?:node:)?http['"]/.test(stripComments(raw));

const callers = (files: Record<string, string>): string[] =>
  Object.entries(files)
    .filter(([, raw]) => calls(raw))
    .map(([file]) => shortName(file))
    .sort();

describe('outbound calls of the server', () => {
  it('NFR-280 only the Discord sign-in and the Commons check call out', () => {
    expect(callers(server)).toStrictEqual(['service/commons.ts', 'service/discord.ts']);
  });

  it('NFR-280 each names its one host', () => {
    const hosts = (name: string): string[] => {
      const raw = Object.entries(server).find(([file]) => shortName(file) === name)![1];
      return [...new Set([...stripComments(raw).matchAll(/https?:\/\/([^/'"`\s]+)/g)].map((m) => m[1] as string))];
    };
    expect(hosts('service/commons.ts')).toStrictEqual(['commons.wikimedia.org']);
    expect(hosts('service/discord.ts')).toStrictEqual(['discord.com']);
  });

  it('NFR-280 the scan sees planted ways out and ignores comments and strings', () => {
    const planted = {
      '../src/a.ts': 'await fetch(url);',
      '../src/b.ts': "import { request } from 'node:https';",
      '../src/c.ts': "import * as net from 'net';",
      '../src/d.ts': "import http from 'node:http';\nhttp.get(url);",
      '../src/e.ts': "import { request } from 'node:http';",
      '../src/quiet.ts': "// fetch(url)\nconst s = 'fetch';\nimport { createServer } from 'node:http';",
    };
    expect(callers(planted)).toStrictEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts']);
  });
});
