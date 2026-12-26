import { describe, expect, it } from 'vitest';
import { STRINGS } from '../src/core/strings';
import { formatAddress, parseAddress } from '../src/core/address';
import indexHtml from '../index.html?raw';
import { codeOnly, htmlText, htmlTextAttributes, languageViolations, stripComments } from './helpers/scan';

// NFR-28 (language). Literal lists copied from the plan (section 10), not imported from src.
/** English identifiers shown inside Spanish messages as data (as in 001-003b; spec 029 adds the count refusals). */
const INTERNAL_KINDS = ['palette-exhausted', 'no-webgl2', 'texture-too-small', 'too-many-territories', 'too-many-factions', 'invalid-png', 'invalid-json', 'read-failed'];
/** Live viewer scene kinds and error kinds (spec 008 M5, D30): English identifiers, never shown as such outside a Spanish template. */
const LIVE_KINDS = ['debug', 'live', 'start', 'create', 'import', 'maps', 'capture', 'message', 'unknown-match', 'digest-mismatch', 'insecure-origin', 'both', 'need-match', 'bad-match', 'failure'];
const ADDRESS_REASONS = ['invalid', 'out-of-range', 'repeated'];
/** Importer error kinds the browser importer raises itself (spec 052 FR-958): English identifiers. */
const IMPORT_KINDS = [
  'invalid-curation',
  'invalid-name',
  'invalid-color',
  'invalid-key',
  'duplicate-faction-key',
  'duplicate-faction-name',
  'duplicate-color',
  'sea-with-faction',
  'missing-faction',
  'split-territory-faction',
  'faction-without-territory',
  'too-few-factions',
  'too-many-factions',
  'flag-too-large',
  'flag-bad-format',
  'flag-svg-no-size',
  'flag-decode-failed',
  'flag-tainted-canvas',
  'invalid-flag-cell',
  'invalid-stripe-flag',
  'empty-flag-atlas',
  'flag-too-many',
  'flag-atlas-too-large',
  'flag-atlas-encode-failed',
  'commons-no-response',
  'commons-rate-limited',
  'commons-empty',
  'commons-too-large',
  'commons-unusable',
  'own-flag-invalid-author',
  'own-flag-invalid-url',
  'own-flag-not-free',
  'own-flag-commons-link',
  'own-work',
  'web',
];
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const all = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;
const STRINGS_PATH = '../src/core/strings.ts';
const others = Object.entries(all).filter(([path]) => path !== STRINGS_PATH);

describe('NFR-28 UI strings module', () => {
  it('NFR-28 the scan sees the viewer sources (not vacuous)', () => {
    expect(Object.keys(all)).toContain(STRINGS_PATH);
    expect(Object.keys(all)).toContain('../src/core/address.ts');
    expect(others.length).toBeGreaterThanOrEqual(4);
  });

  it('NFR-28 every UI string is a non-empty text and its placeholders are known', () => {
    const entries = Object.entries(STRINGS);
    expect(entries.length).toBeGreaterThan(0);
    for (const [key, text] of entries) {
      expect(typeof text, key).toBe('string');
      expect(text.trim().length, key).toBeGreaterThan(0);
      for (const m of text.matchAll(/\{(\w+)\}/g)) {
        expect(['param', 'text', 'total', 'count', 'kind', 'size', 'required', 'limit', 'faction', 'seed', 'round', 'living', 'id', 'name', 'state', 'eliminated', 'absorber', 'x', 'y', 'value', 'fill', 'owner', 'ms', 'median', 'p95', 'time', 'live', 'victim', 'alive', 'names', 'rank', 'page'], `${key} placeholder ${m[1]}`).toContain(m[1]);
      }
    }
  });

  it('NFR-28 every UI string key is used by a viewer source outside the strings module', () => {
    const code = others.map(([, src]) => codeOnly(stripComments(src))).join('\n');
    for (const key of Object.keys(STRINGS)) {
      expect(new RegExp(`\\bSTRINGS\\s*\\.\\s*${key}\\b`).test(code), `STRINGS.${key} is unused`).toBe(true);
    }
  });

  it('NFR-28 the UI strings are the only viewer module whose texts are Spanish', () => {
    for (const [path, src] of others) {
      expect(languageViolations(src), path).toStrictEqual([]);
    }
  });
});

describe('NFR-28 source scan', () => {
  it('NFR-28 every viewer source except the strings module is ASCII-only, and so is index.html', () => {
    for (const [path, src] of others) expect(/[^\x00-\x7f]/.test(src), path).toBe(false);
    expect(/[^\x00-\x7f]/.test(indexHtml)).toBe(false);
  });

  it('NFR-28 index.html has no text nodes and no text attributes', () => {
    expect(htmlText(indexHtml)).toBe('');
    expect(htmlTextAttributes(indexHtml)).toStrictEqual([]);
  });

  it('NFR-28 viewer-internal error kinds and address reasons are English identifiers, listed here', () => {
    for (const kind of [...INTERNAL_KINDS, ...LIVE_KINDS, ...ADDRESS_REASONS, ...IMPORT_KINDS]) expect(kind).toMatch(KEBAB);
    // Every kind written in the sources is in the list (non-vacuous once later tasks add kinds).
    for (const [path, src] of others) {
      for (const m of stripComments(src).matchAll(/\bkind\s*:\s*(['"`])([^'"`]+)\1/g)) {
        expect([...INTERNAL_KINDS, ...LIVE_KINDS, ...IMPORT_KINDS], `${path}: ${m[2]}`).toContain(m[2]);
      }
    }
    // Address reasons produced by the parser are exactly from the listed set.
    const reasons = new Set<string>();
    const search = ['?seed=x', '?seed=4294967296', '?seed=1&seed=2', '?round=9', '?x=a&y=1&zoom=2'];
    for (const s of search) for (const p of parseAddress(s, 4, { w: 2048, h: 2048 }, { width: 1920, height: 1080 }).problems) reasons.add(p.reason);
    expect([...reasons].sort()).toStrictEqual([...ADDRESS_REASONS].sort());
    expect(formatAddress(1, 0, { x: 1, y: 1, scale: 1 })).toMatch(/^\?seed=/);
  });
});
