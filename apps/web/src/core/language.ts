// Pure language choice (NFR-28): URL parameter, saved choice, first browser language. No DOM or storage here.
import type { Lang } from './strings';

export interface LanguageInput {
  /** Raw `?lang` parameter value, if any. */
  readonly param?: string | null;
  /** Value read from storage, if any. */
  readonly saved?: string | null;
  /** Browser language preferences, most preferred first. */
  readonly browser?: readonly string[] | string | null;
}

/** A valid language code is exactly `en` or `es`. */
export const isLang = (value: string | null | undefined): value is Lang => value === 'en' || value === 'es';

/** Valid `?lang` wins, then a saved valid choice, then the first browser language (Spanish only when it starts with `es`), else English. */
export function resolveLanguage(input: LanguageInput): Lang {
  if (isLang(input.param)) return input.param;
  if (isLang(input.saved)) return input.saved;
  const browser = input.browser;
  const first = Array.isArray(browser) ? browser[0] : browser;
  const tag = typeof first === 'string' ? first.trim().toLowerCase() : '';
  return tag.startsWith('es') ? 'es' : 'en';
}
