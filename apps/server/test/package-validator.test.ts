import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PACKAGE_TOO_HEAVY, createPackageValidator } from '../src/service/package-validator';
import type { PackageValidator, ValidationJob, ValidatorEvent } from '../src/service/package-validator';

// Spec 052 T1.5 (FR-964, FR-965, NFR-279): the parent of the validator child. A plain-JavaScript stub plays the child, so each
// way a child can end (good, refused, flagged, garbage, huge output, hang, crash, out of memory) is checked quickly and without
// a package. The real child is driven in `validator-child.test.ts`.

const STUB = fileURLToPath(new URL('./fixtures/validator-stubs/stub.mjs', import.meta.url));
const LIMITS = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
const job = (mode: string): ValidationJob => ({ staged: mode, outDir: 'unused', limits: LIMITS });

const open: PackageValidator[] = [];
function make(overrides: Partial<Parameters<typeof createPackageValidator>[0]> = {}): { validator: PackageValidator; events: ValidatorEvent[] } {
  const events: ValidatorEvent[] = [];
  const validator = createPackageValidator({ heapMb: 64, timeoutMs: 10_000, queue: 4, script: STUB, execArgv: [], onEvent: (e) => events.push(e), ...overrides });
  open.push(validator);
  return { validator, events };
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((v) => v.close()));
});

describe('spec 052 T1.5 the validator parent: every way a child ends', () => {
  it('FR-964 a good package gives its facts (name, digest, counts, bytes) and nothing else', async () => {
    const { validator } = make();
    expect(await validator.validate(job('ok'))).toStrictEqual({ ok: true, name: 'stub', digest: 'a'.repeat(64), territories: 2, factions: 2, bytes: 10 });
  });

  it('NFR-279 the child gets an EMPTY environment: no secret, no variable of ours', async () => {
    const { validator } = make();
    process.env.MBRG_OPERATOR_CREDENTIAL = 'PLANTEDoperatorCred0000';
    try {
      const outcome = await validator.validate(job('env'));
      // "Empty" is what the operating system gives a process started with `env: {}`: Windows adds its own system variables
      // (SYSTEMROOT, PATH...), Linux adds none. Measure that baseline rather than assume it; nothing of ours may be beyond it.
      const baseline = spawnSync(process.execPath, ['-e', 'console.log(Object.keys(process.env).sort().join(","))'], { env: {}, encoding: 'utf8' }).stdout.trim();
      expect(outcome.ok && outcome.name).toBe(baseline);
      expect(outcome.ok && outcome.name).not.toMatch(/MBRG|SECRET|TOKEN|CREDENTIAL/i);
    } finally {
      delete process.env.MBRG_OPERATOR_CREDENTIAL;
    }
  });

  it('FR-964 the replies of the child pass through closed: an invalid package (its items), a flagged one; another shape is a crash', async () => {
    const { validator } = make();
    expect(await validator.validate(job('invalid'))).toStrictEqual({ ok: false, kind: 'invalid-package', items: ['invalid-png', 'duplicate-color'] });
    expect(await validator.validate(job('flags'))).toMatchObject({ ok: true, flags: { sha256: 'a'.repeat(64), commons: [{ slot: 0, title: 'File:X.svg', sha1: 'b'.repeat(40) }] } });
    expect(await validator.validate(job('badflags'))).toStrictEqual({ ok: false, kind: 'unavailable' });
  });

  it('FR-965 a child that outlives the timeout is killed: validator-timeout, and the event is closed', async () => {
    const { validator, events } = make({ timeoutMs: 300 });
    const started = Date.now();
    expect(await validator.validate(job('hang'))).toStrictEqual({ ok: false, kind: 'validator-timeout' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(events).toStrictEqual(['validator-timeout']);
    // The slot is free again and the next job runs.
    expect((await validator.validate(job('ok'))).ok).toBe(true);
  });

  it('FR-965 a child that runs out of memory under the heap cap is a package too heavy for the caps', async () => {
    const { validator, events } = make({ heapMb: 24 });
    expect(await validator.validate(job('oom'))).toStrictEqual({ ok: false, kind: 'invalid-package', items: [PACKAGE_TOO_HEAVY] });
    expect(events).toStrictEqual(['validator-out-of-memory']);
  }, 60_000);

  it('NFR-279 a crash, an exception, a bad exit code, garbage, a message of the wrong type, no message at all, a wrong shape and an endless list are all "unavailable"', async () => {
    for (const mode of ['crash', 'throw', 'unknown-mode', 'garbage', 'silent', 'shape', 'big']) {
      const { validator, events } = make();
      expect(await validator.validate(job(mode)), mode).toStrictEqual({ ok: false, kind: 'unavailable' });
      expect(events, mode).toStrictEqual(['validator-crashed']);
    }
  }, 60_000);

  it('NFR-279 a child that cannot start (no such script, bad loader) is "unavailable", never an exception', async () => {
    const { validator } = make({ script: STUB + '.missing' });
    expect(await validator.validate(job('ok'))).toStrictEqual({ ok: false, kind: 'unavailable' });
    const bad = make({ execArgv: ['--no-such-flag-at-all'] }).validator;
    expect(await bad.validate(job('ok'))).toStrictEqual({ ok: false, kind: 'unavailable' });
  });
});

describe('spec 052 T1.5 the queue: one running, four waiting, the next refused', () => {
  it('FR-965 with 1 running + 4 waiting the sixth job gets validator-busy at once; the five run in order, one at a time', async () => {
    const { validator, events } = make();
    const jobs = Array.from({ length: 5 }, (_, i) => validator.validate(job(`delay:${400 + i}`)));
    expect(validator.load()).toStrictEqual({ running: 1, waiting: 4 });
    const sixth = await validator.validate(job('ok'));
    expect(sixth).toStrictEqual({ ok: false, kind: 'validator-busy' });
    expect(events).toStrictEqual(['validator-busy']);
    const done = await Promise.all(jobs);
    expect(done.map((o) => o.ok && o.name)).toStrictEqual(['delay:400', 'delay:401', 'delay:402', 'delay:403', 'delay:404']);
    expect(validator.load()).toStrictEqual({ running: 0, waiting: 0 });
    // Space again.
    expect((await validator.validate(job('ok'))).ok).toBe(true);
  }, 60_000);

  it('FR-965 never two children at once: the work is serialised', async () => {
    const { validator } = make();
    const started = Date.now();
    await Promise.all([validator.validate(job('delay:500')), validator.validate(job('delay:500'))]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  }, 30_000);

  it('FR-965 a queue of 0 runs one job and refuses the rest; 3 waiting allows the fourth to be refused', async () => {
    const zero = make({ queue: 0 }).validator;
    const first = zero.validate(job('delay:500'));
    expect(await zero.validate(job('ok'))).toStrictEqual({ ok: false, kind: 'validator-busy' });
    expect((await first).ok).toBe(true);
    const three = make({ queue: 3 }).validator;
    const four = [0, 1, 2, 3].map((i) => three.validate(job(`delay:${300 + i}`)));
    expect(await three.validate(job('ok'))).toStrictEqual({ ok: false, kind: 'validator-busy' });
    expect((await Promise.all(four)).every((o) => o.ok)).toBe(true);
  }, 30_000);

  it('FR-965 a refused job leaves no trace: the running and waiting counts do not change', async () => {
    const { validator } = make({ queue: 1 });
    const jobs = [validator.validate(job('delay:400')), validator.validate(job('delay:400'))];
    for (let i = 0; i < 3; i++) await validator.validate(job('ok'));
    expect(validator.load()).toStrictEqual({ running: 1, waiting: 1 });
    await Promise.all(jobs);
  }, 30_000);

  it('NFR-279 a timed-out job does not stop the queue behind it', async () => {
    const { validator } = make({ timeoutMs: 400 });
    const [slow, after] = await Promise.all([validator.validate(job('hang')), validator.validate(job('ok'))]);
    expect(slow).toStrictEqual({ ok: false, kind: 'validator-timeout' });
    expect(after.ok).toBe(true);
  }, 30_000);
});

describe('spec 052 T1.5 shutdown with a job running', () => {
  it('NFR-279 close kills the running child, answers the running and the waiting jobs "unavailable" and refuses new ones', async () => {
    const { validator } = make();
    const running = validator.validate(job('hang'));
    const waiting = validator.validate(job('ok'));
    expect(validator.load()).toStrictEqual({ running: 1, waiting: 1 });
    const started = Date.now();
    await validator.close();
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await running).toStrictEqual({ ok: false, kind: 'unavailable' });
    expect(await waiting).toStrictEqual({ ok: false, kind: 'unavailable' });
    expect(await validator.validate(job('ok'))).toStrictEqual({ ok: false, kind: 'unavailable' });
    expect(validator.load()).toStrictEqual({ running: 0, waiting: 0 });
    await validator.close(); // twice is fine
  });

  it('NFR-279 closing an idle validator resolves at once', async () => {
    const { validator } = make();
    await validator.close();
    expect(await validator.validate(job('ok'))).toStrictEqual({ ok: false, kind: 'unavailable' });
  });
});
