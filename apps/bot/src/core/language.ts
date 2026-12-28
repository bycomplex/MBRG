// The bot's two languages (NFR-28): English and Spanish. Pure: no global current language, callers pass the language of each
// message (the server's language for public posts, the member's Discord locale for private replies).

export type Lang = 'en' | 'es';

/** English until a server chooses Spanish; anything unknown or broken means English. */
export const DEFAULT_LANG: Lang = 'en';

export const isLang = (value: unknown): value is Lang => value === 'en' || value === 'es';

/** A stored or typed value as a language: unknown, missing or broken values mean English. */
export const parseLang = (value: unknown): Lang => (isLang(value) ? value : DEFAULT_LANG);

/** A Discord interaction locale: anything starting with `es` is Spanish, everything else English. */
export function langOfLocale(locale: string | null | undefined): Lang {
  if (typeof locale !== 'string') return DEFAULT_LANG;
  return locale.trim().toLowerCase().startsWith('es') ? 'es' : DEFAULT_LANG;
}
