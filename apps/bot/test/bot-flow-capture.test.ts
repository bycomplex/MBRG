import { afterEach, describe, expect, it, vi } from 'vitest';
import { START_ID } from '../src/core/custom-ids';
import type { Reply } from '../src/core/model';
import { SPANISH as STRINGS } from '../src/core/strings';
import { MATCH_ID, startFake } from './helpers/fake-server';
import type { Fake } from './helpers/fake-server';
import { fakeService } from './helpers/fake-capture';
import type { FakeService } from './helpers/fake-capture';
import { CHANNEL, MANAGER, boot, manager, tempState, waitFor } from './helpers/harness';
import type { Bot } from './helpers/harness';
import { TEXTS, applyRound1, revealRound1 } from './helpers/journey';

// Spec 038 flows against the fake server and a fake capture service: the map command (the round image is in bot-flow-round-image.test.ts).
vi.setConfig({ testTimeout: 30_000 });

const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

async function world(capture: FakeService | 'off' = fakeService()) {
  const fake = await startFake();
  fakes.push(fake);
  const state = tempState();
  cleanups.push(state.remove);
  const bot = boot(fake, state.path, capture === 'off' ? { language: 'es' } : { capture, language: 'es' });
  bots.push(bot);
  await bot.run(manager());
  await waitFor(() => fake.streamCount() === 1);
  await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId });
  await waitFor(() => bot.posts.length === 1);
  return { fake, bot, capture: capture as FakeService };
}

const textOf = (reply: Reply): string => (reply.type === 'text' ? reply.text : `<${reply.type}>`);

describe('FR-720 FR-721 FR-722 the map command', () => {
  it('FR-720 answers the member with the full map of the last revealed round, as an image and nothing else', async () => {
    const { fake, bot, capture } = await world();
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text === TEXTS.winners1b));
    await waitFor(() => bot.store.get(CHANNEL)?.appliedRounds === 1);
    const reply = await bot.run({ type: 'map' });
    expect(reply).toStrictEqual({ type: 'image', image: { name: 'map-1.png', data: new Uint8Array([137, 80, 78, 71, 1]) } });
    expect(capture.requests.at(-1)).toStrictEqual({ matchId: MATCH_ID, mapId: 'europe', round: 1, frame: 'full', lang: 'es' });
  });

  it('FR-721 no round revealed yet: the starting map, round 0', async () => {
    const { bot, capture } = await world();
    const reply = await bot.run({ type: 'map' });
    expect(reply.type).toBe('image');
    expect(capture.requests.at(-1)).toMatchObject({ round: 0, frame: 'full' });
  });

  it('FR-721 a channel with no followed match gets one private sentence and nothing is captured', async () => {
    const fake = await startFake();
    fakes.push(fake);
    const state = tempState();
    cleanups.push(state.remove);
    const capture = fakeService();
    const bot = boot(fake, state.path, { capture, language: 'es' });
    bots.push(bot);
    expect(textOf(await bot.run({ type: 'map' }))).toBe(STRINGS.notFollowing);
    expect(capture.requests).toHaveLength(0);
  });

  it('FR-722 a capture that fails: one private sentence that the map is not available', async () => {
    const { bot, capture } = await world();
    capture.mode = 'none';
    expect(textOf(await bot.run({ type: 'map' }))).toBe(STRINGS.mapUnavailable);
  });

  it('FR-726 with images off the command says the map is not available', async () => {
    const { bot } = await world('off');
    expect(textOf(await bot.run({ type: 'map' }))).toBe(STRINGS.mapUnavailable);
  });
});
