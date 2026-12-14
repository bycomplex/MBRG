// Spec 048 FR-837 (web): the Join screen of a signed-in visitor shows the display name and joins with the account; a signed-out
// visitor sees today's screen. The DOM is not available here: the decision is pure and the wiring is scanned; the screens are
// reviewed in screenshots (.claude/review/048/).
import { describe, expect, it } from 'vitest';
import type { Me } from '@mbrg/protocol';
import { joinAccountOf } from '../src/core/account';
import joinSource from '../src/ui/play-join.ts?raw';
import entrySource from '../src/ui/play-main.ts?raw';
import controlSource from '../src/ui/account-control.ts?raw';
import { codeOnly, languageViolations, stripComments } from './helpers/scan';

const ACCOUNT: Me = { signedIn: true, discordId: '123456789012345678', name: 'Ana', avatar: null, admin: false };

describe('FR-837 who joins with the account', () => {
  it('FR-837 a signed-in visitor joins as their display name; anybody else joins as today', () => {
    expect(joinAccountOf(ACCOUNT)).toBe('Ana');
    expect(joinAccountOf({ signedIn: false })).toBeUndefined();
    expect(joinAccountOf(undefined)).toBeUndefined();
  });
});

describe('FR-837 FR-831 the join screen wiring', () => {
  const join = stripComments(joinSource);

  it('FR-837 the account join shows the name read-only and sends no name', () => {
    expect(join).toContain('deps.account');
    expect(join).toContain('readOnly');
    expect(join).toContain('.joinAsAccount(');
  });

  it('FR-831 the anonymous join is the one it was: the name rule, then the join with a name and no credentials', () => {
    expect(join).toContain('checkName(');
    expect(join).toMatch(/\.join\(deps\.matchId, \{ name: checked\.name/);
  });

  it('FR-837 FR-843 the door asks who the visitor is once, through the same account read, and only where it can matter', () => {
    const entry = stripComments(entrySource);
    expect(entry).toContain('readAccount(');
    expect(entry.match(/readAccount\(/g)?.length).toBe(1);
    // FR-843: the door asks before it names the screen, and tells the entry rule whether the visitor is signed in.
    expect(entry).toContain('entryScreen(stage, player !== undefined, clientOnly, me?.signedIn === true)');
    expect(entry).toMatch(/clientOnly \|\| player === undefined\) \? await readAccount\(net\)/);
    expect(stripComments(controlSource)).toContain('export async function readAccount');
    expect(codeOnly(joinSource)).not.toMatch(/\bfetch\s*\(/);
    expect(languageViolations(joinSource)).toStrictEqual([]);
  });
});
