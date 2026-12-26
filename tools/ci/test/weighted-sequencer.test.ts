import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import weights from '../shard-weights.json' with { type: 'json' };
import { DEFAULT_SECONDS, secondsOf, splitByWeight } from '../weighted-sequencer';

const files = [40, 30, 20, 10, 10, 5, 1, 1, 1].map((seconds, i) => ({ key: `f${i}`, seconds }));

describe('the CI shards', () => {
  it('put every file in exactly one shard, for any number of shards', () => {
    for (const count of [1, 2, 3, 6, 20]) {
      const shards = splitByWeight(files, count);
      expect(shards).toHaveLength(count);
      expect(shards.flat().map((f) => f.key).sort()).toStrictEqual(files.map((f) => f.key).sort());
    }
  });

  it('do not depend on the order the files are found in', () => {
    expect(splitByWeight([...files].reverse(), 3)).toStrictEqual(splitByWeight(files, 3));
  });

  it('balance the seconds, not the number of files', () => {
    const totals = splitByWeight(files, 3).map((s) => s.reduce((n, f) => n + f.seconds, 0));
    expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(3);
  });

  it('list only files that exist; a new file takes the default', () => {
    for (const file of Object.keys(weights)) expect(existsSync(new URL(`../../../${file}`, import.meta.url)), file).toBe(true);
    expect(secondsOf('apps/web/test/not-listed.test.ts')).toBe(DEFAULT_SECONDS);
  });
});
