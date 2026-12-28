import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LANG, isLang, langOfLocale, parseLang } from '../src/core/language';
import { emptyState, follow, languageOf, parseState, retire, serializeState, setLanguage, unfollow } from '../src/core/state';
import { ENGLISH, SPANISH, STRINGS_BY_LANG, stringsFor } from '../src/core/strings';
import type { StringKey } from '../src/core/strings';
import { KEY_A, KEY_B, GUILD_A } from './helpers/harness';

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
const SPANISH_ACCENTS = /[\u00e1\u00e9\u00ed\u00f3\u00fa\u00fc\u00f1\u00bf\u00a1\u00c1\u00c9\u00cd\u00d3\u00da\u00d1\u00dc]/;
const BRITISH = /\b(?:licence|licences|cancelled|colour|centre|behaviour|labelled|metre|catalogue|catalogues)\b/i;
const SPANISH_WORDS =
  /\b(?:el|la|los|las|del|que|para|con|sin|una|ronda|partida|facci\u00f3n|facciones|territorio|territorios|jugador|jugadores|archivo|mapa|mapas|guardar|crear|volver|entrar|cancelar|m\u00e1s|a\u00f1adir|elegir|buscar|quitar|cerrar|abrir|cargar|listo|lista|todav\u00eda|tambi\u00e9n|desde|hasta|cuando|donde)\b/i;

describe('bot catalogue (Spanish and English)', () => {
  it('has the same keys and the same placeholders in every key', () => {
    const esKeys = (Object.keys(SPANISH) as StringKey[]).sort();
    const enKeys = (Object.keys(ENGLISH) as StringKey[]).sort();
    expect(enKeys).toStrictEqual(esKeys);
    expect(esKeys.length).toBeGreaterThan(150);
    for (const key of esKeys) {
      expect(typeof ENGLISH[key], key).toBe('string');
      expect(ENGLISH[key].trim().length, key).toBeGreaterThan(0);
      expect(placeholders(ENGLISH[key]), key).toStrictEqual(placeholders(SPANISH[key]));
    }
  });

  it('leaves no Spanish or British spelling in the English catalogue', () => {
    for (const [key, text] of Object.entries(ENGLISH)) {
      if (key === 'langChoiceSpanish') continue;
      expect(SPANISH_ACCENTS.test(text), `${key}: ${text}`).toBe(false);
      expect(SPANISH_WORDS.test(text), `${key}: ${text}`).toBe(false);
      expect(BRITISH.test(text), `${key}: ${text}`).toBe(false);
    }
  });

  it('picks the catalogue by the language passed in, with no global state', () => {
    expect(stringsFor('es')).toBe(SPANISH);
    expect(stringsFor('en')).toBe(ENGLISH);
    expect(STRINGS_BY_LANG).toStrictEqual({ es: SPANISH, en: ENGLISH });
    expect(SPANISH.started).toBe('Partida iniciada.');
    expect(ENGLISH.started).toBe('Match started.');
    expect(ENGLISH.boardTitle).toBe('Leaderboard');
    expect(ENGLISH.rankingAccuracy).toBe('accuracy {n}%');
    expect(SPANISH.rankingAccuracy).toBe('precisi\u00f3n {n} %');
  });
});

describe('language choice for people and stored values', () => {
  it('reads a Discord locale: anything starting with es is Spanish, everything else English', () => {
    for (const locale of ['es', 'es-ES', 'es-419', 'es-MX', 'ES-es', ' es-AR ']) expect(langOfLocale(locale), locale).toBe('es');
    for (const locale of ['en', 'en-US', 'en-GB', 'fr-FR', 'pt-BR', '', null, undefined]) expect(langOfLocale(locale), String(locale)).toBe('en');
  });

  it('a stored or broken language value is English unless exactly en or es', () => {
    expect(DEFAULT_LANG).toBe('en');
    expect(isLang('es')).toBe(true);
    expect(isLang('en')).toBe(true);
    expect(isLang('ES')).toBe(false);
    expect(isLang('fr')).toBe(false);
    expect(parseLang('es')).toBe('es');
    expect(parseLang('en')).toBe('en');
    for (const broken of ['fr', 'ES', '', null, undefined, 42, {}, []]) expect(parseLang(broken), String(broken)).toBe('en');
  });
});

describe('state of the server languages', () => {
  const HOST = 'h'.repeat(24);
  const entry = (over: Partial<{ creatorId: string; community: string }> = {}) => ({ matchId: 'm1', mapId: 'europe', hostToken: HOST, lastSeq: 1, appliedRounds: 0, forcedRound: 0, ...over });

  it('loads an old state file unchanged and reads its servers as English', () => {
    const old = `{"version":1,"channels":{"100":{"matchId":"m1","mapId":"europe","hostToken":"${HOST}","lastSeq":1,"appliedRounds":0,"forcedRound":0}}}`;
    const state = parseState(old);
    expect(state).toBeDefined();
    expect(state?.channels['100']).toEqual(entry());
    expect(state?.languages).toBeUndefined();
    expect(languageOf(state!, KEY_A)).toBe('en');
    expect(languageOf(state!, undefined)).toBe('en');
    // The older file with a last match but no community or languages still loads and means English.
    const olderLast = '{"version":1,"channels":{},"last":{"100":{"matchId":"m1","mapId":"europe"}}}';
    const lastState = parseState(olderLast);
    expect(lastState).toBeDefined();
    expect(lastState?.languages).toBeUndefined();
    expect(languageOf(lastState!, KEY_A)).toBe('en');
  });

  it('loads the committed old state file (no language map) unchanged', () => {
    const state = parseState(readFileSync(join(__dirname, '..', 'bot-state-017.json'), 'utf8'));
    expect(state).toBeDefined();
    expect(state?.languages).toBeUndefined();
    expect(state?.last?.['607717735475970055']).toEqual({ matchId: 'jIId81Iy8L-QQ0Ea', mapId: 'dev' });
    expect(languageOf(state!, KEY_A)).toBe('en');
  });

  it('keeps the language map keyed by community key; unknown, broken or raw-id entries mean English and are dropped', () => {
    const raw = GUILD_A;
    const text = JSON.stringify({
      version: 1,
      channels: {},
      languages: {
        [KEY_A]: 'es',
        [KEY_B]: 'en',
        'not-a-community-key': 'es',
        [raw]: 'es',
        ['a'.repeat(64)]: 'fr',
      },
    });
    const state = parseState(text);
    expect(state).toBeDefined();
    expect(languageOf(state!, KEY_A)).toBe('es');
    expect(languageOf(state!, KEY_B)).toBe('en');
    expect(languageOf(state!, 'not-a-community-key')).toBe('en');
    expect(languageOf(state!, raw)).toBe('en');
    expect(languageOf(state!, 'a'.repeat(64))).toBe('en');
    expect(serializeState(state!)).not.toContain(raw);
    expect(serializeState(state!)).not.toContain('not-a-community-key');
    // Broken or non-object languages sections do not prevent an old file from loading; they mean English.
    expect(languageOf(parseState('{"version":1,"channels":{},"languages":{"' + KEY_A + '":42}}')!, KEY_A)).toBe('en');
    expect(languageOf(parseState('{"version":1,"channels":{},"languages":"broken"}')!, KEY_A)).toBe('en');
    expect(languageOf(parseState('{"version":1,"channels":{},"languages":null}')!, KEY_A)).toBe('en');
    // A raw server id can never be stored as a language key.
    expect(setLanguage(emptyState(), raw, 'es')).toEqual(emptyState());
  });

  it('choosing a language survives following, stopping and retiring matches', () => {
    let state = setLanguage(emptyState(), KEY_A, 'es');
    state = setLanguage(state, KEY_B, 'en');
    state = follow(state, '100', entry({ community: KEY_A }));
    expect(languageOf(state, KEY_A)).toBe('es');
    expect(parseState(serializeState(state))).toEqual(state);
    state = unfollow(state, '100');
    expect(languageOf(state, KEY_A)).toBe('es');
    state = follow(state, '100', entry({ community: KEY_A }));
    state = retire(state, '100');
    expect(languageOf(state, KEY_A)).toBe('es');
    expect(state.last?.['100']).toEqual({ matchId: 'm1', mapId: 'europe', community: KEY_A });
    expect(parseState(serializeState(state))).toEqual(state);
  });
});
