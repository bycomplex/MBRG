import { defineConfig } from 'vitest/config';
import { WeightedSequencer } from './tools/ci/weighted-sequencer.ts';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'tools/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    setupFiles: ['apps/web/test/setup-language.ts'],
    sequence: { sequencer: WeightedSequencer },
  },
});
