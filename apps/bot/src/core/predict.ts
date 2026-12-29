// The prediction flow without Discord (spec 012 FR-454, FR-455, NFR-88): which phase is open and who the candidates are, what a
// member is offered, how typed text resolves, and the plain sentence of each refusal. Pure; the candidates come from the public
// data of the match only (the state at N, or the revealed victim's candidates).
import type { ErrorReply, PublicMatch } from '@mbrg/protocol';
import { findId, pickId } from './custom-ids';
import type { Lang } from './language';
import { DISCORD, clip } from './limits';
import type { PhaseKind, Reply, SelectMenu } from './model';
import type { NameBook } from './names';
import { fill, stringsFor } from './strings';
import type { StringKey } from './strings';
import { closestCandidates, exactCandidates, matchCandidates, sortedCandidates } from './text';
import type { Named } from './text';

type Catalogue = Readonly<Record<StringKey, string>>;

export type ClosedReason = 'not-started' | 'closed' | 'finished' | 'halted' | 'forced' | 'expired';

export type OpenPhase =
  | { readonly open: true; readonly kind: PhaseKind; readonly round: number; readonly candidates: readonly number[] }
  | { readonly open: false; readonly reason: ClosedReason };

/** The factions living now: those that own a territory in the public state, ascending. */
const livingOf = (match: PublicMatch): number[] => [...new Set(match.state.owners.map(([, faction]) => faction))].sort((a, b) => a - b);

/** The phase a member can predict in now, from the public data of the match (stage, state, revealed victim). */
export function openPhaseOf(match: PublicMatch): OpenPhase {
  const round = match.appliedRounds + 1;
  switch (match.stage) {
    case 'phase-1':
      return { open: true, kind: 'victim', round, candidates: livingOf(match) };
    case 'phase-2':
      if (match.victim === undefined) return { open: false, reason: 'closed' };
      return match.victim.forced === true || match.victim.candidates.length < 2
        ? { open: false, reason: 'forced' }
        : { open: true, kind: 'absorber', round, candidates: match.victim.candidates };
    case 'lobby':
      return { open: false, reason: 'not-started' };
    case 'finished':
      return { open: false, reason: 'finished' };
    case 'halted':
      return { open: false, reason: 'halted' };
    case 'expired':
      return { open: false, reason: 'expired' };
    default:
      return { open: false, reason: 'closed' };
  }
}

const reasonsOf = (s: Catalogue): Readonly<Record<ClosedReason, string>> => ({
  'not-started': s.notStarted,
  closed: s.phaseClosed,
  finished: s.errFinished,
  halted: s.errHalted,
  forced: s.errForced,
  expired: s.expired,
});

export const closedSentence = (reason: ClosedReason, lang: Lang): string => reasonsOf(stringsFor(lang))[reason];

/** The sentence of a server refusal (FR-455): the closed phase gets the server's reason, the others a plain sentence. */
export function errorSentence(error: ErrorReply, lang: Lang): string {
  const s = stringsFor(lang);
  switch (error.kind) {
    case 'prediction-closed':
      return s.errClosed;
    case 'forced-absorber':
      return s.errForced;
    case 'rate-limited':
      return fill(s.errRate, { n: error.retryAfter ?? 1 });
    case 'match-finished':
      return s.errFinished;
    case 'match-halted':
      return s.errHalted;
    case 'invalid-choice':
      return s.errChoice;
    case 'unknown-match':
      return s.errUnknownMatch;
    case 'unavailable':
      return s.serverDown;
    default:
      return s.errOther;
  }
}

const phaseSentence = (kind: PhaseKind, s: Catalogue): string => (kind === 'victim' ? s.pickVictim : s.pickAbsorber);

const optionsOf = (candidates: readonly Named[]) => candidates.map((c) => ({ label: clip(c.name, DISCORD.labelChars), value: String(c.id) }));

/** The menus of one big phase (spec 041 FR-745): alphabetical runs of equal size to within one, five menus per private message. */
function menusFor(open: Extract<OpenPhase, { open: true }>, names: NameBook, lang: Lang): Reply {
  const s = stringsFor(lang);
  const sorted = sortedCandidates(names.named(open.candidates));
  const count = Math.ceil(sorted.length / DISCORD.optionsPerMenu);
  const base = Math.floor(sorted.length / count);
  const longer = sorted.length % count;
  const menus: SelectMenu[] = [];
  let at = 0;
  for (let g = 0; g < count; g += 1) {
    const options = optionsOf(sorted.slice(at, at + base + (g < longer ? 1 : 0)));
    at += options.length;
    const from = options[0]?.label ?? '';
    const to = options[options.length - 1]?.label ?? '';
    menus.push({ customId: pickId(open.kind, open.round, g + 1), placeholder: clip(fill(s.pickRange, { from, to }), DISCORD.placeholderChars), options });
  }
  const messages: { text: string; menus: SelectMenu[] }[] = [];
  for (let i = 0; i < menus.length; i += DISCORD.menusPerMessage) {
    messages.push({ text: i === 0 ? `${phaseSentence(open.kind, s)} ${s.typeHint}` : s.pickMore, menus: menus.slice(i, i + DISCORD.menusPerMessage) });
  }
  return { type: 'menus', messages };
}

/**
 * What a member is offered: a select menu for 25 candidates or fewer, up to 250 as menus in alphabetical runs, the text window beyond
 * (FR-454, spec 041 FR-745, FR-747, FR-752).
 */
export function offerFor(open: Extract<OpenPhase, { open: true }>, names: NameBook, lang: Lang): Reply {
  const s = stringsFor(lang);
  if (open.candidates.length <= DISCORD.optionsPerMenu) {
    return {
      type: 'select',
      text: phaseSentence(open.kind, s),
      customId: pickId(open.kind, open.round),
      placeholder: s.pickPlaceholder,
      options: optionsOf(sortedCandidates(names.named(open.candidates))),
    };
  }
  if (open.candidates.length <= DISCORD.menuCandidates) return menusFor(open, names, lang);
  return { type: 'modal', customId: findId(open.kind, open.round), title: s.findTitle, label: s.findLabel };
}

export type Resolution =
  | { readonly type: 'none'; readonly reply: Reply }
  | { readonly type: 'one'; readonly faction: number }
  | { readonly type: 'many'; readonly reply: Reply };

/**
 * Typed text against the candidates: a single exact name in either language is chosen at once and wins over partial matches; several exact
 * matches are offered as a menu, never silently picked between. Without an exact match, a single partial match is chosen at once, several are
 * offered as a select menu of at most 25 (FR-454), and none gives the 25 closest names as a menu (spec 041 FR-748); both end with the
 * pointer to the command with autocomplete (FR-750). An exact number naming a candidate is that candidate (the autocomplete value).
 */
export function resolveText(open: Extract<OpenPhase, { open: true }>, names: NameBook, text: string, lang: Lang): Resolution {
  const s = stringsFor(lang);
  const trimmed = text.trim();
  if (/^[0-9]{1,16}$/.test(trimmed) && open.candidates.includes(Number(trimmed))) return { type: 'one', faction: Number(trimmed) };
  const candidates = names.named(open.candidates);
  const exact = exactCandidates(text, candidates);
  if (exact.length === 1) return { type: 'one', faction: exact[0]!.id };
  const found = exact.length > 1 ? exact : matchCandidates(text, candidates);
  const only = found[0];
  if (exact.length <= 1 && only !== undefined && found.length === 1) return { type: 'one', faction: only.id };
  const shown =
    exact.length > 1 || only !== undefined
      ? found.slice(0, DISCORD.optionsPerMenu)
      : closestCandidates(text, candidates);
  if (shown.length === 0) return { type: 'none', reply: { type: 'text', text: fill(s.findNone, { text: clip(text, 40) }) } };
  const sentence = fill(only === undefined ? s.findNear : s.findPick, { text: clip(text, 40) });
  return {
    type: 'many',
    reply: { type: 'select', text: `${sentence} ${s.typeHint}`, customId: pickId(open.kind, open.round), placeholder: s.pickPlaceholder, options: optionsOf(shown) },
  };
}

/**
 * The autocomplete suggestions: up to 25 candidates filtered by the typed text, in the reader's language and matching either language.
 * Exact matches in either language come first, then the other matches; one choice per faction, capped at 25.
 */
export function suggestionsFor(candidates: readonly number[], names: NameBook, text: string): Reply {
  const all = names.named(candidates);
  const exact = exactCandidates(text, all);
  const taken = new Set(exact.map((c) => c.id));
  const rest = matchCandidates(text, all, exact.length + DISCORD.optionsPerMenu).filter((c) => !taken.has(c.id));
  const found = [...exact, ...rest].slice(0, DISCORD.optionsPerMenu);
  return { type: 'suggest', choices: found.map((c) => ({ name: clip(c.name, DISCORD.labelChars), value: String(c.id) })) };
}

/** The "Chosen: X" answer, only to the member. */
export const chosenText = (names: NameBook, faction: number, lang: Lang): string => fill(stringsFor(lang).chosen, { name: names.nameOf(faction) });
