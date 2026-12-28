import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliveryOf } from '../src/core/actions';
import { PREDICT_ID, START_ID } from '../src/core/custom-ids';
import type { Reply } from '../src/core/model';
import { startFake } from './helpers/fake-server';
import type { Fake } from './helpers/fake-server';
import { fakeService } from './helpers/fake-capture';
import type { FakeService } from './helpers/fake-capture';
import { CHANNEL, KEY_A, KEY_B, MANAGER, boot, manager, tempState, waitFor } from './helpers/harness';
import type { Bot } from './helpers/harness';
import { applyRound1, revealRound1 } from './helpers/journey';

vi.setConfig({ testTimeout: 30_000 });

const CHANNEL_B = '777000111222333445';
const MEMBER = '123123123123123123';
const textOf = (reply: Reply): string => (reply.type === 'text' ? reply.text : `<${reply.type}>`);
const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

async function world(options: { capture?: FakeService; language?: 'es' | 'en' } = {}) {
  const fake = await startFake();
  fakes.push(fake);
  const state = tempState();
  cleanups.push(state.remove);
  const bot = boot(fake, state.path, { capture: options.capture, ...(options.language === undefined ? {} : { language: options.language }) });
  bots.push(bot);
  return { fake, bot, statePath: state.path };
}

describe('the /ff language command', () => {
  it('is private and only for channel managers; the refusal follows the member locale and changes nothing', async () => {
    const { bot, statePath } = await world();
    expect(deliveryOf({ do: 'set-language', community: KEY_A, language: 'es' })).toBe('private');
    expect(await bot.run({ type: 'language', canManage: false, community: KEY_A, language: 'es' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' })).toEqual({
      type: 'text',
      text: 'Only channel managers can do that.',
    });
    expect(await bot.run({ type: 'language', canManage: false, community: KEY_A, language: 'es' }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' })).toEqual({
      type: 'text',
      text: 'Solo quien gestiona el canal puede hacer eso.',
    });
    expect(bot.store.language(KEY_A)).toBe('en');
    expect(existsSync(statePath)).toBe(false);
    expect(await bot.run({ type: 'language', canManage: true, community: undefined, language: 'es' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'es' })).toEqual({
      type: 'text',
      text: 'Este comando solo funciona dentro de un servidor de Discord.',
    });
  });

  it('stores the chosen language keyed by the community key, confirms privately in the member language, and loads on restart', async () => {
    const { fake, bot, statePath } = await world();
    const confirm = await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'es' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    expect(confirm).toEqual({ type: 'text', text: "This server's messages are now in Spanish. Private replies follow each person's Discord language." });
    expect(bot.store.language(KEY_A)).toBe('es');
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    expect(state.languages).toEqual({ [KEY_A]: 'es' });
    expect(JSON.stringify(state)).not.toContain('741852963074185296');
    // Confirmation follows the member's language: a Spanish-locale manager choosing English sees Spanish.
    const back = await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'en' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'es' });
    expect(back).toEqual({ type: 'text', text: 'Los mensajes de este servidor salen ahora en inglés. Las respuestas privadas siguen el idioma de Discord de cada persona.' });
    expect(bot.store.language(KEY_A)).toBe('en');
    // Restart: the stored language is kept.
    await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'es' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    const second = boot({ url: fake.url }, statePath, {});
    bots.push(second);
    expect(second.store.language(KEY_A)).toBe('es');
  });

  it('loads an old state file with no language map: English until one is chosen', async () => {
    const state = tempState();
    cleanups.push(state.remove);
    writeFileSync(state.path, '{"version":1,"channels":{},"last":{"777000111222333444":{"matchId":"match-0123456789abcdef","mapId":"europe"}}}\n');
    const fake = await startFake();
    fakes.push(fake);
    const bot = boot(fake, state.path, {});
    bots.push(bot);
    expect(bot.store.language(KEY_A)).toBe('en');
    expect(bot.store.last(CHANNEL)).toEqual({ matchId: 'match-0123456789abcdef', mapId: 'europe' });
    await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'es' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    expect(JSON.parse(readFileSync(state.path, 'utf8'))).toMatchObject({
      last: { [CHANNEL]: { matchId: 'match-0123456789abcdef', mapId: 'europe' } },
      languages: { [KEY_A]: 'es' },
    });
  });
});

describe('public messages follow the server and private replies the member', () => {
  it('two servers at once: public history/ranking use each server language while private refusals use each member locale', async () => {
    const { fake, bot } = await world();
    // Server A speaks Spanish, server B English; set on the state, never through a global.
    bot.store.setLanguage(KEY_A, 'es');
    bot.store.setLanguage(KEY_B, 'en');
    // Private refusal on a channel with no match: member locale wins over any server language.
    expect(textOf(await bot.run({ type: 'board' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' }))).toBe('This channel is not following any match.');
    expect(textOf(await bot.run({ type: 'board' }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' }))).toBe('Este canal no sigue ninguna partida.');
    // Public history, same member locale (English) in both servers: server A answers Spanish, server B English.
    const fromA = await bot.run({ type: 'history', community: KEY_A }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(fromA.type === 'channel' && fromA.messages[0]?.text).toBe('Este servidor todavía no tiene partidas terminadas.');
    const fromB = await bot.run({ type: 'history', community: KEY_B }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' });
    expect(fromB.type === 'channel' && fromB.messages[0]?.text).toBe('This server has no finished matches yet.');
    // Same for the ranking command: each server gets its own language, regardless of the asker's locale.
    const rankA = await bot.run({ type: 'ranking', community: KEY_A, order: undefined }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(rankA.type === 'channel' && rankA.messages[0]?.text).toBe('Este servidor todavía no tiene ranking.');
    const rankB = await bot.run({ type: 'ranking', community: KEY_B, order: undefined }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' });
    expect(rankB.type === 'channel' && rankB.messages[0]?.text).toBe('This server has no ranking yet.');
    expect(fake.requests.some((r) => r.method === 'POST' && r.path === '/history')).toBe(true);
  });

  it('a failed read on the asker public board is a private follow-up in the member language, not the server language', async () => {
    const { fake, bot } = await world();
    bot.store.setLanguage(KEY_A, 'es');
    // The channel follows a match of the Spanish server.
    await bot.run(manager({ community: KEY_A }), { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    const matchId = bot.store.get(CHANNEL)!.matchId;
    fake.down = true;
    // The asker pages their public board (mode asker) with an English Discord locale.
    const reply = await bot.act({ do: 'board-page', matchId, page: 2, mode: 'asker' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(textOf(reply)).toBe("The server isn't available right now. Try again later.");
    // A private board page in the same situation also uses the member language.
    const privateReply = await bot.act({ do: 'board-page', matchId, page: 2, mode: 'update-private' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(textOf(privateReply)).toBe("The server isn't available right now. Try again later.");
  });
});

describe('a running match and its images across servers', () => {
  it('two servers following the same match get announcements and images in their own languages; changing one server applies from the next message on', async () => {
    const capture = fakeService();
    const { fake, bot, statePath } = await world({ capture });
    bot.store.setLanguage(KEY_A, 'es');
    bot.store.setLanguage(KEY_B, 'en');
    // Creation in server A by an English-locale manager: the public lobby follows the server (Spanish).
    const lobby = await bot.run(manager({ community: KEY_A }), { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    expect(lobby.type).toBe('channel');
    if (lobby.type !== 'channel') return;
    expect(lobby.messages[0]?.text).toContain('Nueva partida');
    expect(lobby.messages[0]?.buttons[0]).toMatchObject({ label: 'Iniciar' });
    const entry = bot.store.get(CHANNEL)!;
    // A second server follows the same match in English.
    bot.store.set(CHANNEL_B, { ...entry, community: KEY_B });
    bot.follower.follow(CHANNEL_B);
    await waitFor(() => fake.streamCount() === 2);
    // Start on server A: both servers get the round 1 announcement in their own language.
    await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    await waitFor(() => bot.posts.length === 2);
    const openedA = bot.posts.find((p) => p.channelId === CHANNEL)!;
    const openedB = bot.posts.find((p) => p.channelId === CHANNEL_B)!;
    expect(openedA.message.text).toContain('Ronda 1 abierta');
    expect(openedA.message.buttons[0]?.label).toBe('Predecir · 28 s');
    expect(openedB.message.text).toContain('Round 1 opened');
    expect(openedB.message.buttons[0]?.label).toBe('Predict · 28 s');
    // /ff map captures with the server language, not the member's locale.
    await bot.run({ type: 'map' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(capture.requests.at(-1)).toMatchObject({ matchId: entry.matchId, round: 0, frame: 'full', lang: 'es' });
    // A running match: change server A to English; old countdown edits keep the language they were posted in.
    await waitFor(() => bot.ticker.active() === 2);
    const toEnglish = await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'en' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'es' });
    expect(toEnglish).toEqual({ type: 'text', text: 'Los mensajes de este servidor salen ahora en inglés. Las respuestas privadas siguen el idioma de Discord de cada persona.' });
    const editsBefore = bot.edits.length;
    bot.ticker.fire();
    await waitFor(() => bot.edits.length >= editsBefore + 2);
    const countdownLabels = bot.edits.slice(editsBefore).map((e) => e.message.buttons[0]?.label ?? '');
    expect(countdownLabels.some((l) => l.startsWith('Predecir · '))).toBe(true);
    expect(countdownLabels.some((l) => l.startsWith('Predict · '))).toBe(true);
    expect(bot.posts.find((p) => p.channelId === CHANNEL)?.message.text).toContain('Ronda 1 abierta');
    // Back to Spanish for server A: the next messages follow the current server language.
    await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'es' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    revealRound1(fake);
    await waitFor(() => bot.posts.filter((p) => p.message.text.includes('la víctima es **Alemania**') || p.message.text.includes('the victim is **Alemania**')).length === 2);
    // Both servers follow the same match; the round image is captured once per server language.
    applyRound1(fake);
    await waitFor(() => capture.requests.filter((r) => r.frame === 'round').length === 2);
    const roundRequests = capture.requests.filter((r) => r.frame === 'round');
    expect(roundRequests.map((r) => r.lang).sort()).toStrictEqual(['en', 'es']);
    expect(roundRequests.every((r) => r.matchId === entry.matchId && r.round === 1)).toBe(true);
    await waitFor(() => bot.posts.filter((p) => p.message.image !== undefined).length === 2);
    // Change server A to English again: old messages are not rewritten; an old button still works with the presser's locale.
    const changed = await bot.run({ type: 'language', canManage: true, community: KEY_A, language: 'en' }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'es' });
    expect(changed).toEqual({ type: 'text', text: 'Los mensajes de este servidor salen ahora en inglés. Las respuestas privadas siguen el idioma de Discord de cada persona.' });
    const oldButton = await bot.run({ type: 'button', customId: PREDICT_ID, canManage: false, userId: MEMBER }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(oldButton.type).toBe('select');
    if (oldButton.type === 'select') expect(oldButton.text).toBe('Pick the victim.');
    expect(bot.posts.find((p) => p.channelId === CHANNEL && p.message.text.includes('Ronda 1 aplicada'))).toBeDefined();
    // The next message from the server that changed is English, like the other server.
    fake.emit({ type: 'match-halted', round: 2, reason: 'map-changed', reportedTime: 50_000 }, { stage: 'halted' });
    await waitFor(() => bot.posts.filter((p) => p.message.text === 'The match was stopped in round 2.').length === 2);
    // The language map in the state keeps both servers and never the raw server ids.
    const stateText = readFileSync(statePath, 'utf8');
    expect(JSON.parse(stateText).languages).toMatchObject({ [KEY_A]: 'en', [KEY_B]: 'en' });
    expect(stateText).not.toContain('741852963074185296');
  });

  it('typed prediction matching works in both languages for the same faction names', async () => {
    const { fake, bot } = await world();
    bot.store.setLanguage(KEY_A, 'en');
    await bot.run(manager({ community: KEY_A }), { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    await waitFor(() => bot.posts.length === 1);
    // Same accented or unaccented text resolves to the same faction; the answer follows the member's locale.
    const en = await bot.run({ type: 'predict', faction: 'espana' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    const es = await bot.run({ type: 'predict', faction: 'España' }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' });
    expect(en).toEqual({ type: 'text', text: 'Chosen: España.' });
    expect(es).toEqual({ type: 'text', text: 'Elegido: España.' });
    expect(fake.predictions).toHaveLength(2);
    expect(fake.predictions.every((p) => p.faction === 2)).toBe(true);
  });
});
