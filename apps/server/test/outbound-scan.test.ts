import { describe, expect, it } from 'vitest';

// Spec 052 NFR-280: the server calls out from three places only, `service/discord.ts` (sign-in), `service/commons.ts` (the flag
// licence check) and `service/backup-upload.ts` (the off-site backup and its ping, to the addresses the operator configures).
// A new outbound caller is a decision, not a detail: this scan stops it.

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
  it('NFR-280 only the Discord sign-in, the Commons check and the backup upload call out', () => {
    expect(callers(server)).toStrictEqual(['service/backup-upload.ts', 'service/commons.ts', 'service/discord.ts']);
  });

  it('NFR-280 each names its one host', () => {
    const hosts = (name: string): string[] => {
      const raw = Object.entries(server).find(([file]) => shortName(file) === name)![1];
      return [...new Set([...stripComments(raw).matchAll(/https?:\/\/([^/'"`\s]+)/g)].map((m) => m[1] as string))];
    };
    expect(hosts('service/commons.ts')).toStrictEqual(['commons.wikimedia.org']);
    expect(hosts('service/discord.ts')).toStrictEqual(['discord.com']);
    // The backup names no host: only the operator's settings say where it goes.
    expect(hosts('service/backup-upload.ts')).toStrictEqual([]);
  });
});
