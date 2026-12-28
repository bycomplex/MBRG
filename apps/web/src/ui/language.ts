// Browser side of the UI language: reads and saves the choice, reloads on change, and reports unsaved import work.
// The selector (built separately) calls `changeLanguage` after asking with `hasUnsavedImportWork` when needed.
import { isLang, resolveLanguage } from '../core/language';
import { currentLanguage, setLanguage, type Lang } from '../core/strings';
import { hasUnsavedImportWork } from './import-work';

export { currentLanguage, hasUnsavedImportWork };
export type { Lang };

/** Storage key of the saved language choice. */
export const LANGUAGE_STORAGE_KEY = 'mbrg:lang';

/** The localStorage if the browser allows touching it; storage can be blocked or throw. */
function safeStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

function readSaved(storage: Storage | undefined): string | null {
  if (storage === undefined) return null;
  try {
    const value = storage.getItem(LANGUAGE_STORAGE_KEY);
    return isLang(value) ? value : null;
  } catch {
    return null;
  }
}

function saveChoice(lang: Lang, storage: Storage | undefined): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(LANGUAGE_STORAGE_KEY, lang);
    return true;
  } catch {
    return false;
  }
}

export interface PageLanguageInput {
  readonly search: string;
  readonly storage: Storage | undefined;
  readonly languages: readonly string[];
  readonly language?: string;
}

/** Resolves the page language from the address, saved storage and browser languages; never saves anything. */
export function pageLanguage(input: PageLanguageInput): Lang {
  let param: string | null = null;
  try {
    param = new URLSearchParams(input.search).get('lang');
  } catch {
    param = null;
  }
  const browser = input.languages.length > 0 ? input.languages : input.language !== undefined ? [input.language] : [];
  return resolveLanguage({ param, saved: readSaved(input.storage), browser });
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  const languages = navigator.languages;
  if (languages !== undefined && languages.length > 0) return languages;
  return navigator.language === undefined ? [] : [navigator.language];
}

/** Resolves and applies the page language once at startup; keeps the saved choice untouched even with `?lang`. */
export function initLanguage(): Lang {
  const storage = safeStorage();
  const lang = pageLanguage({
    search: typeof window === 'undefined' ? '' : window.location.search,
    storage,
    languages: browserLanguages(),
  });
  setLanguage(lang);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  return lang;
}

/** Saves the chosen language, removes `?lang` (or keeps `?lang=<chosen>` if storage is blocked) and reloads the page. */
export function changeLanguage(lang: Lang): void {
  if (!isLang(lang)) return;
  const saved = saveChoice(lang, safeStorage());
  if (typeof window === 'undefined') return;
  const next = new URL(window.location.href);
  if (saved) next.searchParams.delete('lang');
  else next.searchParams.set('lang', lang);
  window.history.replaceState(null, '', next.toString());
  window.location.reload();
}
