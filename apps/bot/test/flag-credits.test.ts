import { afterEach, describe, expect, it, vi } from 'vitest';
import { START_ID } from '../src/core/custom-ids';
import type { EmbedSpec } from '../src/core/model';
import { SPANISH as STRINGS } from '../src/core/strings';
import { startFake } from './helpers/fake-server';
import type { Fake } from './helpers/fake-server';
import { MANAGER, boot, manager, tempState, waitFor } from './helpers/harness';
import type { Bot } from './helpers/harness';
import { applyRound1, finishRound2, revealRound1, revealRound2Forced } from './helpers/journey';

// Spec 052 decision 33: the round and final embeds link the flag credits page only when the map has a flag atlas.
// The bot reads that fact from the same presentation.json it already caches for faction names, never per round.

vi.setConfig({ testTimeout: 30_000 });

const FLAGS = { file: 'flags.png', width: 64, height: 42, columns: 16, count: 1, sha256: 'a'.repeat(64) };
const CREDITS_FIELD = 'Banderas';
const CREDITS_LINK = `[Créditos de las banderas](https://viewer.example/credits.html)`;

const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

async function world(setup: (fake: Fake) => void) {
  const fake = await startFake();
  fakes.push(fake);
  setup(fake);
  const state = tempState();
  cleanups.push(state.remove);
  const bot = boot(fake, state.path, { viewerUrl: 'https://viewer.example/', language: 'es' });
  bots.push(bot);
  return { fake, bot };
}

async function wholeMatch(fake: Fake, bot: Bot): Promise<void> {
  const made = await bot.run(manager());
  expect(made.type).toBe('channel');
  await waitFor(() => fake.streamCount() === 1);
  await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId });
  await waitFor(() => bot.posts.length >= 1);
  revealRound1(fake);
  applyRound1(fake);
  revealRound2Forced(fake);
  finishRound2(fake);
  await waitFor(() => bot.posts.length === 11);
  await new Promise((resolve) => setTimeout(resolve, 50));
}

const imageEmbeds = (bot: Bot): readonly EmbedSpec[] =>
  bot.posts
    .map((post) => post.message.embed)
    .filter((embed): embed is EmbedSpec => embed !== undefined)
    .filter((embed) => embed.title.includes('aplicada') || embed.title === STRINGS.embedFinishedTitle);

const creditsFields = (bot: Bot): (string | undefined)[] =>
  imageEmbeds(bot).map((embed) => embed.fields.find((field) => field.name === CREDITS_FIELD)?.value);

describe('spec 052 decision 33 flag credits link in the bot', () => {
  it('omits the Banderas field on every round and final embed when the map has no flag atlas', async () => {
    const { fake, bot } = await world(() => undefined);
    await wholeMatch(fake, bot);
    expect(imageEmbeds(bot).length).toBe(3);
    expect(creditsFields(bot)).toStrictEqual([undefined, undefined, undefined]);
  });

  it('adds the Banderas link to round and final embeds when the presentation declares a flag atlas, without extra requests', async () => {
    const { fake, bot } = await world((f) => void (f.mapFlags = FLAGS));
    await wholeMatch(fake, bot);
    expect(imageEmbeds(bot).length).toBe(3);
    expect(creditsFields(bot)).toStrictEqual([CREDITS_LINK, CREDITS_LINK, CREDITS_LINK]);
    // The presentation is read once for mapSource (lobby) and once for the names cache; no per-round request.
    const reads = fake.requests.filter((request) => request.path.endsWith('/maps/europe/presentation.json'));
    expect(reads).toHaveLength(2);
  });

  it('still links the credits page when presentation.json cannot be read (one credit too many is safer)', async () => {
    const { fake, bot } = await world((f) => void (f.presentationBroken = true));
    await wholeMatch(fake, bot);
    expect(imageEmbeds(bot).length).toBe(3);
    expect(creditsFields(bot)).toStrictEqual([CREDITS_LINK, CREDITS_LINK, CREDITS_LINK]);
  });
});
