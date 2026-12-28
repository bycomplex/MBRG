// The texts of the live panel (FR-305, NFR-56). Pure: every sentence comes from STRINGS (the strings module); the
// instants are parameters, so the same input always gives the same text.
import type { HaltReason, PublicSchedule, Stage, Timing } from '@mbrg/protocol';
import { STRINGS, fillTemplate } from './strings';

/** The error kinds of the live scene: English identifiers shown inside Spanish messages (NFR-28). */
export type LiveErrorKind = 'unknown-match' | 'digest-mismatch' | 'insecure-origin' | 'both' | 'need-match' | 'bad-match' | 'failure';

function stageTextOf(stage: Stage): string {
  switch (stage) {
    case 'phase-1':
      return STRINGS.liveStagePhase1;
    case 'phase-2':
      return STRINGS.liveStagePhase2;
    case 'locked':
      return STRINGS.liveStageLocked;
    case 'finished':
      return STRINGS.liveStageFinished;
    case 'halted':
      return STRINGS.liveStageHalted;
    case 'lobby':
      return STRINGS.liveStageLobby;
    case 'expired':
      return STRINGS.liveStageExpired;
  }
}
function haltTextOf(reason: HaltReason): string {
  switch (reason) {
    case 'map-changed':
      return STRINGS.liveHaltMapChanged;
    case 'isolated-faction':
      return STRINGS.liveHaltIsolatedFaction;
    case 'victim-mismatch':
      return STRINGS.liveHaltVictimMismatch;
  }
}
function errorTextOf(kind: LiveErrorKind): string {
  switch (kind) {
    case 'unknown-match':
      return STRINGS.liveErrorUnknownMatch;
    case 'digest-mismatch':
      return STRINGS.liveErrorDigestMismatch;
    case 'insecure-origin':
      return STRINGS.liveErrorInsecureOrigin;
    case 'both':
      return STRINGS.liveErrorBoth;
    case 'need-match':
      return STRINGS.liveErrorNeedMatch;
    case 'bad-match':
      return STRINGS.liveErrorBadMatch;
    case 'failure':
      return STRINGS.liveErrorFailure;
  }
}

/** The title of the live scene. */
export const liveTitle = (): string => STRINGS.liveTitle;

/** "Ronda N" for a round, and "Ronda N de T" only once the match is finished: the total is not told before (FR-442). */
export const roundLine = (round: number, total: number, finished: boolean): string =>
  finished ? fillTemplate(STRINGS.roundStatus, { round, total }) : fillTemplate(STRINGS.roundNow, { round });

/** The text of a stage (five texts). */
export const stageText = (stage: Stage): string => stageTextOf(stage);

/** The halted notice of a halt reason. */
export const haltText = (reason: HaltReason): string => haltTextOf(reason);

/** The message of an error that ends the scene. */
export const errorText = (kind: LiveErrorKind): string => errorTextOf(kind);

/**
 * The schedule the countdown reads: after the victim reveal the anchors C2 and A of the victim (a forced round shortens phase 2 to
 * min(L1, F)) win over an older schedule event, so the timer never runs to a stale C2.
 */
export function scheduleOf(
  stage: Stage,
  schedule: PublicSchedule | undefined,
  victim: { readonly c2: number | null; readonly a: number | null } | undefined,
): PublicSchedule | undefined {
  if (schedule === undefined || victim === undefined || (stage !== 'phase-2' && stage !== 'locked')) return schedule;
  return { ...schedule, c2: victim.c2 ?? schedule.c2, a: victim.a ?? schedule.a };
}

/** The instant the countdown of a running stage runs to: C1 in `phase-1`, C2 in `phase-2`, A in `locked` (FR-305). */
export function nextAnchor(stage: Stage, schedule: PublicSchedule | undefined): number | undefined {
  if (schedule === undefined) return undefined;
  if (stage === 'phase-1') return schedule.c1;
  if (stage === 'phase-2') return schedule.c2;
  return stage === 'locked' ? schedule.a : undefined;
}

/** `M:SS` below one hour, `H:MM:SS` from one hour; whole seconds rounded up, never negative. */
export function formatCountdown(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * The countdown line to the next scheduled step, from the reported-time estimate (FR-302, FR-305): none with timing
 * `manual`, none without a schedule or outside the running stages; never negative.
 */
export function countdownText(stage: Stage, timing: Timing, schedule: PublicSchedule | undefined, estimate: number): string | undefined {
  const time = countdownTime(stage, timing, schedule, estimate);
  return time === undefined ? undefined : fillTemplate(STRINGS.liveCountdown, { time });
}

/** The same countdown as the time alone (`M:SS`), for the figure of the top bar. */
export function countdownTime(stage: Stage, timing: Timing, schedule: PublicSchedule | undefined, estimate: number): string | undefined {
  if (timing === 'manual') return undefined;
  const anchor = nextAnchor(stage, schedule);
  return anchor === undefined ? undefined : formatCountdown(anchor - estimate);
}

/**
 * The victim line: shown at once when the victim is known (D19), in `phase-2` and `locked` and in a halted match whose
 * victim was revealed; never in `phase-1` or `finished`. With `revealing` (a victim tour that has not stopped yet) it says
 * "revelando..." instead of the name.
 */
export function victimLine(
  stage: Stage,
  victim: number | undefined,
  nameOf: (faction: number) => string,
  revealing = false,
): string | undefined {
  const shown = stage === 'phase-2' || stage === 'locked' || stage === 'halted';
  if (!shown || victim === undefined) return undefined;
  // FR-330 (D19): while the victim tour has not stopped on the victim the name is not even looked up.
  if (revealing) return fillTemplate(STRINGS.liveVictimRevealing, { text: STRINGS.liveRevealing });
  return fillTemplate(STRINGS.liveVictim, { name: nameOf(victim) });
}

/** The label of the skip control of a tour (FR-341). */
export const skipLabel = (): string => STRINGS.tourSkip;

/** The development-only line that reports a skipped victim tour in the live panel (FR-320, D13). */
export const revealMismatchLine = (): string => STRINGS.liveRevealMismatch;

/** The winner line, only for a finished match. */
export function winnerLine(stage: Stage, winner: number | undefined, nameOf: (faction: number) => string): string | undefined {
  return stage === 'finished' && winner !== undefined ? fillTemplate(STRINGS.liveWinner, { name: nameOf(winner) }) : undefined;
}

/** The connection notice with the time left until the next attempt (`until` and `now` on the same clock, in ms). */
export const connectionNotice = (until: number, now: number): string =>
  fillTemplate(STRINGS.liveReconnecting, { time: formatCountdown(until - now) });
