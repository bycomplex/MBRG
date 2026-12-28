import { afterEach, describe, expect, it, vi } from 'vitest';
import { lobbyMessage } from '../src/core/announce';
import { START_ID } from '../src/core/custom-ids';
import { mapSourceLine, readFactionNames, readMapSource } from '../src/core/names';
import { startFake } from './helpers/fake-server';
import type { Fake } from './helpers/fake-server';
import { MANAGER, boot, manager, tempState, waitFor } from './helpers/harness';
import type { Bot } from './helpers/harness';
import { applyRound1, revealRound1 } from './helpers/journey';

// Spec 052 FR-988 (bot): the message that opens a match credits the data of its map, once; no other message does, and a map
// (or a server) without the field changes nothing.

vi.setConfig({ testTimeout: 30_000 });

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
  const bot = boot(fake, state.path, { language: 'es' });
  bots.push(bot);
  return { fake, bot };
}

async function lobbyText(setup: (fake: Fake) => void): Promise<string> {
  const { bot } = await world(setup);
  const reply = await bot.run(manager());
  if (reply.type !== 'channel') throw new Error(JSON.stringify(reply));
  return reply.messages[0]!.text;
}

const EARTH = 'Mapa: Natural Earth (dominio público), formas simplificadas. <https://www.naturalearthdata.com/>';
const CLIOPATRIA =
  'Mapa: Cliopatria, Seshat Global History Databank (CC BY 4.0), filtrado y simplificado. <https://creativecommons.org/licenses/by/4.0/deed.es> doi: 10.1038/s41597-025-04516-9';

describe('spec 052 FR-988 the line of the data source', () => {
  it('FR-988 says the data, the licence and the changes; a licence that asks for it keeps its DOI', () => {
    expect(mapSourceLine('natural-earth', 'es')).toBe(EARTH);
    expect(mapSourceLine('cliopatria', 'es')).toBe(CLIOPATRIA);
  });

  it('FR-988 reads only a code of the closed list, and the names of an old bot are read as before', () => {
    const data = { factions: [{ id: 1, name: 'Uno' }], territories: [], source: 'natural-earth' };
    expect(readMapSource(data)).toBe('natural-earth');
    expect(readFactionNames(data)).toStrictEqual([{ id: 1, name: 'Uno' }]);
    for (const bad of [{}, { source: 'mi-fuente' }, { source: 9 }, null, 'x', []]) expect(readMapSource(bad)).toBeUndefined();
  });

  it('FR-988 the message has no line without a source', () => {
    expect(lobbyMessage('m', 'europe', undefined, undefined, undefined, 'es').text).not.toContain('Mapa: Natural');
    expect(lobbyMessage('m', 'europe', undefined, undefined, undefined, 'es').text).toBe(lobbyMessage('m', 'europe', undefined, undefined, undefined, 'es').text);
  });
});

describe('spec 052 FR-988 a match on a map that names its source', () => {
  it('FR-988 the message that opens the match ends with the line, once; the round messages never carry it', async () => {
    const { fake, bot } = await world((f) => void (f.mapSource = 'natural-earth'));
    const reply = await bot.run(manager());
    if (reply.type !== 'channel') throw new Error(JSON.stringify(reply));
    expect(reply.messages[0]!.text.split('\n').at(-1)).toBe(EARTH);
    await waitFor(() => fake.streamCount() === 1);
    await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId });
    revealRound1(fake);
    applyRound1(fake);
    await waitFor(() => bot.posts.length >= 2);
    for (const post of bot.posts) expect(post.message.text).not.toContain('Natural Earth');
  });

  it('FR-988 an older map, an unknown code, another type or an unreadable file: the message is the one of before and the match is made', async () => {
    const before = await lobbyText(() => undefined);
    expect(before).not.toContain('Natural Earth');
    for (const source of ['mi-fuente', 7, null, { name: 'x' }]) expect(await lobbyText((f) => void (f.mapSource = source)), JSON.stringify(source)).toBe(before);
    expect(await lobbyText((f) => void (f.presentationBroken = true))).toBe(before);
  });
});
