import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLang, resolveLanguage } from '../src/core/language';
import { ENGLISH, SPANISH, STRINGS, currentLanguage, rankText, setLanguage, type StringKey } from '../src/core/strings';
import { changeLanguage, hasUnsavedImportWork, initLanguage, LANGUAGE_STORAGE_KEY, pageLanguage } from '../src/ui/language';
import { syncLiveAddress } from '../src/ui/live-url';
import { setImportWorkDirty } from '../src/ui/import-work';
import { withWorkerLanguage } from '../src/ui/import-worker';
import { formatBytes, formatLonRange } from '../src/core/import-form-model';
import { profileViewOf } from '../src/core/profile-view';
import indexHtml from '../index.html?raw';
import clientHtml from '../client.html?raw';
import creditsHtml from '../public/credits.html?raw';
import langInit from '../public/lang-init.js?raw';

// Language logic (web + viewer): catalogues stay in sync, order of choice, storage tolerance, stored choice and capture URL.
const SPANISH_WORDS =
  /\b(?:el|la|los|las|del|que|para|con|sin|una|ronda|partida|facci\u00f3n|facciones|territorio|territorios|jugador|jugadores|archivo|mapa|mapas|guardar|crear|volver|entrar|cancelar|m\u00e1s|a\u00f1adir|elegir|buscar|quitar|cerrar|abrir|cargar|listo|lista|todav\u00eda|tambi\u00e9n|desde|hasta|cuando|donde)\b/i;
const ACCENTED = /[\u00e1\u00e9\u00ed\u00f3\u00fa\u00fc\u00f1\u00bf\u00a1\u00c1\u00c9\u00cd\u00d3\u00da\u00d1\u00dc]/;
const BRITISH = /\b(?:licence|licences|cancelled|colour|centre|behaviour|labelled|metre|catalogue|catalogues)\b/i;
const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

afterEach(() => {
  vi.unstubAllGlobals();
  setLanguage('es');
  setImportWorkDirty(false);
});

describe('UI catalogues (Spanish and English)', () => {
  it('have the same keys and the same placeholders in every key', () => {
    const esKeys = (Object.keys(SPANISH) as StringKey[]).sort();
    const enKeys = (Object.keys(ENGLISH) as StringKey[]).sort();
    expect(enKeys).toStrictEqual(esKeys);
    expect(esKeys.length).toBeGreaterThan(900);
    for (const key of esKeys) {
      expect(typeof ENGLISH[key], key).toBe('string');
      expect(ENGLISH[key]!.trim().length, key).toBeGreaterThan(0);
      expect(placeholders(ENGLISH[key]!), key).toStrictEqual(placeholders(SPANISH[key]));
    }
  });

  it('leave no Spanish in the English catalogue', () => {
    for (const [key, text] of Object.entries(ENGLISH)) {
      expect(ACCENTED.test(text), `${key}: ${text}`).toBe(false);
      expect(SPANISH_WORDS.test(text), `${key}: ${text}`).toBe(false);
      expect(BRITISH.test(text), `${key}: ${text}`).toBe(false);
    }
    expect(SPANISH_WORDS.test('La ronda acaba')).toBe(true);
    expect(ACCENTED.test('A\u00f1adir')).toBe(true);
    expect(ENGLISH.accountSignIn).toBe('Sign in with Discord');
    expect(ENGLISH.landingTabJoin).toBe('Join match');
    expect(ENGLISH.landingTabCreate).toBe('Create match');
    expect(ENGLISH.libOwnFileBtn).toBe('Upload my own file');
    expect(ENGLISH.hudMinimapToggle).toBe('Reset');
  });

  it('setLanguage swaps the live STRINGS catalogue and rankText follows it', () => {
    setLanguage('en');
    expect(currentLanguage()).toBe('en');
    expect(STRINGS).toBe(ENGLISH);
    expect(STRINGS.accountSignOut).toBe('Sign out');
    expect(rankText(1)).toBe('1st');
    expect([rankText(2), rankText(3), rankText(4), rankText(11), rankText(12), rankText(13), rankText(21), rankText(101)]).toStrictEqual([
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '101st',
    ]);
    setLanguage('es');
    expect(currentLanguage()).toBe('es');
    expect(STRINGS).toBe(SPANISH);
    expect(STRINGS.accountSignOut).toBe('Cerrar sesi\u00f3n');
    expect(rankText(1)).toBe('1.\u00ba');
  });
});

describe('language choice order', () => {
  it('valid ?lang wins over saved choice and browser', () => {
    expect(resolveLanguage({ param: 'en', saved: 'es', browser: ['es-ES'] })).toBe('en');
    expect(resolveLanguage({ param: 'es', saved: 'en', browser: ['en-US'] })).toBe('es');
    expect(isLang('en')).toBe(true);
    expect(isLang('es')).toBe(true);
    expect(isLang('ES')).toBe(false);
    expect(isLang('fr')).toBe(false);
  });

  it('invalid or missing ?lang lets the saved choice win, then only the first browser language starting with es', () => {
    expect(resolveLanguage({ param: 'fr', saved: 'es', browser: ['en-US'] })).toBe('es');
    expect(resolveLanguage({ param: '', saved: 'fr', browser: ['es-MX', 'en-US'] })).toBe('es');
    expect(resolveLanguage({ saved: null, browser: ['en-US', 'es-ES'] })).toBe('en');
    expect(resolveLanguage({ browser: ['fr-FR'] })).toBe('en');
    expect(resolveLanguage({ browser: 'ES-ar' })).toBe('es');
    expect(resolveLanguage({ browser: [] })).toBe('en');
    expect(resolveLanguage({})).toBe('en');
  });

  it('reads storage tolerantly and ignores invalid saved values', () => {
    const storage = (value: string | null): Pick<Storage, 'getItem'> => ({ getItem: () => value });
    const throwing = (): Pick<Storage, 'getItem'> => ({
      getItem: () => {
        throw new Error('blocked');
      },
    });
    const read = (saved: string | null, search = '', lang = 'en-US') =>
      pageLanguage({ search, storage: storage(saved) as Storage, languages: [lang] });
    expect(read('es')).toBe('es');
    expect(read('fr')).toBe('en');
    expect(read(null, '?lang=es')).toBe('es');
    expect(read('en', '?lang=es')).toBe('es');
    expect(read('fr', '?lang=xx', 'es-AR')).toBe('es');
    expect(read('es', '?lang=en', 'es-AR')).toBe('en');
    expect(pageLanguage({ search: '', storage: throwing() as Storage, languages: ['es-ES'] })).toBe('es');
    expect(pageLanguage({ search: '?lang=en', storage: undefined, languages: ['es-ES'] })).toBe('en');
  });

  it('initLanguage applies the choice to the document and never writes storage', () => {
    const setItem = vi.fn();
    const getItem = vi.fn(() => null);
    vi.stubGlobal('window', {
      location: { search: '?lang=es' },
      localStorage: { getItem, setItem },
    });
    vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
    vi.stubGlobal('document', { documentElement: { lang: '' } });
    expect(initLanguage()).toBe('es');
    expect(currentLanguage()).toBe('es');
    expect((document as unknown as { documentElement: { lang: string } }).documentElement.lang).toBe('es');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('changeLanguage saves the choice, removes lang from the URL and reloads; blocked storage still reloads', () => {
    const replaceState = vi.fn();
    const reload = vi.fn();
    const setItem = vi.fn();
    vi.stubGlobal('window', {
      location: { href: 'https://factionfall.example/?match=AbCdEfGh01234567&lang=es#x', search: '', reload },
      history: { replaceState },
      localStorage: { setItem },
    });
    changeLanguage('en');
    expect(setItem).toHaveBeenCalledWith(LANGUAGE_STORAGE_KEY, 'en');
    expect(replaceState).toHaveBeenCalledWith(null, '', 'https://factionfall.example/?match=AbCdEfGh01234567#x');
    expect(reload).toHaveBeenCalledTimes(1);

    const blockedSet = vi.fn(() => {
      throw new Error('blocked');
    });
    const blockedReplace = vi.fn();
    const reloadBlocked = vi.fn();
    vi.stubGlobal('window', {
      location: { href: 'https://factionfall.example/?lang=en', search: '', reload: reloadBlocked },
      history: { replaceState: blockedReplace },
      localStorage: { setItem: blockedSet },
    });
    changeLanguage('es');
    expect(blockedSet).toHaveBeenCalled();
    expect(blockedReplace).toHaveBeenCalledWith(null, '', 'https://factionfall.example/?lang=es');
    expect(reloadBlocked).toHaveBeenCalledTimes(1);
  });

  it('syncLiveAddress preserves a valid lang parameter when updating the live match URL', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('location', { search: '?match=AbCdEfGh01234567&lang=es' });
    syncLiveAddress('AbCdEfGh01234567', 2, { x: 0, y: 0, scale: 1 }, { replaceState }, false);
    expect(replaceState).toHaveBeenCalledWith(null, '', expect.stringContaining('&lang=es'));
  });
});

describe('selector helpers and unsaved import work', () => {
  it('reports unsaved import work through the language module', () => {
    expect(hasUnsavedImportWork()).toBe(false);
    setImportWorkDirty(true);
    expect(hasUnsavedImportWork()).toBe(true);
    setImportWorkDirty(false);
    expect(hasUnsavedImportWork()).toBe(false);
  });

  it('number, date and rank formats follow the active language', () => {
    const extent = { west: -18.2, east: 4.3, south: 27.6, north: 43.8 };
    setLanguage('en');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatLonRange(extent)).toBe('18.2\u00b0 W to 4.3\u00b0 E');
    const reply = {
      discordId: '123456789012345678',
      name: 'Elena',
      createdAt: Date.UTC(2026, 2, 15, 10, 0, 0),
      stats: { matchesPlayed: 2, correctPredictions: 7, scoredPredictions: 10, bestRank: 1, wins: 1, totalPoints: 25 },
      recentMatches: [],
    };
    const view = profileViewOf(reply);
    expect(view.memberSince).toBe('Member since Mar 15, 2026');
    expect(view.cards[2].value).toBe('1st');
    expect(view.cards[3].sub).toBe('12.5 / match');
    setLanguage('es');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5,0 MB');
    const spanish = profileViewOf(reply);
    expect(spanish.memberSince).toBe('Miembro desde 15 mar 2026');
    expect(spanish.cards[2].value).toBe('1.\u00ba');
    expect(spanish.cards[3].sub).toBe('12,5 / partida');
  });

  it('passes the active language to the import worker with every request', () => {
    setLanguage('en');
    const request = withWorkerLanguage({ job: 'inspect', file: new Blob(['x']), name: 'a.geojson' });
    expect('lang' in request && request.lang).toBe('en');
    setLanguage('es');
    const again = withWorkerLanguage({ job: 'inspect', file: new Blob(['x']), name: 'a.geojson' });
    expect('lang' in again && again.lang).toBe('es');
  });
});

describe('static pages and early language script', () => {
  it('lang-init applies the order, needs no storage writes and picks the matching title', () => {
    const run = (search: string, saved: string | null, languages: string[]): { lang: string; title: string; writes: number } => {
      let writes = 0;
      const root = {
        lang: '',
        getAttribute: (name: string) => (name === 'data-title-es' ? 'Cr\u00e9ditos' : name === 'data-title-en' ? 'Flag credits' : null),
      };
      vi.stubGlobal('window', {
        location: { search },
        localStorage: {
          getItem: () => saved,
          setItem: () => {
            writes += 1;
          },
        },
      });
      vi.stubGlobal('navigator', { languages });
      vi.stubGlobal('document', { documentElement: root, title: '' });
      new Function(langInit)();
      return { lang: root.lang, title: (document as unknown as { title: string }).title, writes };
    };
    expect(run('?lang=es', 'en', ['en-US'])).toStrictEqual({ lang: 'es', title: 'Cr\u00e9ditos', writes: 0 });
    expect(run('', 'es', ['en-US'])).toStrictEqual({ lang: 'es', title: 'Cr\u00e9ditos', writes: 0 });
    expect(run('', null, ['es-MX', 'en-US']).lang).toBe('es');
    expect(run('', null, ['en-US', 'es-ES'])).toStrictEqual({ lang: 'en', title: 'Flag credits', writes: 0 });
    expect(run('', 'fr', ['fr-FR']).lang).toBe('en');
  });

  it('index, client and credits load the early script and credits carries both languages', () => {
    expect(indexHtml).toContain('src="/lang-init.js"');
    expect(clientHtml).toContain('src="/lang-init.js"');
    expect(creditsHtml).toContain('src="/lang-init.js"');
    expect(creditsHtml).toContain('Flag credits');
    expect(creditsHtml).toContain('Cr\u00e9ditos de banderas');
    expect(creditsHtml).toContain('data-title-en="Flag credits');
    expect(langInit).toContain('mbrg:lang');
    expect(langInit).toContain("'es'");
    expect(langInit).toContain("'en'");
  });
});
