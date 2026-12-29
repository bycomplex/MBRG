import type { HistoryEntry } from '@mbrg/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PREDICT_ID, START_ID, findId } from '../src/core/custom-ids';
import type { Reply } from '../src/core/model';
import { nameBook } from '../src/core/names';
import type { FactionEntry } from '../src/core/names';
import { NAMES_REPLY_WAIT_MS, NAMES_RETRY_MS, createNames } from '../src/io/follower';
import type { NamesWait } from '../src/io/follower';
import { createServerClient } from '../src/io/server-client';
import type { After } from '../src/io/capture';
import { mapDisplayName, resolveMapId } from '../src/core/map-names';
import { offerFor, resolveText, suggestionsFor } from '../src/core/predict';
import type { OpenPhase } from '../src/core/predict';
import { closestCandidates, exactCandidates, matchCandidates } from '../src/core/text';
import { CREDENTIAL, FUTURE_SECRET, startFake } from './helpers/fake-server';
import type { Fake, FakeOptions } from './helpers/fake-server';
import { fakeService } from './helpers/fake-capture';
import type { FakeService } from './helpers/fake-capture';
import { CHANNEL, KEY_A, KEY_B, MANAGER, boot, manager, tempState, waitFor } from './helpers/harness';
import type { Bot } from './helpers/harness';
import { applyRound1, finishRound2, revealRound1, revealRound2Forced } from './helpers/journey';

// English names in the bot: built-in maps get them from names-en.json, uploaded maps carry them in presentation.json, a
// missing or broken English name falls back to the original. Public messages use the server's language, private replies the
// member's Discord language, and typed names in either language resolve to the same faction.

vi.setConfig({ testTimeout: 30_000 });

const CHANNEL_B = '777000111222333445';
const MEMBER = '123123123123123123';
const fakes: Fake[] = [];
const bots: Bot[] = [];
const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.stop();
  for (const fake of fakes.splice(0)) await fake.close();
  for (const clean of cleanups.splice(0)) clean();
});

const ENGLISH: Readonly<Record<string, string>> = { Alemania: 'Germany', España: 'Spain', Francia: 'France', [FUTURE_SECRET]: 'Future Secret Nine' };
type FakeFaction = NonNullable<FakeOptions['factions']>[number];
const namesFileOf = (factions: readonly FakeFaction[]) => ({
  v: 1,
  factions: factions.map((f) => ({ id: f.id, name: f.name, ...(ENGLISH[f.name] === undefined ? {} : { nameEn: ENGLISH[f.name] }) })),
  territories: [],
});
const DEFAULT_FACTIONS: readonly FakeFaction[] = [
  { id: 1, name: 'Alemania' },
  { id: 2, name: 'España' },
  { id: 3, name: 'Francia' },
  { id: 99, name: FUTURE_SECRET },
];
const EN_FILE = namesFileOf(DEFAULT_FACTIONS);

async function world(
  options: { language?: 'es' | 'en'; fake?: FakeOptions; names?: unknown; namesBroken?: boolean; namesDelayMs?: number; capture?: FakeService } = {},
) {
  const fake = await startFake(options.fake ?? {});
  fakes.push(fake);
  if (options.names !== undefined) fake.namesFile = options.names;
  if (options.namesBroken === true) fake.namesFileBroken = true;
  if (options.namesDelayMs !== undefined) fake.namesFileDelayMs = options.namesDelayMs;
  const state = tempState();
  cleanups.push(state.remove);
  const bot = boot(fake, state.path, {
    ...(options.language === undefined ? {} : { language: options.language }),
    ...(options.capture === undefined ? {} : { capture: options.capture }),
  });
  bots.push(bot);
  return { fake, bot, statePath: state.path };
}

async function createAndStart(bot: Bot, fake: Fake, lang: 'es' | 'en' = 'en'): Promise<void> {
  await bot.run(manager({ community: KEY_A }), { channelId: CHANNEL, userId: MANAGER.userId, lang });
  await waitFor(() => fake.streamCount() === 1);
  await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId }, { channelId: CHANNEL, userId: MANAGER.userId, lang });
  await waitFor(() => bot.posts.length === 1);
}

const openOf = (candidates: readonly number[]): Extract<OpenPhase, { open: true }> => ({ open: true, kind: 'victim', round: 1, candidates });
const pairs: readonly FactionEntry[] = [
  { id: 1, name: 'Alemania', nameEn: 'Germany' },
  { id: 2, name: 'España', nameEn: 'Spain' },
  { id: 3, name: 'Francia', nameEn: 'France' },
];

describe('core: one book holds both languages and uses the shared fallback rules', () => {
  it('shows the reader language, falls back when English is missing or bad, and strips duplicate English names as shared does', () => {
    const entries: readonly FactionEntry[] = [
      { id: 1, name: 'Alemania', nameEn: 'Germany' },
      { id: 2, name: 'España' },
      { id: 3, name: 'Francia', nameEn: 'France' },
      { id: 4, name: 'Italia', nameEn: '' },
      { id: 5, name: 'Portugal', nameEn: 5 },
      { id: 6, name: 'Rumanía', nameEn: 'France' },
    ];
    const es = nameBook(entries, 'es');
    const en = nameBook(entries, 'en');
    expect(es.nameOf(1)).toBe('Alemania');
    expect(en.nameOf(1)).toBe('Germany');
    expect(en.nameOf(2)).toBe('España');
    expect(en.nameOf(3)).toBe('Francia');
    expect(en.nameOf(4)).toBe('Italia');
    expect(en.nameOf(5)).toBe('Portugal');
    expect(en.nameOf(6)).toBe('Rumanía');
    // The second language is remembered beside the first: reading one never replaces the other.
    expect(es.nameOf(1)).toBe('Alemania');
    expect(en.nameOf(2)).toBe('España');
  });

  it('matches either language, shows the reader language and offers one entry per faction', () => {
    const es = nameBook(pairs, 'es');
    const en = nameBook(pairs, 'en');
    expect(matchCandidates('germany', es.named([1, 2, 3])).map((c) => [c.id, c.name])).toEqual([[1, 'Alemania']]);
    expect(matchCandidates('alemania', en.named([1, 2, 3])).map((c) => [c.id, c.name])).toEqual([[1, 'Germany']]);
    // Both names match the text: the faction appears once.
    const many: FactionEntry[] = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: `Zona A ${i + 1}`, nameEn: `Area A ${i + 1}` }));
    const book = nameBook(many, 'es');
    const found = matchCandidates('a', book.named(many.map((m) => m.id)));
    expect(found).toHaveLength(25);
    expect(new Set(found.map((c) => c.id)).size).toBe(25);
    const suggested = suggestionsFor(many.map((m) => m.id), book, 'a');
    expect(suggested.type === 'suggest' && suggested.choices).toHaveLength(25);
    if (suggested.type === 'suggest') expect(new Set(suggested.choices.map((c) => c.value)).size).toBe(25);
  });

  it('exact text in either language wins over partial matches, and two exact factions are never silently picked between', () => {
    const entries: readonly FactionEntry[] = [
      ...pairs,
      { id: 4, name: 'Alemania del Este', nameEn: 'East Germany' },
      { id: 5, name: 'Mali' },
      { id: 6, name: 'Malí' },
    ];
    const es = nameBook(entries, 'es');
    const en = nameBook(entries, 'en');
    const open = openOf([1, 2, 3, 4]);
    for (const [book, lang, text] of [
      [es, 'es', 'Alemania'],
      [es, 'es', 'Germany'],
      [en, 'en', 'Alemania'],
      [en, 'en', 'Germany'],
      [es, 'es', 'ALEMANIA'],
    ] as const) {
      expect(resolveText(open, book, text, lang), `${lang}:${text}`).toEqual({ type: 'one', faction: 1 });
    }
    const partial = resolveText(open, en, 'germ', 'en');
    expect(partial.type).toBe('many');
    if (partial.type === 'many' && partial.reply.type === 'select') {
      expect(partial.reply.options).toEqual([
        { label: 'Germany', value: '1' },
        { label: 'East Germany', value: '4' },
      ]);
    }
    const tied = resolveText(openOf([5, 6]), es, 'mali', 'es');
    expect(tied.type).toBe('many');
    if (tied.type === 'many' && tied.reply.type === 'select') {
      expect(tied.reply.options.map((o) => [o.label, o.value])).toEqual([
        ['Mali', '5'],
        ['Malí', '6'],
      ]);
    }
  });

  it('sorts menus in the reader language, keeps the 25 option limit and one entry per faction', () => {
    const es = nameBook(pairs, 'es');
    const en = nameBook(pairs, 'en');
    const five = offerFor(openOf([1, 2, 3]), es, 'es');
    expect(five.type).toBe('select');
    if (five.type === 'select') {
      expect(five.options.map((o) => o.label)).toEqual(['Alemania', 'España', 'Francia']);
      expect(new Set(five.options.map((o) => o.value)).size).toBe(3);
    }
    const fiveEn = offerFor(openOf([1, 2, 3]), en, 'en');
    if (fiveEn.type === 'select') expect(fiveEn.options.map((o) => o.label)).toEqual(['France', 'Germany', 'Spain']);
    const many: FactionEntry[] = Array.from({ length: 26 }, (_, i) => ({
      id: i + 1,
      name: `Espanol ${String(26 - i).padStart(2, '0')}`,
      nameEn: `English ${String(i + 1).padStart(2, '0')}`,
    }));
    for (const [lang, prefix] of [['es', 'Espanol '], ['en', 'English ']] as const) {
      const book = nameBook(many, lang);
      const reply = offerFor(openOf(many.map((m) => m.id)), book, lang);
      expect(reply.type).toBe('menus');
      if (reply.type === 'menus') {
        const options = reply.messages.flatMap((m) => m.menus.flatMap((menu) => menu.options));
        expect(options).toHaveLength(26);
        expect(new Set(options.map((o) => o.value)).size).toBe(26);
        expect(options.every((o) => o.label.startsWith(prefix))).toBe(true);
        expect(options.map((o) => o.label)).toEqual([...options.map((o) => o.label)].sort());
        for (const menu of reply.messages.flatMap((m) => m.menus)) expect(menu.options.length).toBeLessThanOrEqual(25);
      }
    }
  });

  it('autocomplete and closest suggestions match either language, show the reader language and sort by the shown name', () => {
    const entries: readonly FactionEntry[] = [...pairs, { id: 4, name: 'Alemania del Este', nameEn: 'East Germany' }];
    const es = nameBook(entries, 'es');
    const en = nameBook(entries, 'en');
    expect(suggestionsFor([1, 2, 3, 4], es, 'germ')).toEqual({
      type: 'suggest',
      choices: [
        { name: 'Alemania', value: '1' },
        { name: 'Alemania del Este', value: '4' },
      ],
    });
    expect(suggestionsFor([1, 2, 3, 4], en, 'ale')).toEqual({
      type: 'suggest',
      choices: [
        { name: 'East Germany', value: '4' },
        { name: 'Germany', value: '1' },
      ],
    });
    // Exact matches in either language come first, then the other matches: nothing is hidden.
    expect(suggestionsFor([1, 2, 3, 4], en, 'Alemania')).toEqual({
      type: 'suggest',
      choices: [
        { name: 'Germany', value: '1' },
        { name: 'East Germany', value: '4' },
      ],
    });
    expect(suggestionsFor([1, 2, 3, 4], es, 'Germany')).toEqual({
      type: 'suggest',
      choices: [
        { name: 'Alemania', value: '1' },
        { name: 'Alemania del Este', value: '4' },
      ],
    });
    const niger = nameBook(
      [
        { id: 1, name: 'Níger', nameEn: 'Niger' },
        { id: 2, name: 'Nigeria', nameEn: 'Nigeria' },
      ],
      'en',
    );
    expect(suggestionsFor([1, 2], niger, 'Niger')).toEqual({
      type: 'suggest',
      choices: [
        { name: 'Niger', value: '1' },
        { name: 'Nigeria', value: '2' },
      ],
    });
    const nearEs = closestCandidates('germny', es.named([1, 2, 3]));
    expect([nearEs[0]?.id, nearEs[0]?.name]).toEqual([1, 'Alemania']);
    const nearEn = closestCandidates('alemnia', en.named([1, 2, 3]));
    expect([nearEn[0]?.id, nearEn[0]?.name]).toEqual([1, 'Germany']);
    expect(closestCandidates('', es.named([1, 2, 3])).map((c) => c.name)).toEqual(['Alemania', 'España', 'Francia']);
    expect(closestCandidates('', en.named([1, 2, 3])).map((c) => c.name)).toEqual(['France', 'Germany', 'Spain']);
    expect(exactCandidates('germany', es.named([1, 2, 3])).map((c) => [c.id, c.name])).toEqual([[1, 'Alemania']]);
  });

  it('map names follow the language when a readable name exists and keep the id otherwise', () => {
    expect(mapDisplayName('world-countries', 'es')).toBe('Mundo · Países');
    expect(mapDisplayName('world-countries', 'en')).toBe('World · Countries');
    expect(mapDisplayName('spain-provinces', 'es')).toBe('España · Provincias');
    expect(mapDisplayName('spain-provinces', 'en')).toBe('Spain · Provinces');
    expect(mapDisplayName('europe', 'es')).toBe('europe');
    expect(mapDisplayName('europe', 'en')).toBe('europe');
  });

  it('resolves a map id or a readable name typed in either language, and refuses unknown or ambiguous names', () => {
    const maps = ['world-countries', 'spain-provinces'];
    expect(resolveMapId(maps, 'world-countries', 'es')).toBe('world-countries');
    expect(resolveMapId(maps, 'Mundo · Países', 'es')).toBe('world-countries');
    expect(resolveMapId(maps, 'mundo paises', 'en')).toBe('world-countries');
    expect(resolveMapId(maps, 'WORLD · COUNTRIES', 'es')).toBe('world-countries');
    expect(resolveMapId(maps, 'Espana · Provincias', 'en')).toBe('spain-provinces');
    expect(resolveMapId(maps, 'Paises', 'es')).toBeUndefined();
    expect(resolveMapId(maps, '', 'en')).toBeUndefined();
    // Two configured maps whose id and readable name share a normalized text are ambiguous.
    expect(resolveMapId(['world-countries', 'world countries'], 'World Countries', 'en')).toBeUndefined();
  });
});

describe('flows: two servers in different languages on the same match', () => {
  it('public messages use each server language, remembers both languages, accepts Alemania and Germany in both and captures in each language', async () => {
    const capture = fakeService();
    const { fake, bot } = await world({ names: EN_FILE, capture });
    bot.store.setLanguage(KEY_A, 'es');
    bot.store.setLanguage(KEY_B, 'en');
    const lobby = await bot.run(manager({ community: KEY_A }), { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    expect(lobby.type === 'channel' && lobby.messages[0]?.text).toContain('Nueva partida');
    const entry = bot.store.get(CHANNEL)!;
    bot.store.set(CHANNEL_B, { ...entry, community: KEY_B });
    bot.follower.follow(CHANNEL_B);
    await waitFor(() => fake.streamCount() === 2);
    await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    await waitFor(() => bot.posts.length === 2);

    // Predictions typed in either language on either server; the chosen sentence follows the member's locale.
    const cases: readonly [string, 'Alemania' | 'Germany', 'es' | 'en', string][] = [
      [CHANNEL, 'Germany', 'en', 'Chosen: Germany.'],
      [CHANNEL, 'Alemania', 'es', 'Elegido: Alemania.'],
      [CHANNEL_B, 'Alemania', 'es', 'Elegido: Alemania.'],
      [CHANNEL_B, 'Germany', 'en', 'Chosen: Germany.'],
    ];
    for (const [channelId, faction, lang, text] of cases) {
      const reply: Reply = await bot.run({ type: 'predict', faction }, { channelId, userId: MEMBER, lang });
      expect(reply, `${channelId}:${faction}`).toEqual({ type: 'text', text });
    }
    expect(fake.predictions.map((p) => p.faction)).toEqual([1, 1, 1, 1]);

    // Reveal: victim 1 is Alemania in the Spanish server and Germany in the English one.
    revealRound1(fake);
    await waitFor(
      () =>
        bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.includes('la víctima es **Alemania**')) &&
        bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.includes('the victim is **Germany**')),
    );
    expect(bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.includes('Germany'))).toBe(false);
    expect(bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.includes('Alemania'))).toBe(false);
    await waitFor(
      () =>
        bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.startsWith('Acertaron la víctima')) &&
        bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.startsWith('Got the victim right')),
    );

    // Apply: absorption names in each language, and the round capture is asked in each server's language.
    applyRound1(fake);
    await waitFor(
      () =>
        bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.includes('**Alemania** cae y **España** absorbe')) &&
        bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.includes('**Germany** falls and **Spain** absorbs')),
    );
    expect(capture.requests.filter((r) => r.frame === 'round').map((r) => r.lang).sort()).toEqual(['en', 'es']);

    // Forced round 2 and winner: España/Francia and Spain/France.
    revealRound2Forced(fake);
    await waitFor(
      () =>
        bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.includes('la víctima es **España** y solo puede absorberla **Francia**')) &&
        bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.includes('the victim is **Spain** and only **France** can absorb it')),
    );
    finishRound2(fake);
    await waitFor(
      () =>
        bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.includes('Ganadora: **Francia**')) &&
        bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.includes('Winner: **France**')),
    );
    expect(capture.requests.filter((r) => r.frame === 'final').map((r) => r.lang).sort()).toEqual(['en', 'es']);
  });
});

describe('flows: missing, slow, corrupt or mismatched names-en.json', () => {
  it('missing: uses the original names and keeps working', async () => {
    const { fake, bot } = await world({ language: 'en' });
    await createAndStart(bot, fake);
    expect(await bot.run({ type: 'predict', faction: 'Alemania' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' })).toEqual({ type: 'text', text: 'Chosen: Alemania.' });
    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Alemania**')));
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('**Alemania** falls and **España** absorbs')));
  });

  it('corrupt: uses the original names, does not ask again for 60 s, and retries after that', async () => {
    const { fake, bot } = await world({ language: 'en', names: '{ not json' });
    await createAndStart(bot, fake);
    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Alemania**')));
    fake.namesFile = EN_FILE;
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('**Alemania** falls and **España** absorbs')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
    bot.elapse(NAMES_RETRY_MS);
    revealRound2Forced(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Spain** and only **France** can absorb it')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(2);
  });

  it('does not match the map: uses the original names, keeps working, and retries after 60 s', async () => {
    const wrong = { v: 1, factions: [{ id: 1, name: 'Otro', nameEn: 'Germany' }], territories: [] };
    const { fake, bot } = await world({ language: 'en', names: wrong });
    await createAndStart(bot, fake);
    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Alemania**')));
    fake.namesFile = EN_FILE;
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('**Alemania** falls and **España** absorbs')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
    bot.elapse(NAMES_RETRY_MS);
    revealRound2Forced(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Spain** and only **France** can absorb it')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(2);
  });

  it('slow: the public message waits the normal client limit, falls back, and retries after 60 s', async () => {
    const { fake, bot } = await world({ language: 'en', names: EN_FILE, namesDelayMs: 2500 });
    await createAndStart(bot, fake);
    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Alemania**')), 10_000);
    fake.namesFileDelayMs = 0;
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('**Alemania** falls and **España** absorbs')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
    bot.elapse(NAMES_RETRY_MS);
    revealRound2Forced(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Spain** and only **France** can absorb it')));
  });

  it('a server error is not retried for 60 s and is tried again after that', async () => {
    const { fake, bot } = await world({ language: 'en', names: EN_FILE, namesBroken: true });
    await createAndStart(bot, fake);
    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Alemania**')));
    fake.namesFileBroken = false;
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('**Alemania** falls and **España** absorbs')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
    bot.elapse(NAMES_RETRY_MS);
    revealRound2Forced(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Spain** and only **France** can absorb it')));
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(2);
  });

  it('three reply calls in a row with a slow file wait 500 ms each on the fake clock, share one request, and the late result serves the next call', async () => {
    const fake = await startFake();
    fakes.push(fake);
    fake.namesFile = EN_FILE;
    fake.namesFileDelayMs = 600;
    const client = createServerClient({ baseUrl: fake.url, credential: CREDENTIAL, timeoutMs: 1500 });
    let clock = 0;
    interface Timer {
      readonly id: number;
      readonly at: number;
      readonly fn: () => void;
    }
    const timers: Timer[] = [];
    let nextId = 0;
    const after: After = (ms, fn) => {
      const timer: Timer = { id: (nextId += 1), at: clock + ms, fn };
      timers.push(timer);
      return () => {
        const at = timers.findIndex((t) => t.id === timer.id);
        if (at >= 0) timers.splice(at, 1);
      };
    };
    const advance = (ms: number): void => {
      clock += ms;
      for (const timer of [...timers]) {
        if (timer.at <= clock) {
          const at = timers.findIndex((t) => t.id === timer.id);
          if (at >= 0) {
            timers.splice(at, 1);
            timer.fn();
          }
        }
      }
    };
    const names = createNames(client, { now: () => clock, after });
    for (let i = 0; i < 3; i += 1) {
      const started = clock;
      const call = names.get('europe', 'en', 'reply');
      await waitFor(() => timers.length > 0);
      advance(NAMES_REPLY_WAIT_MS);
      const book = await call;
      expect(book.nameOf(1)).toBe('Alemania');
      expect(clock - started).toBe(NAMES_REPLY_WAIT_MS);
    }
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
    // The background request finishes and its result serves the next call with no waiting at all.
    await new Promise((resolve) => setTimeout(resolve, 750));
    const later = await names.get('europe', 'en', 'reply');
    expect(later.nameOf(1)).toBe('Germany');
    expect(timers).toHaveLength(0);
  });

  it('replies to a person cut a slow names file at 500 ms on the fake clock and go on with the original names', async () => {
    const { fake, bot } = await world({ language: 'en', names: EN_FILE, namesDelayMs: 2500 });
    await createAndStart(bot, fake);
    const menuCall = bot.run({ type: 'predict', faction: undefined }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    await waitFor(() => fake.requests.some((r) => r.path.endsWith('/names-en.json')));
    const startedMenu = bot.clock;
    bot.elapse(NAMES_REPLY_WAIT_MS);
    const menu = await menuCall;
    expect(bot.clock - startedMenu).toBe(NAMES_REPLY_WAIT_MS);
    expect(menu.type).toBe('select');
    if (menu.type === 'select') expect(menu.options.map((o) => o.label)).toEqual(['Alemania', 'España', 'Francia']);
    const suggestionCall = bot.run({ type: 'autocomplete', option: 'faction', text: '' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const startedSuggest = bot.clock;
    bot.elapse(NAMES_REPLY_WAIT_MS);
    const suggested = await suggestionCall;
    expect(bot.clock - startedSuggest).toBe(NAMES_REPLY_WAIT_MS);
    expect(suggested).toEqual({
      type: 'suggest',
      choices: [
        { name: 'Alemania', value: '1' },
        { name: 'España', value: '2' },
        { name: 'Francia', value: '3' },
      ],
    });
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
  });

  it('two servers in different languages while the names file is late both wait for it and get their own language names', async () => {
    const { fake, bot } = await world({ names: EN_FILE, namesDelayMs: 700 });
    bot.store.setLanguage(KEY_A, 'es');
    bot.store.setLanguage(KEY_B, 'en');
    const lobby = await bot.run(manager({ community: KEY_A }), { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    expect(lobby.type).toBe('channel');
    const entry = bot.store.get(CHANNEL)!;
    bot.store.set(CHANNEL_B, { ...entry, community: KEY_B });
    bot.follower.follow(CHANNEL_B);
    await waitFor(() => fake.streamCount() === 2);
    await bot.run({ type: 'button', customId: START_ID, canManage: true, userId: MANAGER.userId }, { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
    await waitFor(() => bot.posts.length === 2);
    revealRound1(fake);
    await waitFor(() => fake.requests.some((r) => r.path.endsWith('/names-en.json')));
    // A reply would already have gone on after 500 ms; public announcements keep waiting for the normal client limit.
    bot.elapse(NAMES_REPLY_WAIT_MS);
    await waitFor(
      () =>
        bot.posts.some((p) => p.channelId === CHANNEL && p.message.text.includes('la víctima es **Alemania**')) &&
        bot.posts.some((p) => p.channelId === CHANNEL_B && p.message.text.includes('the victim is **Germany**')),
      10_000,
    );
    expect(fake.requests.filter((r) => r.path.endsWith('/names-en.json'))).toHaveLength(1);
  });
});

describe('flows: uploaded maps keep their names and missing English falls back', () => {
  it('reads nameEn from presentation.json without a names file, falls back for entries without one', async () => {
    const factions: readonly FakeFaction[] = [
      { id: 1, name: 'Alemania', nameEn: 'Germany' },
      { id: 2, name: 'España' },
      { id: 3, name: 'Francia', nameEn: 'France' },
      { id: 99, name: FUTURE_SECRET },
    ];
    const { fake, bot } = await world({ language: 'en', fake: { factions } });
    await createAndStart(bot, fake);
    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **Germany**')));
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('**Germany** falls and **España** absorbs')));
    revealRound2Forced(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('the victim is **España** and only **France** can absorb it')));
    finishRound2(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text.includes('Winner: **France**')));
  });
});

describe('flows: every message, history, map names, autocomplete and future rounds', () => {
  it('names round, elimination, absorption, results, winner and capture in the server language, and never shows future rounds', async () => {
    const capture = fakeService();
    const { fake, bot } = await world({ language: 'en', names: EN_FILE, capture });
    await createAndStart(bot, fake);
    // Open phase 1: menu and autocomplete offer only living factions, never the future one (id 99).
    const offer = await bot.run({ type: 'button', customId: PREDICT_ID, canManage: false, userId: MEMBER }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(offer).toMatchObject({ type: 'select' });
    if (offer.type === 'select') {
      expect(offer.options.map((o) => o.label)).toEqual(['France', 'Germany', 'Spain']);
      expect(offer.options.some((o) => o.value === '99')).toBe(false);
    }
    const suggested = await bot.run({ type: 'autocomplete', option: 'faction', text: '' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(suggested.type === 'suggest' && suggested.choices.map((c) => c.name)).toEqual(['France', 'Germany', 'Spain']);
    expect(JSON.stringify([offer, suggested, bot.posts])).not.toContain('Future Secret');
    expect(JSON.stringify([offer, suggested, bot.posts])).not.toContain(FUTURE_SECRET);

    revealRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text === 'Round 1: the victim is **Germany**. Who will absorb it?'));
    await waitFor(() => bot.posts.some((p) => p.message.text === 'Got the victim right: <@111>, <@222>.'));
    applyRound1(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text === 'Round 1: **Germany** falls and **Spain** absorbs its territories. 2 factions left.'));
    await waitFor(() => bot.posts.some((p) => p.message.text === 'Got the absorber right: <@111>.'));
    await waitFor(() => capture.requests.some((r) => r.frame === 'round' && r.lang === 'en'));
    revealRound2Forced(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text === 'Round 2: the victim is **Spain** and only **France** can absorb it (forced absorber).'));
    finishRound2(fake);
    await waitFor(() => bot.posts.some((p) => p.message.text === 'Match finished. Winner: **France**.'));
    await waitFor(() => capture.requests.some((r) => r.frame === 'final' && r.lang === 'en'));
    expect(bot.posts.some((p) => p.message.text.includes('Future Secret') || p.message.text.includes(FUTURE_SECRET))).toBe(false);
    expect(bot.posts.some((p) => p.message.text.includes('Alemania') || p.message.text.includes('España') || p.message.text.includes('Francia'))).toBe(false);
  });

  it('history and ranking are public in the server language with localized winner and map names', async () => {
    const fake = await startFake({ factions: DEFAULT_FACTIONS, mapId: 'world-countries', maps: ['europe', 'world-countries'] });
    fakes.push(fake);
    fake.namesFile = EN_FILE;
    const state = tempState();
    cleanups.push(state.remove);
    const bot = boot(fake, state.path, {});
    bots.push(bot);
    bot.store.setLanguage(KEY_A, 'es');
    bot.store.setLanguage(KEY_B, 'en');
    const entry: HistoryEntry = {
      matchId: 'match-0123456789abcdef',
      mapId: 'world-countries',
      finishedAt: 1_800_000_000_000,
      winner: 1,
      playerCount: 2,
      top: [],
      more: 0,
    };
    fake.history.set(KEY_A, [entry]);
    fake.history.set(KEY_B, [entry]);
    fake.ranking.set(KEY_A, {
      rows: { points: [{ playerId: 'discord:111', name: 'Ana', points: 2, correct: 1, scored: 1, played: 1, won: 1, rank: 1 }] },
    });
    const es = await bot.run({ type: 'history', community: KEY_A }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(es.type === 'channel' && es.messages[0]?.text).toContain('Mundo · Países');
    expect(es.type === 'channel' && es.messages[0]?.text).toContain('Ganó **Alemania**');
    const en = await bot.run({ type: 'history', community: KEY_B }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' });
    expect(en.type === 'channel' && en.messages[0]?.text).toContain('World · Countries');
    expect(en.type === 'channel' && en.messages[0]?.text).toContain('**Germany** won');
    const rank = await bot.run({ type: 'ranking', community: KEY_A, order: undefined }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(rank.type === 'channel' && rank.messages[0]?.text).toContain('Ranking del servidor');
    expect(rank.type === 'channel' && rank.messages[0]?.text).toContain('1. <@111> · 2 pts');
  });

  it('the lobby shows the map name in the server language', async () => {
    const mapWorld = async (language: 'es' | 'en') => {
      const { fake, bot } = await world({ language, fake: { mapId: 'world-countries', maps: ['world-countries'] } });
      const lobby: Reply = await bot.run(manager({ community: KEY_A, map: 'world-countries' }), { channelId: CHANNEL, userId: MANAGER.userId, lang: language });
      return { lobby, requests: fake.requests };
    };
    const es = await mapWorld('es');
    expect(es.lobby.type === 'channel' && es.lobby.messages[0]?.text).toContain('Mundo · Países');
    const en = await mapWorld('en');
    expect(en.lobby.type === 'channel' && en.lobby.messages[0]?.text).toContain('World · Countries');
  });

  it('map autocomplete matches the name in either language, shows the reader language and keeps the map id as value', async () => {
    const { bot } = await world({ fake: { maps: ['europe', 'world-countries'] } });
    const fromSpanish = await bot.run({ type: 'autocomplete', option: 'map', text: 'mundo' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(fromSpanish).toEqual({ type: 'suggest', choices: [{ name: 'World · Countries', value: 'world-countries' }] });
    const fromEnglish = await bot.run({ type: 'autocomplete', option: 'map', text: 'world' }, { channelId: CHANNEL, userId: MEMBER, lang: 'es' });
    expect(fromEnglish).toEqual({ type: 'suggest', choices: [{ name: 'Mundo · Países', value: 'world-countries' }] });
    const unknown = await bot.run({ type: 'autocomplete', option: 'map', text: 'eur' }, { channelId: CHANNEL, userId: MEMBER, lang: 'en' });
    expect(unknown).toEqual({ type: 'suggest', choices: [{ name: 'europe', value: 'europe' }] });
  });

  it('/ff create finds a map by a hand-typed name in either language and by its id; unknown or ambiguous names are refused', async () => {
    const createWith = async (typed: string, maps: readonly string[] = ['world-countries', 'spain-provinces']) => {
      const { fake, bot } = await world({ language: 'es', fake: { maps, mapId: 'world-countries' } });
      const reply = await bot.run(manager({ map: typed }), { channelId: CHANNEL, userId: MANAGER.userId, lang: 'en' });
      const created = fake.requests.filter((r) => r.method === 'POST' && r.path === '/matches');
      return { reply, created };
    };
    for (const typed of ['Mundo · Países', 'WORLD · COUNTRIES', 'mundo paises']) {
      const { reply, created } = await createWith(typed);
      expect(reply.type, typed).toBe('channel');
      if (reply.type === 'channel') expect(reply.messages[0]?.text, typed).toContain('Mundo · Países');
      expect(created, typed).toHaveLength(1);
      expect(created[0]?.body, typed).toMatchObject({ mapId: 'world-countries' });
    }
    const byId = await createWith('world-countries');
    expect(byId.created[0]?.body).toMatchObject({ mapId: 'world-countries' });
    const unknown = await createWith('Países');
    expect(unknown.reply).toEqual({ type: 'text', text: 'Ese mapa no está disponible.' });
    expect(unknown.created).toHaveLength(0);
    const ambiguous = await createWith('World Countries', ['world-countries', 'world--countries']);
    expect(ambiguous.reply).toEqual({ type: 'text', text: 'Ese mapa no está disponible.' });
    expect(ambiguous.created).toHaveLength(0);
  });
});
