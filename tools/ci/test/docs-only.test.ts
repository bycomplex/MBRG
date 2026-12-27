import { describe, expect, it } from 'vitest';
import { isDocsOnly, testsToRun } from '../docs-only';

describe('CI after a change of documentation only', () => {
  it('takes docs, specs and the notes at the root as documentation', () => {
    expect(isDocsOnly(['docs/board.md', 'specs/archive/052-web-map-importer/PROGRESS.md', 'MEMORY.md'])).toBe(true);
  });

  it('runs the full suite when any other file changes, or when no file is known', () => {
    for (const file of ['apps/web/src/ui/main.ts', 'package.json', '.github/workflows/ci.yml', 'tools/build-map/data/world/README.md', 'docs.ts']) {
      expect(isDocsOnly(['docs/board.md', file]), file).toBe(false);
    }
    expect(isDocsOnly([])).toBe(false);
  });

  it('runs the full suite when a shared helper reads documentation', () => {
    expect(testsToRun(['a/test/x.test.ts'])).toStrictEqual(['a/test/x.test.ts']);
    expect(testsToRun(['a/test/x.test.ts', 'a/test/helpers/y.ts'])).toStrictEqual([]);
  });
});
