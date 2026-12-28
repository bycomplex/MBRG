// The embeds of the announcements (spec 017 FR-472, FR-473). Pure: each takes only the data of its own event, so no embed can carry a
// future round, a wrong guess or a guess count (NFR-92). Titles, field names and sentences come from the strings module (FR-484).
import type { Lang } from './language';
import type { EmbedSpec } from './model';
import type { Winners } from './results';
import { mentionOf } from './results';
import { fill, stringsFor } from './strings';

/** One color per message type: round opened, victim revealed, round applied, scored phase, match finished, match halted. */
export const EMBED_COLORS = Object.freeze({ opened: 0x3498db, victim: 0xe67e22, applied: 0xe74c3c, scored: 0x2ecc71, finished: 0xf1c40f, halted: 0x95a5a6 });

const bold = (name: string): string => `**${name}**`;

export const openedEmbed = (round: number, lang: Lang): EmbedSpec => {
  const s = stringsFor(lang);
  return { color: EMBED_COLORS.opened, title: fill(s.embedOpenedTitle, { round }), description: s.embedOpenedText, fields: [] };
};

export const victimEmbed = (round: number, victim: string, lang: Lang): EmbedSpec => {
  const s = stringsFor(lang);
  return {
    color: EMBED_COLORS.victim,
    title: fill(s.embedVictimTitle, { round }),
    description: s.embedVictimText,
    fields: [{ name: s.fieldVictim, value: bold(victim) }],
  };
};

export const forcedEmbed = (round: number, victim: string, absorber: string | undefined, lang: Lang): EmbedSpec => {
  const s = stringsFor(lang);
  return {
    color: EMBED_COLORS.victim,
    title: fill(s.embedForcedTitle, { round }),
    description: s.embedForcedText,
    fields: [{ name: s.fieldVictim, value: bold(victim) }, ...(absorber === undefined ? [] : [{ name: s.fieldAbsorber, value: bold(absorber) }])],
  };
};

export const appliedEmbed = (round: number, victim: string, absorber: string, left: number | undefined, lang: Lang): EmbedSpec => {
  const s = stringsFor(lang);
  return {
    color: EMBED_COLORS.applied,
    title: fill(s.embedAppliedTitle, { round }),
    fields: [
      { name: s.fieldVictim, value: bold(victim) },
      { name: s.fieldAbsorber, value: bold(absorber) },
      ...(left === undefined ? [] : [{ name: s.fieldLeft, value: left === 1 ? s.leftOne : fill(s.leftMany, { n: left }) }]),
    ],
  };
};

/** Who guessed right: the mentions (at most 10 then "and N more" in the text, already cut by `summarizeWinners`), or that nobody did. */
export function scoredEmbed(round: number, phase: 1 | 2, winners: Winners, lang: Lang): EmbedSpec {
  const s = stringsFor(lang);
  const list = winners.userIds.map(mentionOf).join(', ');
  const none = phase === 1 ? s.winnersNoneVictim : s.winnersNoneAbsorber;
  const value = winners.userIds.length === 0 ? none : winners.more > 0 ? fill(s.winnersMore, { list, n: winners.more }) : list;
  return {
    color: EMBED_COLORS.scored,
    title: fill(phase === 1 ? s.embedScoredVictimTitle : s.embedScoredAbsorberTitle, { round }),
    fields: [{ name: s.fieldRight, value }],
  };
}

export const finishedEmbed = (winner: string, lang: Lang): EmbedSpec => {
  const s = stringsFor(lang);
  return { color: EMBED_COLORS.finished, title: s.embedFinishedTitle, fields: [{ name: s.fieldWinner, value: bold(winner) }] };
};

export const haltedEmbed = (round: number, lang: Lang): EmbedSpec => {
  const s = stringsFor(lang);
  return { color: EMBED_COLORS.halted, title: s.embedHaltedTitle, description: fill(s.embedHaltedText, { round }), fields: [] };
};
