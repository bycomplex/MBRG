import { beforeAll, describe, expect, it } from 'vitest';
import { placeFactions, placeTerritories } from '../src/core/label-place';
import { LABEL_PARAMS } from '../src/core/label-params';
import { SHAPE_PARAMS } from '../src/core/shape-params';
import { devRun } from './helpers/label-digest-run';
import type { DevRun } from './helpers/label-digest-run';

// NFR-38: timings are logged (Node is noisy and slower than the reference browser), counts are asserted.
// The numbers: 100 ms per step, 150 ms per round change, 2 s for the first frame (placement at load included).
const P = LABEL_PARAMS;
const SP = SHAPE_PARAMS;

describe('NFR-38 what the placement costs on the dev map, seed 1 (times logged)', { timeout: 300000 }, () => {
  let run: DevRun;
  beforeAll(async () => {
    run = await devRun();
  }, 300000);

  it('NFR-38 territory placement happens once per load (time logged)', () => {
    const t0 = performance.now();
    const again = placeTerritories(run.p, run.territoryAspects, P, SP);
    const ms = performance.now() - t0;
    console.log(`shaped-perf: territory placement at load: first ${run.territoryMs.toFixed(0)} ms, second ${ms.toFixed(0)} ms`);
    expect(again.eligible).toStrictEqual(run.territories.eligible);
  });

  it('NFR-38 a state from scratch and every step and jump with reuse (times and recomputed counts logged)', () => {
    console.log(`shaped-perf: faction placement from scratch per round: ${run.factionMs.map((m) => m.toFixed(0)).join(', ')} ms`);
    const rows: string[] = [];
    let worst = 0;
    for (let from = 0; from <= run.rounds; from++) {
      for (let to = 0; to <= run.rounds; to++) {
        if (from === to) continue;
        const t0 = performance.now();
        const next = placeFactions(run.p, run.tables[to]!, run.factionAspects, P, SP, run.factions[from]);
        const ms = performance.now() - t0;
        if (Math.abs(from - to) === 1) {
          rows.push(`${from}->${to} ${ms.toFixed(0)} ms (in-land recomputed ${next.recomputed.length})`);
          worst = Math.max(worst, ms);
          expect(next.recomputed.length).toBeLessThanOrEqual(to > from ? 1 : 2);
        } else {
          rows.push(`jump ${from}->${to} ${ms.toFixed(0)} ms (in-land recomputed ${next.recomputed.length})`);
        }
      }
    }
    console.log(`shaped-perf: per-step faction placement with reuse:\n  ${rows.join('\n  ')}\n  worst single step ${worst.toFixed(0)} ms`);
  });
});
