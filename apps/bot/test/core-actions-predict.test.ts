import type { PublicConfig, PublicMatch } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import { decide as decideCore, deliveryOf } from '../src/core/actions';
import type { ChannelInfo, Interaction } from '../src/core/actions';
import { PREDICT_ID, START_ID, findId, pickId } from '../src/core/custom-ids';
import { readConfig } from '../src/core/env';
import { nameBook } from '../src/core/names';
import { paceTiming } from '../src/core/paces';
import { chosenText, closedSentence, errorSentence, offerFor, openPhaseOf, resolveText, suggestionsFor } from '../src/core/predict';
import type { OpenPhase } from '../src/core/predict';
import { KEY_A as KEY } from './helpers/harness';

const matchOf = (over: Partial<PublicMatch> & { stage: PublicMatch['stage'] }, owners: number[] = [1, 2, 3]): PublicMatch =>
  ({
    matchId: 'm1', mapId: 'europe', mapDigest: 'a', totalRounds: 4, timing: { i: 60, l1: 30, l2: 5 }, commitment: 'a', appliedRounds: 1,
    state: { mode: 'classic', round: 1, owners: owners.map((f, i) => [i + 1, f] as const) }, stateDigest: 'a', lastSeq: 3, reportedTime: 1, ...over,
  }) as PublicMatch;

const victim = (candidates: number[], forced = false) => ({ round: 2, victim: 1, candidates, living: [1, 2, 3], revealedAt: 1, c2: null, a: null, ...(forced ? { forced: true as const } : {}), seq: 4 });
const open = (m: PublicMatch): Extract<OpenPhase, { open: true }> => {
  const p = openPhaseOf(m);
  if (!p.open) throw new Error('expected an open phase');
  return p;
};
const decide = (interaction: Interaction, following: boolean, info: ChannelInfo = {}) => decideCore(interaction, following, info, 'es');
const many = Array.from({ length: 120 }, (_, i) => i + 1);
const manyNames = nameBook(many.map((id) => ({ id, name: `Region ${id}` })), 'es');
const names = nameBook([{ id: 1, name: 'Alemania' }, { id: 2, name: 'España' }, { id: 3, name: 'Francia' }], 'es');

describe('FR-452 who may start, stop and create', () => {
  const start: Interaction = { type: 'start', canManage: false, userId: '10' };
  const creator = { creatorId: '10' };
  it('FR-464 only the creator starts, button or command, even without the manager permission; a manager who is not the creator is refused', () => {
    expect(decide(start, true, creator)).toEqual({ do: 'start' });
    expect(decide({ type: 'button', customId: START_ID, canManage: false, userId: '10' }, true, creator)).toEqual({ do: 'start' });
    const refused = { do: 'say', text: 'Solo quien creó la partida puede iniciarla.' };
    expect(decide({ type: 'start', canManage: true, userId: '11' }, true, creator)).toEqual(refused);
    expect(decide({ type: 'button', customId: START_ID, canManage: true, userId: '11' }, true, creator)).toEqual(refused);
    expect(decide({ type: 'stop', canManage: false }, true, creator).do).toBe('say');
    expect(decide({ type: 'stop', canManage: true }, true, creator)).toEqual({ do: 'stop' });
  });

  it('FR-464 an entry from an older file has no creator: the manager rule still applies', () => {
    expect(decide({ type: 'start', canManage: true, userId: '11' }, true)).toEqual({ do: 'start' });
    expect(decide({ type: 'start', canManage: false, userId: '11' }, true).do).toBe('say');
  });

  it('FR-452 a channel that follows nothing cannot start or stop', () => {
    expect(decide(start, false, creator)).toEqual({ do: 'say', text: 'Este canal no sigue ninguna partida.' });
    expect(decide({ type: 'stop', canManage: true }, false).do).toBe('say');
  });

  it('FR-466 the board is shown for a followed match or a last match, and a channel with none says so', () => {
    expect(decide({ type: 'board' }, true)).toEqual({ do: 'board' });
    expect(decide({ type: 'board' }, false, { hasLast: true })).toEqual({ do: 'board' });
    expect(decide({ type: 'board' }, false, { hasLast: false })).toEqual({ do: 'say', text: 'Este canal no sigue ninguna partida.' });
    expect(decide({ type: 'create', canManage: true, map: 'europe', pace: 'fast', community: KEY }, false, { hasLast: true })).toEqual({ do: 'create', mapId: 'europe', pace: 'fast', community: KEY });
  });

  it('FR-451 create needs a manager, refuses a channel that already follows, and defaults to the normal pace', () => {
    expect(decide({ type: 'create', canManage: true, map: 'europe', pace: undefined, community: KEY }, false)).toEqual({ do: 'create', mapId: 'europe', pace: 'normal', community: KEY });
    expect(decide({ type: 'create', canManage: true, map: 'europe', pace: 'fast', community: KEY }, true).do).toBe('say');
    expect(decide({ type: 'create', canManage: false, map: 'europe', pace: 'fast', community: KEY }, false).do).toBe('say');
    expect(decide({ type: 'create', canManage: true, map: 'europe', pace: 'warp', community: KEY }, false)).toEqual({ do: 'say', text: 'Ese ritmo no existe.' });
  });

  it('FR-557 an interaction that arrives without a server (no community key) is refused with one sentence and does nothing, manager or not', () => {
    for (const canManage of [true, false]) {
      expect(decide({ type: 'create', canManage, map: 'europe', pace: 'fast', community: undefined }, false)).toEqual({ do: 'say', text: 'Este comando solo funciona dentro de un servidor de Discord.' });
    }
  });

  it('FR-554 FR-557 the history command is answered in public for a server, and refused with one sentence, sending nothing, without one', () => {
    expect(decide({ type: 'history', community: KEY }, false)).toEqual({ do: 'history', community: KEY });
    expect(decide({ type: 'history', community: KEY }, true)).toEqual({ do: 'history', community: KEY });
    expect(deliveryOf({ do: 'history', community: KEY })).toBe('public');
    const refused = decide({ type: 'history', community: undefined }, false);
    expect(refused).toEqual({ do: 'say', text: 'Este comando solo funciona dentro de un servidor de Discord.' });
    expect(deliveryOf(refused)).toBe('direct');
  });

  it('FR-451 the pace stays inside the public bounds', () => {
    const config: PublicConfig = { maps: ['europe'], minInterval: 30, maxInterval: 3600, minPhase1: 10, minPhase2: 5, maxPlayers: 50, enabled: true, signIn: false };
    expect(paceTiming('fast', config)).toEqual({ i: 30, l1: 10, l2: 5 });
    expect(paceTiming('normal', config)).toEqual({ i: 60, l1: 30, l2: 5 });
    expect(paceTiming('slow', config)).toEqual({ i: 300, l1: 150, l2: 5 });
    // Where the bounds leave no room for the target, the pace falls back to the shortest timing.
    expect(paceTiming('slow', { ...config, maxInterval: 100, minPhase1: 60, minPhase2: 30 })).toEqual({ i: 30, l1: 60, l2: 30 });
  });
});

describe('FR-454 prediction flow', () => {
  it('FR-454 the open phase is the victim in phase 1 (living factions) and the absorber in phase 2 (its candidates)', () => {
    expect(openPhaseOf(matchOf({ stage: 'phase-1' }, [3, 1, 2, 1]))).toEqual({ open: true, kind: 'victim', round: 2, candidates: [1, 2, 3] });
    expect(openPhaseOf(matchOf({ stage: 'phase-2', victim: victim([2, 3]) }))).toEqual({ open: true, kind: 'absorber', round: 2, candidates: [2, 3] });
  });

  it('FR-454 nothing is open in the lobby, locked, finished, halted or expired, and a forced absorber has nothing to predict', () => {
    for (const [stage, reason] of [['lobby', 'not-started'], ['locked', 'closed'], ['finished', 'finished'], ['halted', 'halted'], ['expired', 'expired']] as const) {
      expect(openPhaseOf(matchOf({ stage }))).toEqual({ open: false, reason });
      expect(closedSentence(reason, 'es').length).toBeGreaterThan(5);
    }
    expect(openPhaseOf(matchOf({ stage: 'phase-2', victim: victim([3], true) }))).toEqual({ open: false, reason: 'forced' });
  });

  it('FR-454 25 candidates or fewer: a select menu with every candidate, the member only', () => {
    const reply = offerFor(open(matchOf({ stage: 'phase-1' }, many.slice(0, 25))), manyNames, 'es');
    expect(reply.type).toBe('select');
    if (reply.type === 'select') {
      expect(reply.options).toHaveLength(25);
      expect(reply.customId).toBe(pickId('victim', 2));
    }
  });

  it('FR-745 more than 25 candidates (120 factions): menus of the member, never a list in the channel', () => {
    const reply = offerFor(open(matchOf({ stage: 'phase-1' }, many)), manyNames, 'es');
    expect(reply.type).toBe('menus');
  });

  it('FR-747 more than 250 candidates: the text window', () => {
    const huge = Array.from({ length: 260 }, (_, i) => i + 1);
    const reply = offerFor(open(matchOf({ stage: 'phase-1' }, huge)), nameBook(huge.map((id) => ({ id, name: `Region ${id}` })), 'es'), 'es');
    expect(reply).toEqual({ type: 'modal', customId: findId('victim', 2), title: 'Buscar facción', label: 'Parte del nombre (o /ff predict)' });
  });

  it('FR-454 typed text: none matching offers the closest names, a single match is chosen at once, several give a menu of at most 25', () => {
    const o = open(matchOf({ stage: 'phase-1' }, many));
    expect(resolveText(o, manyNames, 'zzz', 'es')).toMatchObject({ type: 'many', reply: { type: 'select' } });
    expect(resolveText(o, manyNames, 'REGION 117', 'es')).toEqual({ type: 'one', faction: 117 });
    expect(resolveText(o, manyNames, '42', 'es')).toEqual({ type: 'one', faction: 42 });
    const several = resolveText(o, manyNames, 'region 1', 'es');
    expect(several.type).toBe('many');
    if (several.type === 'many' && several.reply.type === 'select') expect(several.reply.options.length).toBe(25);
    const small = open(matchOf({ stage: 'phase-1' }));
    expect(resolveText(small, names, 'espana', 'es')).toEqual({ type: 'one', faction: 2 });
  });

  it('FR-454 the command autocomplete gives at most 25 suggestions filtered by the typed text', () => {
    const all = suggestionsFor(many, manyNames, '');
    expect(all.type === 'suggest' && all.choices.length).toBe(25);
    const some = suggestionsFor(many, manyNames, 'region 11');
    expect(some.type === 'suggest' && some.choices[0]).toEqual({ name: 'Region 11', value: '11' });
    expect(chosenText(names, 2, 'es')).toBe('Elegido: España.');
  });

  it('FR-454 a press and a window are decided from the ids they carry', () => {
    expect(decide({ type: 'button', customId: PREDICT_ID, canManage: false, userId: '1' }, true)).toEqual({ do: 'predict-open' });
    expect(decide({ type: 'predict', faction: undefined }, true)).toEqual({ do: 'predict-open' });
    expect(decide({ type: 'predict', faction: 'fran' }, true)).toEqual({ do: 'predict-text', text: 'fran' });
    expect(decide({ type: 'select', customId: pickId('absorber', 3), values: ['2'] }, true)).toEqual({ do: 'choose', kind: 'absorber', round: 3, faction: 2 });
    expect(decide({ type: 'select', customId: pickId('absorber', 3), values: ['x'] }, true).do).toBe('say');
    expect(decide({ type: 'modal', customId: findId('victim', 5), text: 'fra' }, true)).toEqual({ do: 'find', kind: 'victim', round: 5, text: 'fra' });
    expect(decide({ type: 'modal', customId: 'bad', text: 'fra' }, true).do).toBe('say');
    expect(decide({ type: 'autocomplete', option: 'faction', text: 'x' }, false)).toEqual({ do: 'suggest', option: 'faction', text: 'x' });
  });

  it('NFR-91 the work that calls the server is deferred; a press that may open a window is answered directly', () => {
    expect(deliveryOf({ do: 'create', mapId: 'europe', pace: 'fast', community: KEY })).toBe('public');
    expect(deliveryOf({ do: 'choose', kind: 'victim', round: 1, faction: 1 })).toBe('private');
    expect(deliveryOf({ do: 'predict-open' })).toBe('direct');
    expect(deliveryOf({ do: 'suggest', option: 'map', text: '' })).toBe('direct');
  });
});

describe('FR-455 refusal sentences', () => {
  it('FR-455 a closed phase gets its own sentence and every other refusal a plain one', () => {
    expect(errorSentence({ kind: 'prediction-closed' }, 'es')).toBe('La fase está cerrada. No se cambió nada.');
    expect(errorSentence({ kind: 'forced-absorber' }, 'es')).toContain('forzado');
    expect(errorSentence({ kind: 'rate-limited', retryAfter: 7 }, 'es')).toBe('Vas demasiado rápido. Espera 7 s.');
    expect(errorSentence({ kind: 'match-finished' }, 'es')).toContain('terminó');
    expect(errorSentence({ kind: 'unavailable' }, 'es')).toContain('no está disponible');
    expect(errorSentence({ kind: 'too-large' }, 'es')).toContain('no aceptó');
  });
});

describe('NFR-89 configuration', () => {
  const full = { DISCORD_TOKEN: 'tok-secret', MBRG_SERVER_URL: 'http://x/', MBRG_DISCORD_CREDENTIAL: 'cred-secret', MBRG_BOT_STATE_FILE: 'state.json' };
  it('NFR-89 a missing variable is named, never a value', () => {
    const r = readConfig({ ...full, DISCORD_TOKEN: undefined, MBRG_BOT_STATE_FILE: ' ' });
    expect(r).toEqual({ ok: false, missing: ['DISCORD_TOKEN', 'MBRG_BOT_STATE_FILE'] });
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('NFR-89 the optional viewer address and the trailing slash of the server address', () => {
    const r = readConfig(full);
    expect(r.ok && r.config.serverUrl).toBe('http://x');
    expect(r.ok && r.config.viewerUrl).toBeUndefined();
    expect(readConfig({ ...full, MBRG_VIEWER_URL: 'https://v/' }).ok).toBe(true);
  });
});
