// Rewrites shard-weights.json from the log of a green CI run:
//   gh run view <run id> --log | node tools/ci/update-shard-weights.mjs
// Only the balance of the shards depends on these numbers, never which tests run.
import { readFileSync, writeFileSync } from 'node:fs';

const MIN_SECONDS = 2;
const log = readFileSync(0, 'utf8').replace(/\x1b\[[0-9;]*m|\^\[\[[0-9;]*m/g, '');
const found = [...log.matchAll(/✓\s+(\S+\.test\.ts)\s+\(\d+ tests?[^)]*\)\s+(\d+)\s*ms/g)].map((m) => [m[1], Math.round(Number(m[2]) / 1000)]);
if (found.length === 0) throw new Error('no test durations in the log');
const slow = found.filter(([, seconds]) => seconds >= MIN_SECONDS).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
writeFileSync(new URL('./shard-weights.json', import.meta.url), `${JSON.stringify(Object.fromEntries(slow), null, 2)}\n`);
console.log(`${found.length} files read, ${slow.length} listed`);
