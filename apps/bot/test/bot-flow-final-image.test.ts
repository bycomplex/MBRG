// The final image of a finished match: the winner message goes out as text at once, the board follows without waiting, the
// channel is closed, and the whole-map image is added to that same message when the capture is ready (or logged missing).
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

vi.setConfig({ testTimeout: 30_000 });

const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

async function readyForFinal(): Promise<{ fake: Fake; bot: Bot; capture: FakeService; timers: FakeTimers }> {
  const fake = await startFake();
  fakes.push(fake);
  const state = tempState();
  cleanups.push(state.remove);
  const timers = fakeTimers();
  const capture = fakeService();
  const bot = boot(fake, state.path, { capture, after: timers.after, language: 'es' });
  bots.push(bot);
  await bot.run(manager());
  await waitFor(() => fake.streamCount() === 1);
  await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId });
  await waitFor(() => bot.posts.length === 1);
  revealRound1(fake);
  applyRound1(fake);
  await waitFor(() => bot.posts.some((p) => p.message.text === TEXTS.winners1b));
  revealRound2Forced(fake);
  await waitFor(() => bot.posts.some((p) => p.message.text === TEXTS.winners2));
  return { fake, bot, capture, timers };
}

const finishedPost = (bot: Bot) => bot.posts.find((p) => p.message.text === TEXTS.finished);
const boardPost = (bot: Bot) => bot.posts.find((p) => p.message.embed?.title === STRINGS.boardTitle);
const imageEdits = (bot: Bot) => bot.edits.filter((e) => e.message.image !== undefined);
const imageLines = (bot: Bot): string[] => bot.logs.filter((line) => line.startsWith('image-late') || line.startsWith('image-missing'));
const finishedId = (bot: Bot): string => `message-${bot.posts.findIndex((p) => p.message.text === TEXTS.finished) + 1}`;

describe('the final image of a finished match', () => {
  it('asks for frame final at the last applied round and adds it to the winner message by one edit when it is ready in time', async () => {
    const { fake, bot, capture } = await readyForFinal();
    finishRound2(fake);
    await waitFor(() => finishedPost(bot) !== undefined && boardPost(bot) !== undefined);
    await waitFor(() => imageEdits(bot).length === 1);
    expect(capture.requests.at(-1)).toStrictEqual({ matchId: MATCH_ID, mapId: 'europe', round: 2, frame: 'final', lang: 'es' });
    expect(finishedPost(bot)!.message.image).toBeUndefined();
    const [edit] = imageEdits(bot);
    expect(edit!.channelId).toBe(CHANNEL);
    expect(edit!.messageId).toBe(finishedId(bot));
    expect(edit!.message.text).toBe(TEXTS.finished);
    expect(edit!.message.image).toStrictEqual({ name: 'final-2.png', data: new Uint8Array([137, 80, 78, 71, 2]) });
    expect(imageLines(bot)).toStrictEqual(['image-late round=2 map=europe ms=0']);
    expect(bot.store.get(CHANNEL)).toBeUndefined();
  });

  it('publishes the board and closes the channel without waiting for the final image; the late image still reaches the message', async () => {
    const { fake, bot, capture, timers } = await readyForFinal();
    capture.hold = true;
    capture.holdFrame = 'final';
    finishRound2(fake);
    await waitFor(() => capture.requests.some((r) => r.frame === 'final'));
    await waitFor(() => finishedPost(bot) !== undefined && boardPost(bot) !== undefined && bot.store.get(CHANNEL) === undefined);
    // The six-second image wait belongs to round announcements, never to the finished match.
    expect(timers.pending()).not.toContain(6000);
    expect(imageEdits(bot)).toHaveLength(0);
    expect(imageLines(bot)).toEqual([]);
    capture.releaseFrame('final');
    await waitFor(() => imageEdits(bot).length === 1);
    expect(imageEdits(bot)[0]!.messageId).toBe(finishedId(bot));
    expect(imageEdits(bot)[0]!.message.image?.name).toBe('final-2.png');
    expect(imageLines(bot)).toStrictEqual(['image-late round=2 map=europe ms=0']);
  });

  it('a failed final capture leaves the winner message as text and logs image-missing', async () => {
    const { fake, bot, capture } = await readyForFinal();
    capture.failFrame = 'final';
    capture.reason = 'failed';
    finishRound2(fake);
    await waitFor(() => finishedPost(bot) !== undefined && boardPost(bot) !== undefined);
    await waitFor(() => imageLines(bot).length === 1);
    expect(imageEdits(bot)).toHaveLength(0);
    expect(finishedPost(bot)!.message.text).toBe(TEXTS.finished);
    expect(finishedPost(bot)!.message.image).toBeUndefined();
    expect(imageLines(bot)).toStrictEqual(['image-missing round=2 map=europe reason=failed ms=0']);
    expect(bot.store.get(CHANNEL)).toBeUndefined();
  });
});
