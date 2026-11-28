import { afterEach, describe, expect, it, vi } from 'vitest';
import { START_ID } from '../src/core/custom-ids';
import { STRINGS } from '../src/core/strings';
import { MATCH_ID, startFake } from './helpers/fake-server';
import type { Fake } from './helpers/fake-server';
import { fakeService, fakeTimers } from './helpers/fake-capture';
import type { FakeService, FakeTimers } from './helpers/fake-capture';
import { CHANNEL, MANAGER, boot, manager, tempState, waitFor } from './helpers/harness';
import type { Bot } from './helpers/harness';
import { TEXTS, applyRound1, finishRound2, revealRound1, revealRound2Forced } from './helpers/journey';

// Spec 041 FR-753 to FR-757 against the fake server and a fake capture service: the round announcement is posted WITH its image.
vi.setConfig({ testTimeout: 30_000 });

const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

async function world(capture: FakeService | 'off' = fakeService(), timers: FakeTimers = fakeTimers()) {
  const fake = await startFake();
  fakes.push(fake);
  const state = tempState();
  cleanups.push(state.remove);
  const bot = boot(fake, state.path, capture === 'off' ? { after: timers.after } : { capture, after: timers.after });
  bots.push(bot);
  await bot.run(manager());
  await waitFor(() => fake.streamCount() === 1);
  await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId });
  await waitFor(() => bot.posts.length === 1);
  return { fake, bot, capture: capture as FakeService, timers };
}

const imagePosts = (bot: Bot) => bot.posts.filter((p) => p.message.image !== undefined);
const imageEdits = (bot: Bot) => bot.edits.filter((e) => e.message.image !== undefined);
const texts = (bot: Bot): string[] => bot.posts.map((p) => p.message.text);
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

describe('FR-753 the announcement carries its image', () => {
  it('FR-753 the announcement of round k waits for its image and is posted once with it, never edited afterwards', async () => {
    const { fake, bot, capture } = await world();
    capture.hold = true;
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => capture.requests.length === 1);
    await pause();
    // Not posted yet: it waits for the image.
    expect(texts(bot)).not.toContain(TEXTS.applied1);
    expect(capture.requests).toStrictEqual([{ matchId: MATCH_ID, mapId: 'europe', round: 1, frame: 'round' }]);
    capture.release();
    await waitFor(() => texts(bot).includes(TEXTS.applied1));
    const posted = bot.posts.filter((p) => p.message.text === TEXTS.applied1);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.channelId).toBe(CHANNEL);
    expect(posted[0]!.message.image?.name).toBe('round-1.png');
    expect(posted[0]!.message.image?.data).toStrictEqual(new Uint8Array([137, 80, 78, 71, 1]));
    // The bot adds no text of its own: the embed is the announcement's.
    expect(posted[0]!.message.embed).toBeDefined();
    await pause();
    expect(imageEdits(bot)).toHaveLength(0);
  });

  it('FR-717 only round-applied events ask for an image, each for its own round, after the round was revealed to the service', async () => {
    const { fake, bot, capture } = await world();
    revealRound1(fake);
    applyRound1(fake);
    revealRound2Forced(fake);
    finishRound2(fake);
    await waitFor(() => texts(bot).includes(TEXTS.finished));
    expect(capture.requests.map((r) => [r.round, r.frame])).toStrictEqual([[1, 'round'], [2, 'round']]);
    // FR-719: every request was announced as revealed before it was made, and never above the revealed round.
    expect(capture.revealed.map((r) => r.round)).toStrictEqual([1, 2]);
    expect(imagePosts(bot).map((p) => [p.message.text, p.message.image?.name])).toStrictEqual([
      [TEXTS.applied1, 'round-1.png'],
      [TEXTS.applied2, 'round-2.png'],
    ]);
    expect(imageEdits(bot)).toHaveLength(0);
  });
});

describe('FR-756 the wait holds back what follows, no longer than the limit', () => {
  it('FR-756 nothing of the match is posted after the announcement while it waits, and everything follows in order once it is out', async () => {
    const { fake, bot, capture } = await world();
    capture.hold = true;
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => capture.requests.length === 1);
    await pause();
    expect(texts(bot)).not.toContain(TEXTS.winners1b);
    capture.release();
    await waitFor(() => texts(bot).includes(TEXTS.opened2));
    expect(texts(bot)).toStrictEqual([TEXTS.opened1, TEXTS.reveal1, TEXTS.winners1, TEXTS.applied1, TEXTS.winners1b, TEXTS.opened2]);
  });

  it('FR-756 the next prediction message counts from its posting: 30 s left at the report, 5 s lost waiting for the image, 25 s shown', async () => {
    const { fake, bot, capture } = await world();
    revealRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1));
    capture.hold = true;
    bot.wall = 1_000;
    fake.results.set('1/2', []);
    fake.emit({ type: 'phase-closed', round: 1, phase: 2, at: 60_000 }, { stage: 'locked' });
    fake.emit(
      { type: 'round-applied', round: 1, record: { round: 1, eliminated: 1, absorber: 2, transferred: [1] }, stateDigest: 'd'.repeat(64), appliedAt: 65_000 },
      { stage: 'phase-1', appliedRounds: 1, state: { mode: 'classic', round: 1, owners: [[1, 2], [2, 2], [3, 3]] }, victim: undefined },
    );
    fake.emit({ type: 'schedule', stage: 'phase-1', schedule: { c1: 95_000, c2: 125_000, a: 130_000 }, reportedTime: 65_000 });
    await waitFor(() => capture.requests.length === 1);
    await pause();
    // The announcement has been waiting for 5 s on the bot's clock.
    bot.wall = 6_000;
    capture.release();
    await waitFor(() => texts(bot).includes(TEXTS.opened2));
    const opened = bot.posts.find((p) => p.message.text === TEXTS.opened2)!;
    expect(opened.message.buttons[0]).toMatchObject({ label: 'Predecir · 25 s' });
  });

  it('FR-754 an image that is not ready 6 s after the event: the announcement goes out as text and the late image is never added', async () => {
    const { fake, bot, capture, timers } = await world();
    capture.hold = true;
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => capture.requests.length === 1);
    await waitFor(() => timers.pending().includes(6000));
    await pause();
    expect(texts(bot)).not.toContain(TEXTS.applied1);
    timers.fireUpTo(6000);
    await waitFor(() => texts(bot).includes(TEXTS.applied1));
    expect(imagePosts(bot)).toHaveLength(0);
    expect(bot.logs).toContain('image-missing');
    capture.release();
    await pause();
    expect(imageEdits(bot)).toHaveLength(0);
    expect(bot.posts.filter((p) => p.message.text === TEXTS.applied1)).toHaveLength(1);
  });

  it('FR-754 a capture that is ready in time leaves no timer behind', async () => {
    const { fake, bot, timers } = await world();
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1b));
    expect(timers.pending()).toEqual([]);
  });
});

describe('FR-754 FR-755 FR-757 failures never lose the announcement', () => {
  it('FR-754 a capture that fails: the announcement goes out at once as text, no error text in the channel, the failure is logged', async () => {
    const { fake, bot, capture } = await world();
    capture.mode = 'none';
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1b));
    expect(imagePosts(bot)).toHaveLength(0);
    expect(imageEdits(bot)).toHaveLength(0);
    expect(texts(bot).join('\n')).not.toContain(STRINGS.mapUnavailable);
    expect(texts(bot)).toContain(TEXTS.applied1);
    expect(bot.logs).toContain('image-missing');
  });

  it('FR-755 a post Discord refuses with the image is made once more without it: the announcement is never lost', async () => {
    const { fake, bot } = await world();
    bot.failImagePosts = true;
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1b));
    expect(bot.posts.filter((p) => p.message.text === TEXTS.applied1)).toHaveLength(1);
    expect(imagePosts(bot)).toHaveLength(0);
    expect(bot.logs).toContain('image-post-failed');
  });

  it('FR-757 with no capture service the announcement is posted at once, as before: nothing requested, no timer, no image', async () => {
    const { fake, bot, timers } = await world('off');
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1b));
    expect(imagePosts(bot)).toHaveLength(0);
    expect(timers.pending()).toEqual([]);
    expect(bot.logs).not.toContain('image-missing');
  });
});
