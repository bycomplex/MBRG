import { describe, expect, it } from 'vitest';
import { codeOnly } from './helpers/scan';

// Number scan (NFR-39). Forbidden operations are copied from the spec ("Number reference"), not imported.
const all = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sourceOf = (path: string): string => Object.entries(all).find(([p]) => p === `../src/${path}`)?.[1] ?? '';

const NUMBER_FILES = [
  'core/shape-params.ts',
  'core/label-axis.ts',
  'core/label-shape.ts',
  'core/label-frame.ts',
  'core/label-input.ts',
  'core/label-counts.ts',
  'core/label-layout.ts',
  'core/regions.ts',
];

const ALLOWED_MATH = new Set(['sqrt', 'abs', 'min', 'max', 'floor', 'ceil', 'PI']);

/** Violations of the NFR-39 operation list in the code of one source (comments and strings stripped). */
function numberViolations(src: string): string[] {
  const code = codeOnly(src);
  const found: string[] = [];
  // `**` and `**=` with anything but a BigInt literal exponent (digits followed by n).
  for (const m of code.matchAll(/\*\*=?(?!\s*\d+n\b)/g)) found.push(`power operator at ${m.index}`);
  for (const m of code.matchAll(/\bMath\s*\.\s*([A-Za-z0-9_]+)/g)) {
    if (!ALLOWED_MATH.has(m[1]!)) found.push(`Math.${m[1]!}`);
  }
  // Destructured or aliased Math members escape the dotted scan: refuse any other use of the name.
  for (const m of code.matchAll(/\bMath\b(?!\s*\.)/g)) found.push(`bare Math at ${m.index}`);
  return found;
}

describe('NFR-39 the number scan', () => {
  it('NFR-39 the scan sees every listed file that exists (not vacuous)', () => {
    for (const path of NUMBER_FILES) expect(sourceOf(path).length, path).toBeGreaterThan(0);
  });

  it('NFR-39 the number files use none of the excluded operations on doubles', () => {
    for (const path of NUMBER_FILES) expect(numberViolations(sourceOf(path)), path).toStrictEqual([]);
  });
});
