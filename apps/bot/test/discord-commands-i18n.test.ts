import { describe, expect, it } from 'vitest';
import { decide } from '../src/core/actions';
import { orderOf, periodOf } from '../src/core/ranking';
import { ENGLISH, SPANISH } from '../src/core/strings';
import { COMMAND_LIMITS, commandDefinitions, fromAutocomplete, fromCommand } from '../src/discord/translate';
import { GUILD_A, KEY_A } from './helpers/harness';

type Choice = { name: string; value: string; name_localizations?: Record<string, string>; description?: string };
type Option = {
  name: string;
  description: string;
  type: number;
  required?: boolean;
  autocomplete?: boolean;
  name_localizations?: Record<string, string>;
  description_localizations?: Record<string, string>;
  choices?: Choice[];
  options?: Option[];
};
type Command = {
  name: string;
  description: string;
  description_localizations?: Record<string, string>;
  name_localizations?: Record<string, string>;
  dm_permission?: boolean;
  options?: Option[];
};

const rootOf = (): Command => commandDefinitions()[0] as unknown as Command;
const subs = (): Option[] => rootOf().options ?? [];
const subOf = (name: string): Option => {
  const found = subs().find((s) => s.name === name);
  if (found === undefined) throw new Error(`no subcommand ${name}`);
  return found;
};

const LOCALES = ['es-ES', 'es-419'] as const;
const SORTED_LOCALES = [...LOCALES].sort();

describe('slash command payload: English base and Spanish localizations', () => {
  it('every command, subcommand, option and choice is in English with localizations for es-ES and es-419 and respects Discord limits', () => {
    const root = rootOf();
    expect(root.name).toBe('ff');
    expect(root.name_localizations).toStrictEqual({ 'es-ES': 'ff', 'es-419': 'ff' });
    expect(root.description).toBe(ENGLISH.cmdRootText);
    expect(root.description_localizations).toStrictEqual({ 'es-ES': SPANISH.cmdRootText, 'es-419': SPANISH.cmdRootText });
    expect(root.dm_permission).toBe(false);
    expect(root.description.length).toBeLessThanOrEqual(COMMAND_LIMITS.descriptionChars);
    expect(root.description_localizations?.['es-ES']?.length).toBeLessThanOrEqual(COMMAND_LIMITS.descriptionChars);

    const checkName = (name: string, localizations: Record<string, string> | undefined, label: string) => {
      expect(name.length, `${label} name`).toBeGreaterThan(0);
      expect(name.length, `${label} name`).toBeLessThanOrEqual(COMMAND_LIMITS.nameChars);
      expect(localizations, `${label} name localizations`).toBeDefined();
      expect(Object.keys(localizations ?? {}).sort(), `${label} locales`).toStrictEqual(SORTED_LOCALES);
      for (const locale of LOCALES) {
        expect(localizations?.[locale]?.length, `${label} ${locale}`).toBeGreaterThan(0);
        expect(localizations?.[locale]?.length, `${label} ${locale}`).toBeLessThanOrEqual(COMMAND_LIMITS.nameChars);
      }
    };
    const checkDescription = (text: string | undefined, localizations: Record<string, string> | undefined, label: string) => {
      expect(text?.length ?? 0, `${label} description`).toBeGreaterThan(0);
      expect(text!.length, `${label} description`).toBeLessThanOrEqual(COMMAND_LIMITS.descriptionChars);
      expect(localizations, `${label} description localizations`).toBeDefined();
      expect(Object.keys(localizations ?? {}).sort()).toStrictEqual(SORTED_LOCALES);
      for (const locale of LOCALES) {
        expect(localizations?.[locale]?.length, `${label} ${locale}`).toBeGreaterThan(0);
        expect(localizations?.[locale]?.length, `${label} ${locale}`).toBeLessThanOrEqual(COMMAND_LIMITS.descriptionChars);
      }
    };

    const seen: string[] = [];
    const walk = (options: Option[], path: string) => {
      for (const option of options) {
        const label = `${path}/${option.name}`;
        seen.push(option.name);
        checkName(option.name, option.name_localizations, label);
        checkDescription(option.description, option.description_localizations, label);
        for (const choice of option.choices ?? []) {
          expect(choice.name.length, `${label} choice ${choice.value} name`).toBeGreaterThan(0);
          expect(choice.name.length, `${label} choice ${choice.value} name`).toBeLessThanOrEqual(COMMAND_LIMITS.descriptionChars);
          expect(choice.value.length, `${label} choice value`).toBeLessThanOrEqual(100);
          checkName(choice.name, choice.name_localizations, `${label} choice ${choice.value}`);
        }
        if (option.options !== undefined) walk(option.options, label);
      }
    };
    for (const sub of subs()) {
      seen.push(sub.name);
      checkName(sub.name, sub.name_localizations, sub.name);
      checkDescription(sub.description, sub.description_localizations, sub.name);
      if (sub.options !== undefined) walk(sub.options, sub.name);
    }
    expect(seen).toContain('language');
    expect(seen).toContain('map');
  });

  it('registers every subcommand with its English base name and Spanish localizations; map is mapa in Spanish, language is idioma', () => {
    expect(subs().map((s) => s.name)).toStrictEqual(['create', 'start', 'stop', 'board', 'predict', 'history', 'ranking', 'map', 'language']);
    const expectedEs: Record<string, string> = {
      create: 'crear',
      start: 'iniciar',
      stop: 'detener',
      board: 'clasificación',
      predict: 'predecir',
      history: 'historial',
      ranking: 'ranking',
      map: 'mapa',
      language: 'idioma',
    };
    const expectedDescriptionKeys = {
      create: 'cmdCreateText',
      start: 'cmdStartText',
      stop: 'cmdStopText',
      board: 'cmdBoardText',
      predict: 'cmdPredictText',
      history: 'cmdHistoryText',
      ranking: 'cmdRankingText',
      map: 'cmdMapText',
      language: 'cmdLanguageText',
    } as const;
    for (const sub of subs()) {
      expect(sub.name_localizations, sub.name).toStrictEqual({ 'es-ES': expectedEs[sub.name], 'es-419': expectedEs[sub.name] });
      expect(sub.description, sub.name).not.toMatch(/[áéíóúñ¿¡]/i);
      expect(sub.description_localizations, sub.name).toStrictEqual({ 'es-ES': SPANISH[expectedDescriptionKeys[sub.name as keyof typeof expectedDescriptionKeys]], 'es-419': SPANISH[expectedDescriptionKeys[sub.name as keyof typeof expectedDescriptionKeys]] });
    }
    const map = subOf('map');
    expect(map.name).toBe('map');
    expect(map.name_localizations).toStrictEqual({ 'es-ES': 'mapa', 'es-419': 'mapa' });
    expect(map.description).toBe(ENGLISH.cmdMapText);
    expect(map.description_localizations).toStrictEqual({ 'es-ES': SPANISH.cmdMapText, 'es-419': SPANISH.cmdMapText });
  });

  it('the language command offers English and Español, with Inglés and Español in Spanish, values en and es', () => {
    const language = subOf('language');
    expect(language.name).toBe('language');
    expect(language.name_localizations).toStrictEqual({ 'es-ES': 'idioma', 'es-419': 'idioma' });
    const option = language.options?.[0];
    expect(option?.name).toBe('language');
    expect(option?.name_localizations).toStrictEqual({ 'es-ES': 'idioma', 'es-419': 'idioma' });
    expect(option?.required).toBe(true);
    expect(option?.choices).toStrictEqual([
      { name: 'English', name_localizations: { 'es-ES': 'Inglés', 'es-419': 'Inglés' }, value: 'en' },
      { name: 'Español', name_localizations: { 'es-ES': 'Español', 'es-419': 'Español' }, value: 'es' },
    ]);
  });

  it('handlers read only the base names and the localized names are not accepted', () => {
    const base = fromCommand('map', {}, false, '42', GUILD_A);
    expect(base).toStrictEqual({ type: 'map' });
    for (const localized of ['crear', 'iniciar', 'detener', 'clasificación', 'predecir', 'historial', 'mapa', 'idioma']) {
      expect(fromCommand(localized, { map: 'europe', language: 'es' }, true, '42', GUILD_A), localized).toBeUndefined();
    }
    expect(fromAutocomplete('map', 'eu')).toStrictEqual({ type: 'autocomplete', option: 'map', text: 'eu' });
    expect(fromAutocomplete('faction', 'fr')).toStrictEqual({ type: 'autocomplete', option: 'faction', text: 'fr' });
    expect(fromAutocomplete('mapa', 'eu')).toBeUndefined();
    expect(fromAutocomplete('facción', 'fr')).toBeUndefined();
    // Every base subcommand is understood (the ones that need options receive them).
    expect(fromCommand('create', { map: 'europe', pace: 'fast' }, true, '42', GUILD_A)).toBeDefined();
    expect(fromCommand('start', {}, true, '42')).toStrictEqual({ type: 'start', canManage: true, userId: '42' });
    expect(fromCommand('stop', {}, false, '42')).toStrictEqual({ type: 'stop', canManage: false });
    expect(fromCommand('board', {}, false, '42')).toStrictEqual({ type: 'board' });
    expect(fromCommand('predict', { faction: 'fra' }, false, '42')).toStrictEqual({ type: 'predict', faction: 'fra' });
    expect(fromCommand('history', {}, false, '42', GUILD_A)).toStrictEqual({ type: 'history', community: KEY_A });
    expect(fromCommand('ranking', {}, false, '42', GUILD_A)).toStrictEqual({ type: 'ranking', community: KEY_A, order: undefined });
    expect(fromCommand('language', { language: 'es' }, true, '42', GUILD_A)).toStrictEqual({ type: 'language', canManage: true, community: KEY_A, language: 'es' });
  });

  it('keeps accepting the option values already in use and maps them to the same actions', () => {
    for (const [word, wire] of [['puntos', 'points'], ['aciertos', 'correct'], ['victorias', 'wins'], ['precisión', 'accuracy']] as const) {
      expect(orderOf(word), word).toBe(wire);
      const interaction = fromCommand('ranking', { order: word }, false, '42', GUILD_A);
      expect(decide(interaction!, false, {}, 'en')).toStrictEqual({ do: 'ranking', community: KEY_A, order: wire });
    }
    for (const [word, wire] of [['semana', 'last-7-days'], ['mes', 'last-30-days']] as const) {
      expect(periodOf(word), word).toBe(wire);
      const interaction = fromCommand('ranking', { order: 'puntos', period: word }, false, '42', GUILD_A);
      expect(decide(interaction!, false, {}, 'en')).toStrictEqual({ do: 'ranking', community: KEY_A, order: 'points', period: wire });
    }
    for (const pace of ['fast', 'normal', 'slow']) {
      expect(decide(fromCommand('create', { map: 'europe', pace }, true, '42', GUILD_A)!, false, {}, 'en')).toStrictEqual({ do: 'create', mapId: 'europe', pace, community: KEY_A });
    }
    const ranking = subOf('ranking');
    const values = ranking.options?.flatMap((o) => o.choices?.map((c) => c.value) ?? []) ?? [];
    expect(values).toStrictEqual(['puntos', 'aciertos', 'victorias', 'precisión', 'semana', 'mes']);
  });
});
