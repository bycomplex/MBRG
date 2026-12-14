import { describe, expect, it } from 'vitest';
import { adoptFragment, loadPlayer, type StorageLike } from '../src/core/play-token';
import { entryScreen } from '../src/core/play-entry';

const ID = 'AbCdEfGh01234567';
const PLAYER = 'player:Ab3_x-9.Qz1k';
const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0ken_-';

function memory(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

describe('FR-396 FR-397 FR-398 which screen a match link opens', () => {
  it('FR-396 no stored player: the join screen in a lobby and in a running match', () => {
    expect(entryScreen('lobby', false)).toBe('join');
    expect(entryScreen('running', false)).toBe('join');
  });

  it('FR-397 a stored player resumes: the lobby while waiting, the match once it runs', () => {
    expect(entryScreen('lobby', true)).toBe('lobby');
    expect(entryScreen('running', true)).toBe('match');
  });

  it('FR-396 a finished match and an expired lobby never offer a name field', () => {
    expect(entryScreen('ended', false)).toBe('closed-ended');
    expect(entryScreen('expired', false)).toBe('closed-expired');
  });

  it('FR-397 a stored player of a finished match still watches it, and of an expired lobby sees the plain state', () => {
    expect(entryScreen('ended', true)).toBe('match');
    expect(entryScreen('expired', true)).toBe('closed-expired');
  });
});

describe('FR-397 a personal link restores the player in another browser', () => {
  it('FR-397 a valid fragment is stored for the match and reported adopted', () => {
    const storage = memory();
    expect(adoptFragment(storage, ID, `#p=${encodeURIComponent(PLAYER)}&t=${TOKEN}`)).toBe(true);
    expect(loadPlayer(storage, ID)).toStrictEqual({ playerId: PLAYER, token: TOKEN });
  });

  it('FR-397 a missing or malformed fragment stores nothing and leaves an existing player alone', () => {
    const storage = memory();
    expect(adoptFragment(storage, ID, '')).toBe(false);
    expect(adoptFragment(storage, ID, '#t=x')).toBe(false);
    expect(loadPlayer(storage, ID)).toBeUndefined();
  });
});

describe('spec 020 FR-519 to FR-521 FR-524 a client-only match never opens the join screen', () => {
  it('FR-519 running: the scene as a spectator, with or without a stored player', () => {
    expect(entryScreen('running', false, true)).toBe('spectate');
    expect(entryScreen('running', true, true)).toBe('spectate');
  });

  it('FR-520 lobby: the plain waiting screen, with or without a stored player', () => {
    expect(entryScreen('lobby', false, true)).toBe('lobby-wait');
    expect(entryScreen('lobby', true, true)).toBe('lobby-wait');
  });

  it('FR-521 over or expired: as for a match with no stored player', () => {
    expect(entryScreen('ended', false, true)).toBe('closed-ended');
    expect(entryScreen('ended', true, true)).toBe('closed-ended');
    expect(entryScreen('expired', false, true)).toBe('closed-expired');
    expect(entryScreen('expired', true, true)).toBe('closed-expired');
  });

  it('FR-524 without the flag every combination is what it was', () => {
    for (const stage of ['lobby', 'running', 'ended', 'expired'] as const) {
      for (const has of [false, true]) expect(entryScreen(stage, has, false)).toBe(entryScreen(stage, has));
    }
  });
});

describe('spec 048 FR-843 a signed-in visitor has a door in a client-only (bot) match', () => {
  it('FR-843 signed in, lobby: the join screen, or the lobby when this browser holds a player', () => {
    expect(entryScreen('lobby', false, true, true)).toBe('join');
    expect(entryScreen('lobby', true, true, true)).toBe('lobby');
  });

  it('FR-843 signed in, running: the join screen, or the match as the stored player', () => {
    expect(entryScreen('running', false, true, true)).toBe('join');
    expect(entryScreen('running', true, true, true)).toBe('match');
  });

  it('FR-843 signed in, over or expired: as without a session (nothing to join)', () => {
    for (const has of [false, true]) {
      expect(entryScreen('ended', has, true, true)).toBe('closed-ended');
      expect(entryScreen('expired', has, true, true)).toBe('closed-expired');
    }
  });

  it('FR-843 FR-519 signed out, or no answer: spec 020 as it was', () => {
    for (const stage of ['lobby', 'running', 'ended', 'expired'] as const) {
      for (const has of [false, true]) expect(entryScreen(stage, has, true, false)).toBe(entryScreen(stage, has, true));
    }
  });

  it('FR-843 the session changes nothing for a match with no flag', () => {
    for (const stage of ['lobby', 'running', 'ended', 'expired'] as const) {
      for (const has of [false, true]) expect(entryScreen(stage, has, false, true)).toBe(entryScreen(stage, has));
    }
  });
});
