import type { MatchEvent } from '@mbrg/protocol';
import { describe, expect, it } from 'vitest';
import { lateByMs, openPhaseSeconds, serverTimeOf } from '../src/core/announce';

// Spec 041 FR-756: the seconds of a countdown are the time left when the message is posted, not when the server reported it.
const schedule = (reportedTime: number, c1 = 35_000): MatchEvent => ({ type: 'schedule', seq: 2, stage: 'phase-1', schedule: { c1, c2: 60_000, a: 65_000 }, reportedTime });
const applied: MatchEvent = { type: 'round-applied', seq: 1, round: 1, record: { round: 1, eliminated: 1, absorber: 2, transferred: [1] }, stateDigest: 'd'.repeat(64), appliedAt: 5_000 } as MatchEvent;

describe('FR-756 a countdown counts from the posting', () => {
  it('FR-756 a late posting loses its lateness: 30 s left at the report, 4 s late, 26 s shown', () => {
    expect(openPhaseSeconds(schedule(5_000))).toBe(30);
    expect(openPhaseSeconds(schedule(5_000), 4_000)).toBe(26);
    expect(openPhaseSeconds(schedule(5_000), 0)).toBe(30);
  });

  it('FR-756 a posting later than the anchor has no countdown', () => {
    expect(openPhaseSeconds(schedule(5_000), 30_000)).toBeUndefined();
    expect(openPhaseSeconds(schedule(5_000), 45_000)).toBeUndefined();
  });

  it('FR-756 the server instant of an event is its report, the time it was applied or the time its phase closed', () => {
    expect(serverTimeOf(schedule(7_000))).toBe(7_000);
    expect(serverTimeOf(applied)).toBe(5_000);
    expect(serverTimeOf({ type: 'phase-closed', seq: 1, round: 1, phase: 1, at: 9_000 } as MatchEvent)).toBe(9_000);
    expect(serverTimeOf({ type: 'results', seq: 1, round: 1, phase: 1 } as MatchEvent)).toBeUndefined();
  });

  it('FR-756 the lateness is how much longer the bot took than the server between two events, never negative, none without an anchor', () => {
    const anchor = { server: 5_000, bot: 100_000 };
    expect(lateByMs(anchor, 104_000, 5_000)).toBe(4_000);
    expect(lateByMs(anchor, 130_000, 35_000)).toBe(0);
    expect(lateByMs(anchor, 131_000, 35_000)).toBe(1_000);
    expect(lateByMs(anchor, 90_000, 5_000)).toBe(0);
    expect(lateByMs(undefined, 104_000, 5_000)).toBe(0);
    expect(lateByMs(anchor, 104_000, undefined)).toBe(0);
  });
});
