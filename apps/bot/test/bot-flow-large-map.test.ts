import { afterEach, describe, expect, it, vi } from 'vitest';
import { SPANISH as STRINGS } from '../src/core/strings';
import { startFake } from './helpers/fake-server';
import type { Fake } from './helpers/fake-server';
import { fakeService } from './helpers/fake-capture';
import { MANAGER, boot, manager, tempState } from './helpers/harness';
import type { Bot } from './helpers/harness';

// Spec 044 FR-781..FR-784 against the fake server: the creation timing of a `fast` match on a map with thousands of territories.
vi.setConfig({ testTimeout: 30_000 });

const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

async function world(territories: number | undefined, images = true) {
  const fake = await startFake();
  fake.mapTerritories = territories;
  fakes.push(fake);
  const state = tempState();
  cleanups.push(state.remove);
  const bot = boot(fake, state.path, images ? { capture: fakeService(), language: 'es' } : { language: 'es' });
  bots.push(bot);
  return { fake, bot };
}
const creations = (fake: Fake) => fake.requests.filter((r) => r.method === 'POST' && r.path === '/matches');
const mapReads = (fake: Fake) => fake.requests.filter((r) => r.method === 'GET' && r.path === '/maps/europe/map.json');
const timingOf = (fake: Fake) => (creations(fake)[0]!.body as { timing: unknown }).timing;
const textOf = (reply: { type: string; messages?: readonly { text: string }[] }): string => (reply.messages ?? []).map((m) => m.text).join('\n');

// The fake's bounds are minInterval 30, minPhase1 10, minPhase2 5: fast = 30/10/5, normal = 60/30/5, slow = 300/150/5.
const FAST = { i: 30, l1: 10, l2: 5 };
const NORMAL = { i: 60, l1: 30, l2: 5 };
const SLOW = { i: 300, l1: 150, l2: 5 };

describe('FR-781 FR-782 a fast creation on a very large map is made as normal, and the lobby says so', () => {
  it('FR-781 FR-782 8778 territories + images: timing of normal and one sentence in the lobby message', async () => {
    const { fake, bot } = await world(8778);
    const reply = await bot.run(manager({ pace: 'fast' }));
    expect(timingOf(fake)).toStrictEqual(NORMAL);
    expect(reply.type).toBe('channel');
    expect(textOf(reply as never)).toContain(STRINGS.paceLifted);
  });

  it('FR-781 the threshold: 1999 territories stay fast (no sentence), 2000 lift', async () => {
    const small = await world(1999);
    const keep = await small.bot.run(manager({ pace: 'fast' }));
    expect(timingOf(small.fake)).toStrictEqual(FAST);
    expect(textOf(keep as never)).not.toContain(STRINGS.paceLifted);
    const edge = await world(2000);
    await edge.bot.run(manager({ pace: 'fast' }));
    expect(timingOf(edge.fake)).toStrictEqual(NORMAL);
  });

  it('FR-784 normal and slow are created as asked, with no sentence and no map read', async () => {
    for (const [pace, timing] of [['normal', NORMAL], ['slow', SLOW]] as const) {
      const { fake, bot } = await world(8778);
      const reply = await bot.run(manager({ pace }));
      expect(timingOf(fake)).toStrictEqual(timing);
      expect(textOf(reply as never)).not.toContain(STRINGS.paceLifted);
      expect(mapReads(fake)).toHaveLength(0);
    }
  });

  it('FR-781 with images off nothing is lifted (no captures, no cost) and the map is not read', async () => {
    const { fake, bot } = await world(8778, false);
    const reply = await bot.run(manager({ pace: 'fast' }));
    expect(timingOf(fake)).toStrictEqual(FAST);
    expect(textOf(reply as never)).not.toContain(STRINGS.paceLifted);
    expect(mapReads(fake)).toHaveLength(0);
  });

  it('FR-783 a map file that cannot be read lifts nothing and the match is created as asked', async () => {
    const { fake, bot } = await world(undefined);
    const reply = await bot.run(manager({ pace: 'fast' }));
    expect(reply.type).toBe('channel');
    expect(timingOf(fake)).toStrictEqual(FAST);
    expect(textOf(reply as never)).not.toContain(STRINGS.paceLifted);
  });

  it('FR-783 the territory count of a map is read once and kept', async () => {
    const { fake, bot } = await world(8778);
    await bot.run(manager({ pace: 'fast' }));
    // A second creation in another channel asks for the same map: the count is already known.
    await bot.run(manager({ pace: 'fast' }), { ...MANAGER, channelId: '123456789012345678' });
    expect(creations(fake)).toHaveLength(2);
    expect((creations(fake)[1]!.body as { timing: unknown }).timing).toStrictEqual(NORMAL);
    expect(mapReads(fake)).toHaveLength(1);
    expect(mapReads(fake)[0]!.bearer).toBeUndefined();
  });
});
