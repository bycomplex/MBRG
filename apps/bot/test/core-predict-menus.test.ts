import type { PublicMatch } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import { parseCustomId, pickId } from '../src/core/custom-ids';
import { DISCORD } from '../src/core/limits';
import type { Reply } from '../src/core/model';
import { nameBook } from '../src/core/names';
import { offerFor, openPhaseOf, resolveText } from '../src/core/predict';
import type { OpenPhase } from '../src/core/predict';
import { closestCandidates, normalizeText } from '../src/core/text';
import { replyPayload } from '../src/discord/translate';

// Spec 041 FR-745 to FR-752: choosing a faction on a big map.
const matchOf = (living: readonly number[]): PublicMatch =>
  ({
    matchId: 'm1', mapId: 'world', mapDigest: 'a', totalRounds: 4, timing: { i: 60, l1: 30, l2: 5 }, commitment: 'a', appliedRounds: 1, stage: 'phase-1',
    state: { mode: 'classic', round: 1, owners: living.map((f, i) => [i + 1, f] as const) }, stateDigest: 'a', lastSeq: 3, reportedTime: 1,
  }) as PublicMatch;
const open = (n: number): Extract<OpenPhase, { open: true }> => {
  const p = openPhaseOf(matchOf(Array.from({ length: n }, (_, i) => i + 1)));
  if (!p.open) throw new Error('expected an open phase');
  return p;
};
/** Names in a scrambled id order so the alphabetical order is not the id order: "Pais 001" ... "Pais n". */
const nameOf = (id: number): string => `Pais ${String((id * 37) % 1000).padStart(3, '0')}`;
const bookOf = (n: number) => nameBook(Array.from({ length: n }, (_, i) => ({ id: i + 1, name: nameOf(i + 1) })), 'es');
const menusOf = (reply: Reply) => {
  if (reply.type !== 'menus') throw new Error(`expected menus, got ${reply.type}`);
  return reply;
};
const allOptions = (reply: Reply) => menusOf(reply).messages.flatMap((m) => m.menus.flatMap((menu) => menu.options));

describe('FR-745 FR-752 the menus of a big map', () => {
  it('FR-752 25 candidates or fewer: the single menu, as before', () => {
    const reply = offerFor(open(25), bookOf(25), 'es');
    expect(reply.type).toBe('select');
    if (reply.type === 'select') expect(reply.customId).toBe(pickId('victim', 2));
  });

  it('FR-745 26 candidates: two menus of 13 in one message, in alphabetical order, each placeholder naming its first and last faction', () => {
    const reply = menusOf(offerFor(open(26), bookOf(26), 'es'));
    expect(reply.messages).toHaveLength(1);
    const menus = reply.messages[0]!.menus;
    expect(menus.map((m) => m.options.length)).toEqual([13, 13]);
    const labels = allOptions(reply).map((o) => o.label);
    expect(labels).toEqual([...labels].sort());
    expect(new Set(allOptions(reply).map((o) => o.value)).size).toBe(26);
    expect(menus[0]!.placeholder).toBe(`${labels[0]} - ${labels[12]}`);
    expect(menus[1]!.placeholder).toBe(`${labels[13]} - ${labels[25]}`);
  });

  it('FR-745 NFR-204 193 candidates: eight menus of 24 or 25, five in the first message and three in the second, with unique custom ids', () => {
    const reply = menusOf(offerFor(open(193), bookOf(193), 'es'));
    expect(reply.messages.map((m) => m.menus.length)).toEqual([5, 3]);
    const sizes = reply.messages.flatMap((m) => m.menus.map((menu) => menu.options.length));
    expect(sizes).toEqual([25, 24, 24, 24, 24, 24, 24, 24].map((n, i) => (i === 0 ? 25 : n)));
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(193);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    const ids = reply.messages.flatMap((m) => m.menus.map((menu) => menu.customId));
    expect(new Set(ids).size).toBe(8);
    // Every menu of one message has its own id and every id still reads as a pick of this phase.
    for (const id of ids) expect(parseCustomId(id)).toEqual({ type: 'pick', kind: 'victim', round: 2 });
    for (const m of reply.messages) {
      expect(m.menus.length).toBeLessThanOrEqual(DISCORD.menusPerMessage);
      for (const menu of m.menus) {
        expect(menu.options.length).toBeLessThanOrEqual(DISCORD.optionsPerMenu);
        expect(menu.placeholder.length).toBeLessThanOrEqual(150);
      }
    }
  });

  it('FR-745 125 candidates fit one message of five menus of 25; 250 are ten menus of 25 in two messages', () => {
    expect(menusOf(offerFor(open(125), bookOf(125), 'es')).messages.map((m) => m.menus.map((x) => x.options.length))).toEqual([[25, 25, 25, 25, 25]]);
    expect(menusOf(offerFor(open(250), bookOf(250), 'es')).messages.map((m) => m.menus.length)).toEqual([5, 5]);
  });

  it('FR-750 the first message ends its sentence with the pointer to /ff predict faction:, and the others say they continue', () => {
    const reply = menusOf(offerFor(open(193), bookOf(193), 'es'));
    expect(reply.messages[0]!.text).toContain('/ff predict faction:');
    expect(reply.messages[1]!.text.length).toBeGreaterThan(0);
  });

  it('FR-745 NFR-204 equal names are both offered, ordered by number, and a long name is clipped to 100 characters', () => {
    const book = nameBook([...Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: i < 2 ? 'Georgia' : i === 2 ? 'X'.repeat(150) : `Pais ${i}` }))], 'es');
    const reply = offerFor(open(30), book, 'es');
    const options = allOptions(reply);
    const georgias = options.filter((o) => o.label === 'Georgia');
    expect(georgias.map((o) => o.value)).toEqual(['1', '2']);
    expect(Math.max(...options.map((o) => o.label.length))).toBeLessThanOrEqual(DISCORD.labelChars);
  });

  it('FR-747 more than 250 candidates: the search window, whose label points to the command', () => {
    const reply = offerFor(open(251), bookOf(251), 'es');
    expect(reply.type).toBe('modal');
    if (reply.type === 'modal') {
      expect(reply.label).toContain('/ff predict');
      expect(reply.label.length).toBeLessThanOrEqual(45);
      expect(reply.title.length).toBeLessThanOrEqual(45);
    }
  });

  it('NFR-206 the same candidates give the same menus', () => {
    expect(offerFor(open(193), bookOf(193), 'es')).toEqual(offerFor(open(193), bookOf(193), 'es'));
  });
});

describe('FR-745 NFR-204 the menus as Discord messages', () => {
  it('FR-745 each message of the reply is private to the member and holds one row per menu, each with its own custom id', () => {
    const reply = offerFor(open(193), bookOf(193), 'es');
    const payloads = replyPayload(reply, true);
    expect(payloads).toHaveLength(2);
    const rowsOf = (p: (typeof payloads)[number]): { custom_id?: string }[] => (((p as { components?: { components: { custom_id?: string }[] }[] }).components ?? []).map((row) => row.components[0]!));
    expect(payloads.map((p) => rowsOf(p).length)).toEqual([5, 3]);
    for (const p of payloads) {
      expect(p).toMatchObject({ flags: expect.any(Number) });
      const ids = rowsOf(p).map((menu) => menu.custom_id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('FR-748 FR-749 FR-750 typed text on a big map', () => {
  const o = open(300);
  const book = bookOf(300);

  it('FR-748 no match: up to 25 closest names as one menu and a sentence with the pointer, never the bare "no match"', () => {
    const res = resolveText(o, book, 'zzz', 'es');
    expect(res.type).toBe('many');
    if (res.type !== 'many' || res.reply.type !== 'select') throw new Error('expected a menu');
    expect(res.reply.options).toHaveLength(25);
    expect(res.reply.text).toContain('zzz');
    expect(res.reply.text).toContain('/ff predict faction:');
    expect(res.reply.customId).toBe(pickId('victim', 2));
  });

  it('FR-749 several matches: one menu of at most 25 with the pointer; exactly one match is chosen at once', () => {
    const res = resolveText(o, book, 'pais 1', 'es');
    expect(res.type).toBe('many');
    if (res.type === 'many' && res.reply.type === 'select') {
      expect(res.reply.options.length).toBe(25);
      expect(res.reply.text).toContain('/ff predict faction:');
    }
    expect(resolveText(o, book, nameOf(7), 'es')).toEqual({ type: 'one', faction: 7 });
    expect(resolveText(o, book, '42', 'es')).toEqual({ type: 'one', faction: 42 });
  });

  it('FR-748 a typo finds the name that was meant', () => {
    const small = nameBook([{ id: 1, name: 'Alemania' }, { id: 2, name: 'Espana' }, { id: 3, name: 'Francia' }], 'es');
    const p = openPhaseOf(matchOf([1, 2, 3]));
    if (!p.open) throw new Error('open');
    const res = resolveText(p, small, 'alemnia', 'es');
    expect(res.type).toBe('many');
    if (res.type === 'many' && res.reply.type === 'select') expect(res.reply.options[0]).toEqual({ label: 'Alemania', value: '1' });
  });
});

describe('FR-748 closest names', () => {
  const named = (names: readonly string[]) => names.map((name, i) => ({ id: i + 1, name }));

  it('ranks by similarity, ignoring case and accents, ties alphabetical then by number, at most the asked count', () => {
    const found = closestCandidates('ALEMNIA', named(['Francia', 'Alemania', 'Albania', 'Armenia']), 2);
    expect(found.map((c) => c.name)).toEqual(['Alemania', 'Albania']);
    expect(closestCandidates('', named(['b', 'a']), 25).map((c) => c.name)).toEqual(['a', 'b']);
    const tie = closestCandidates('x', [{ id: 9, name: 'Same' }, { id: 4, name: 'Same' }], 25);
    expect(tie.map((c) => c.id)).toEqual([4, 9]);
  });

  it('a prefix of a long name is close: "ale" finds Alemania before unrelated names', () => {
    const found = closestCandidates('ale', named(['Zambia', 'Alemania', 'Chile']), 3);
    expect(found[0]!.name).toBe('Alemania');
    expect(normalizeText('Alemania')).toBe('alemania');
  });
});
