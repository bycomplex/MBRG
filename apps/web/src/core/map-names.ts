// Pure presentation localization for English map names (PR #164 follow-up).
// Reuses `@mbrg/shared`'s `withEnglishNames`, `factionNamesIn` and `namesIn` without inventing another fallback rule.
// In Spanish the original presentation object is returned untouched.
import { factionNamesIn, namesIn, withEnglishNames, type NameLanguage, type PresentationData } from '@mbrg/shared';

/** Time limit for loading an optional built-in `names-en.json` file before falling back to original names. */
export const MAP_NAMES_TIMEOUT_MS = 2500;

/**
 * Returns presentation data whose `name` and `shortName` fields hold the display text for `language`.
 * In Spanish returns `presentation` unchanged (same object reference).
 * In English applies `factionNamesIn` (dropping invalid/duplicate English names and short labels) and `namesIn` per territory.
 */
export function localizePresentation(presentation: PresentationData, language: NameLanguage): PresentationData {
  if (language === 'es') return presentation;
  const factionDisplays = factionNamesIn(presentation.factions, 'en');
  const factions = presentation.factions.map((faction, i) => {
    const display = factionDisplays[i]!;
    if (display.name === faction.name && display.shortName === faction.shortName) return faction;
    const out = { ...faction, name: display.name };
    if (display.shortName === undefined) delete out.shortName;
    else out.shortName = display.shortName;
    return out;
  });
  const territories = presentation.territories.map((territory) => {
    const display = namesIn(territory, 'en');
    return display.name === territory.name ? territory : { ...territory, name: display.name };
  });
  return { ...presentation, factions, territories };
}

/**
 * Merges an optional built-in `names-en.json` file (only when `language === 'en'`) and returns localized presentation data.
 * In Spanish returns `presentation` unchanged (same object reference).
 */
export function presentationIn(
  presentation: PresentationData,
  language: NameLanguage,
  englishFile?: unknown,
): PresentationData {
  if (language === 'es') return presentation;
  const merged = englishFile === undefined ? presentation : withEnglishNames(presentation, englishFile);
  return localizePresentation(merged, 'en');
}
