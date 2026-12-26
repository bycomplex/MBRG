import { BaseSequencer, type TestSpecification } from 'vitest/node';
import weights from './shard-weights.json' with { type: 'json' };

/** Seconds given to a file that is not in `shard-weights.json`: only the slow files are listed. */
export const DEFAULT_SECONDS = 0.5;

export interface WeightedFile {
  key: string;
  seconds: number;
}

/** Slowest first; the path breaks ties, so every shard computes the same order. */
export function bySeconds(a: WeightedFile, b: WeightedFile): number {
  return b.seconds - a.seconds || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/** Gives each file, slowest first, to the shard with the least work so far. Every file lands in exactly one shard. */
export function splitByWeight<T extends WeightedFile>(files: readonly T[], count: number): T[][] {
  const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] as T[] }));
  for (const file of [...files].sort(bySeconds)) {
    const lightest = shards.reduce((best, s) => (s.seconds < best.seconds ? s : best));
    lightest.files.push(file);
    lightest.seconds += file.seconds;
  }
  return shards.map((s) => s.files);
}

export function secondsOf(key: string): number {
  return (weights as Record<string, number>)[key] ?? DEFAULT_SECONDS;
}

/** Splits `--shard` by recorded duration instead of file count. Runs without `--shard` keep the order of Vitest. */
export class WeightedSequencer extends BaseSequencer {
  private weigh(files: readonly TestSpecification[]): (WeightedFile & { spec: TestSpecification })[] {
    const root = `${this.ctx.config.root.replaceAll('\\', '/')}/`;
    return files.map((spec) => {
      const key = spec.moduleId.replaceAll('\\', '/').replace(root, '');
      return { spec, key, seconds: secondsOf(key) };
    });
  }

  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    return splitByWeight(this.weigh(files), count)[index - 1]!.map((f) => f.spec);
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    if (this.ctx.config.shard === undefined) return super.sort(files);
    return this.weigh(files).sort(bySeconds).map((f) => f.spec);
  }
}
