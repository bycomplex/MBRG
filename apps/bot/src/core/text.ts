// Candidate text matching (spec 012 FR-454). Pure: no locale, no clock, no chance.
import { DISCORD } from './limits';

export interface Named {
  readonly id: number;
  /** The name shown in the reader's language. */
  readonly name: string;
  /** Other names the candidate is known by (the other language): matched, never shown. */
  readonly alt?: readonly string[];
}

/** Lower case, accents removed, spaces collapsed: "  EspAna " and "espana" are the same text. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/** Display order: case and accents ignored, equal names by number. */
const byDisplay = (a: Named, b: Named): number => {
  const an = normalizeText(a.name);
  const bn = normalizeText(b.name);
  return an < bn ? -1 : an > bn ? 1 : a.id - b.id;
};

/**
 * The candidates whose name in either language contains the typed text (case and accents ignored), prefix matches first, then the others,
 * each group in the reader's language order (equal names by number); at most `max` (Discord shows 25). One entry per faction. An empty
 * text matches everything (the first `max`).
 */
export function matchCandidates(text: string, candidates: readonly Named[], max: number = DISCORD.optionsPerMenu): Named[] {
  const query = normalizeText(text);
  const prefix: Named[] = [];
  const inner: Named[] = [];
  for (const candidate of candidates) {
    const names = namesOf(candidate);
    const at = names.map((name) => name.indexOf(query));
    if (at.some((i) => i === 0)) prefix.push(candidate);
    else if (at.some((i) => i > 0)) inner.push(candidate);
  }
  return [...prefix.sort(byDisplay), ...inner.sort(byDisplay)].slice(0, max);
}

/** The names a candidate is matched against and ranked by: the shown one and its other language. */
const namesOf = (candidate: Named): readonly string[] => {
  const shown = normalizeText(candidate.name);
  const others = (candidate.alt ?? []).map(normalizeText).filter((name) => name !== shown);
  return others.length === 0 ? [shown] : [shown, ...others];
};

/** The candidates whose name in either language is exactly the typed text (case and accents ignored), in display order, once each. */
export function exactCandidates(text: string, candidates: readonly Named[]): Named[] {
  const query = normalizeText(text);
  if (query === '') return [];
  return candidates.filter((candidate) => namesOf(candidate).includes(query)).sort(byDisplay);
}

/** The candidates in alphabetical order (accents and case ignored, no locale), equal names by number (spec 041 FR-745). */
export function sortedCandidates(candidates: readonly Named[]): Named[] {
  return candidates
    .map((c) => ({ c, key: normalizeText(c.name) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.c.id - b.c.id))
    .map((x) => x.c);
}

/** Edit distance between two texts: insert, delete, replace and swap of two neighbours each cost one. */
function distance(a: string, b: string): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

/**
 * The `max` candidates closest to the typed text (spec 041 FR-748): the distance of the text to the whole name or to the start of the
 * name as long as the text, in either language; the smaller one. Ties in alphabetical order of the shown name, then by number. Never
 * empty for a non-empty list.
 */
export function closestCandidates(text: string, candidates: readonly Named[], max: number = DISCORD.optionsPerMenu): Named[] {
  const query = normalizeText(text);
  return candidates
    .map((c) => {
      const shown = normalizeText(c.name);
      const score =
        query === ''
          ? 0
          : Math.min(...namesOf(c).map((name) => Math.min(distance(query, name), distance(query, name.slice(0, query.length)))));
      return { c, name: shown, score };
    })
    .sort((a, b) => a.score - b.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.c.id - b.c.id))
    .slice(0, max)
    .map((x) => x.c);
}
