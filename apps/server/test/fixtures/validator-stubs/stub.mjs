// A stand-in for the validator child: the job's `staged` field names what to do (a mode), so the parent's handling of every
// way a child can end is tested without a real package. Plain JavaScript, no loader: it also proves the parent passes no secret.
const job = JSON.parse(process.argv[2] ?? '{}');
const mode = String(job.staged);
const digest = 'a'.repeat(64);
const good = (name) => ({ ok: true, name, digest, territories: 2, factions: 2, bytes: 10 });
const say = (value) => process.send(value, () => process.exit(0));

if (mode === 'ok') say(good('stub'));
else if (mode === 'env') say(good(Object.keys(process.env).sort().join(',')));
else if (mode.startsWith('delay:')) setTimeout(() => say(good(mode)), Number(mode.slice(6)));
else if (mode === 'invalid') say({ ok: false, kind: 'invalid-package', items: ['invalid-png', 'duplicate-color'] });
else if (mode === 'flags') say({ ...good('stub'), flags: { sha256: digest, provenanceJson: '{}', commons: [{ slot: 0, title: 'File:X.svg', sha1: 'b'.repeat(40) }] } });
else if (mode === 'badflags') say({ ...good('stub'), flags: { sha256: digest, provenanceJson: '{}', commons: [{ slot: 0, title: 'File:X.svg', sha1: 'short' }] } });
else if (mode === 'garbage') say('not an object');
else if (mode === 'silent') process.exit(0);
else if (mode === 'shape') say({ ok: true, name: 'x', digest: 'short', territories: 1, factions: 1, bytes: 1 });
else if (mode === 'big') say({ ok: false, kind: 'invalid-package', items: Array.from({ length: 5_000 }, () => 'x') });
else if (mode === 'hang') setInterval(() => {}, 1_000);
else if (mode === 'crash') process.exit(3);
else if (mode === 'throw') throw new Error('boom');
else if (mode === 'oom') {
  const keep = [];
  for (;;) keep.push(new Array(1_000_000).fill('x'));
} else process.exit(9);
