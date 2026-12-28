import { afterEach, describe, expect, it, vi } from 'vitest';
import { START_ID } from '../src/core/custom-ids';
import { SPANISH as STRINGS } from '../src/core/strings';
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
  const bot = boot(fake, state.path, capture === 'off' ? { after: timers.after, language: 'es' } : { capture, after: timers.after, language: 'es' });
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
const imageLines = (bot: Bot): string[] => bot.logs.filter((line) => line.startsWith('image-late') || line.startsWith('image-missing'));
/** The id the harness gave the (single) post with this text. */
const idOf = (bot: Bot, text: string): string => `message-${bot.posts.findIndex((p) => p.message.text === text) + 1}`;

/** Round 1 is applied, its capture is held and the 6 s wait runs out: the announcement is out as text. */
async function lateRound1(over: { mode?: 'image' | 'none' } = {}) {
  const w = await world();
  w.capture.hold = true;
  if (over.mode !== undefined) w.capture.mode = over.mode;
  revealRound1(w.fake);
  applyRound1(w.fake);
  await waitFor(() => w.capture.requests.length === 1 && w.timers.pending().includes(6000));
  w.bot.wall = 6_000;
  w.timers.fireUpTo(6000);
  await waitFor(() => texts(w.bot).includes(TEXTS.opened2));
  return w;
}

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
    expect(capture.requests).toStrictEqual([{ matchId: MATCH_ID, mapId: 'europe', round: 1, frame: 'round', lang: 'es' }]);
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

  it('FR-717 round-applied events ask for their round image after revealing the round, and match-finished asks for the final image', async () => {
    const { fake, bot, capture } = await world();
    revealRound1(fake);
    applyRound1(fake);
    revealRound2Forced(fake);
    finishRound2(fake);
    await waitFor(() => texts(bot).includes(TEXTS.finished));
    await waitFor(() => imageEdits(bot).length === 1);
    expect(capture.requests.map((r) => [r.round, r.frame])).toStrictEqual([[1, 'round'], [2, 'round'], [2, 'final']]);
    // FR-719: every round request was announced as revealed before it was made, and never above the revealed round.
    expect(capture.revealed.map((r) => r.round)).toStrictEqual([1, 2]);
    expect(imagePosts(bot).map((p) => [p.message.text, p.message.image?.name])).toStrictEqual([
      [TEXTS.applied1, 'round-1.png'],
      [TEXTS.applied2, 'round-2.png'],
    ]);
    expect(imageEdits(bot).map((e) => [e.messageId, e.message.image?.name])).toStrictEqual([[idOf(bot, TEXTS.finished), 'final-2.png']]);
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

  it('FR-754 an image that is not ready 6 s after the event: the announcement goes out as text', async () => {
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
    expect(imageLines(bot)).toStrictEqual(['image-missing round=1 map=europe reason=failed ms=0']);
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
    expect(imageLines(bot)).toStrictEqual(['image-missing round=1 map=europe reason=post-refused ms=0']);
    await pause();
    expect(imageEdits(bot)).toHaveLength(0);
  });

  it('FR-757 with no capture service the announcement is posted at once, as before: nothing requested, no timer, no image', async () => {
    const { fake, bot, timers } = await world('off');
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1b));
    expect(imagePosts(bot)).toHaveLength(0);
    expect(timers.pending()).toEqual([]);
    expect(imageLines(bot)).toEqual([]);
  });
});

// Spec 045: a capture that is ready after the 6 s wait is added to that same announcement by one edit.
describe('spec 045 a late round image is added to its announcement', () => {
  it('FR-787 FR-788 the following events are not held; the late image is added by one edit of that message, never a second post', async () => {
    const { bot, capture } = await lateRound1();
    expect(texts(bot)).toStrictEqual([TEXTS.opened1, TEXTS.reveal1, TEXTS.winners1, TEXTS.applied1, TEXTS.winners1b, TEXTS.opened2]);
    expect(imageEdits(bot)).toHaveLength(0);
    expect(imageLines(bot)).toEqual([]);
    const posts = bot.posts.length;
    const announced = bot.posts.find((p) => p.message.text === TEXTS.applied1)!.message;
    bot.wall = 8_400;
    capture.release();
    await waitFor(() => imageEdits(bot).length === 1);
    await pause();
    const [edit] = imageEdits(bot);
    expect(imageEdits(bot)).toHaveLength(1);
    expect(edit!.channelId).toBe(CHANNEL);
    expect(edit!.messageId).toBe(idOf(bot, TEXTS.applied1));
    expect(edit!.message).toStrictEqual({ ...announced, image: { name: 'round-1.png', data: new Uint8Array([137, 80, 78, 71, 1]) } });
    expect(bot.posts).toHaveLength(posts);
    expect(imageLines(bot)).toStrictEqual(['image-late round=1 map=europe ms=8400']);
  });

  it('FR-789 FR-791 a late capture that gives nothing leaves the text and logs its reason and the time', async () => {
    const { bot, capture } = await lateRound1({ mode: 'none' });
    capture.reason = 'timeout';
    bot.wall = 20_000;
    capture.release();
    await waitFor(() => imageLines(bot).length === 1);
    await pause();
    expect(imageLines(bot)).toStrictEqual(['image-missing round=1 map=europe reason=timeout ms=20000']);
    expect(imageEdits(bot)).toHaveLength(0);
    expect(texts(bot).join('\n')).not.toContain(STRINGS.mapUnavailable);
  });

  it('FR-789 an edit Discord refuses: the announcement stays as text, no retry, logged', async () => {
    const { bot, capture } = await lateRound1();
    const posts = bot.posts.length;
    bot.failEdits = true;
    bot.wall = 7_000;
    capture.release();
    await waitFor(() => imageLines(bot).length === 1);
    await pause();
    expect(imageLines(bot)).toStrictEqual(['image-missing round=1 map=europe reason=edit-failed ms=7000']);
    expect(bot.posts).toHaveLength(posts);
  });

  it('FR-788 the image is still added when the match finished before it was ready; two late rounds each get their own, in any order', async () => {
    const { fake, bot, capture, timers } = await lateRound1();
    revealRound2Forced(fake);
    finishRound2(fake);
    await waitFor(() => timers.pending().includes(6000));
    timers.fireUpTo(6000);
    await waitFor(() => texts(bot).includes(TEXTS.finished) && bot.store.get(CHANNEL) === undefined);
    capture.releaseRound(2);
    await waitFor(() => imageEdits(bot).length === 1);
    capture.releaseRound(1);
    await waitFor(() => imageEdits(bot).length === 2);
    expect(imageEdits(bot).map((e) => [e.messageId, e.message.image?.name])).toStrictEqual([
      [idOf(bot, TEXTS.applied2), 'round-2.png'],
      [idOf(bot, TEXTS.applied1), 'round-1.png'],
    ]);
    expect(imagePosts(bot)).toHaveLength(0);
    capture.releaseFrame('final');
    await waitFor(() => imageEdits(bot).length === 3);
    expect(imageEdits(bot)[2]!.messageId).toBe(idOf(bot, TEXTS.finished));
    expect(imageEdits(bot)[2]!.message.image?.name).toBe('final-2.png');
  });

  it('FR-788 the image is still added when the channel stopped following meanwhile', async () => {
    const { bot, capture } = await lateRound1();
    bot.follower.unfollow(CHANNEL);
    capture.release();
    await waitFor(() => imageEdits(bot).length === 1);
    expect(imageEdits(bot)[0]!.messageId).toBe(idOf(bot, TEXTS.applied1));
  });

  it('FR-790 a late announcement whose post failed is made again and only the message that was posted gets the image', async () => {
    const { fake, bot, capture, timers } = await world();
    capture.hold = true;
    revealRound1(fake);
    await waitFor(() => texts(bot).includes(TEXTS.winners1));
    applyRound1(fake);
    await waitFor(() => capture.requests.length === 1 && timers.pending().includes(6000));
    bot.failPosts = 1;
    timers.fireUpTo(6000);
    await waitFor(() => capture.requests.length === 2 && timers.pending().includes(6000));
    timers.fireUpTo(6000);
    await waitFor(() => texts(bot).includes(TEXTS.opened2));
    capture.release();
    await waitFor(() => imageEdits(bot).length === 1);
    await pause();
    expect(imageEdits(bot)).toHaveLength(1);
    expect(imageEdits(bot)[0]!.messageId).toBe(idOf(bot, TEXTS.applied1));
    expect(imageLines(bot)).toHaveLength(1);
  });
});
