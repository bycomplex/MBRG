// A stand-in for the validator child: the job's `staged` field names what to do (a mode), so the parent's handling of every
// way a child can end is tested without a real package. Plain JavaScript, no loader: it also proves the parent passes no secret.
const job = JSON.parse(process.argv[2] ?? '{}');
const mode = String(job.staged);
const digest = 'a'.repeat(64);
const good = (name) => ({ ok: true, name, digest, territories: 2, factions: 2, bytes: 10 });
const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`, () => process.exit(0));

if (mode === 'ok') say(good('stub'));
else if (mode === 'env') say(good(Object.keys(process.env).sort().join(',')));
else if (mode.startsWith('delay:')) setTimeout(() => say(good(mode)), Number(mode.slice(6)));
else if (mode === 'invalid') say({ ok: false, kind: 'invalid-package', items: ['invalid-png', 'duplicate-color'] });
else if (mode === 'flags') say({ ok: false, kind: 'flags-not-supported' });
else if (mode === 'garbage') {
  process.stdout.write('not json\n', () => process.exit(0));
} else if (mode === 'shape') say({ ok: true, name: 'x', digest: 'short', territories: 1, factions: 1, bytes: 1 });
else if (mode === 'big') process.stdout.write('x'.repeat(100_000), () => setTimeout(() => process.exit(0), 5_000));
else if (mode === 'hang') setInterval(() => {}, 1_000);
else if (mode === 'crash') process.exit(3);
else if (mode === 'throw') throw new Error('boom');
else if (mode === 'oom') {
  const keep = [];
  for (;;) keep.push(new Array(1_000_000).fill('x'));
} else process.exit(9);
