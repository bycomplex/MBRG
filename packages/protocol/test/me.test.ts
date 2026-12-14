import { describe, expect, it } from 'vitest';
import { SIGN_IN_CODES, encodeMe, isAvatarRef, isDiscordId, readMe } from '../src/index';
import type { Me } from '../src/index';

// Spec 048 FR-825: the reply of `GET /me`, and the closed sign-in codes of FR-821.

const ANA: Me = { signedIn: true, discordId: '123456789012345678', name: 'Ana', avatar: 'a_ffffffffffffffffffffffffffffffff', admin: false };

describe('Me wire (spec 048 FR-825)', () => {
  it('a signed-out caller is exactly {"signedIn":false}', () => {
    expect(encodeMe({ signedIn: false })).toBe('{"signedIn":false}');
    expect(readMe({ signedIn: false })).toStrictEqual({ ok: true, value: { signedIn: false } });
  });

  it('a signed-in caller has the five members in a fixed order, whatever the order of the input', () => {
    const text = '{"signedIn":true,"discordId":"123456789012345678","name":"Ana","avatar":"a_ffffffffffffffffffffffffffffffff","admin":false}';
    expect(encodeMe(ANA)).toBe(text);
    expect(encodeMe({ admin: false, avatar: 'a_ffffffffffffffffffffffffffffffff', name: 'Ana', discordId: '123456789012345678', signedIn: true })).toBe(text);
    expect(readMe(JSON.parse(text))).toStrictEqual({ ok: true, value: ANA });
  });

  it('a null avatar is written as null and read back', () => {
    const me: Me = { ...ANA, signedIn: true, avatar: null } as Me;
    expect(encodeMe(me)).toBe('{"signedIn":true,"discordId":"123456789012345678","name":"Ana","avatar":null,"admin":false}');
    expect(readMe(JSON.parse(encodeMe(me)))).toStrictEqual({ ok: true, value: me });
  });

  it('the encoder refuses a bad id, name, avatar, flag, an extra member, and a signed-out caller with members', () => {
    for (const bad of [
      { ...ANA, discordId: '1234' },
      { ...ANA, name: '' },
      { ...ANA, avatar: 'bad avatar!' },
      { ...ANA, admin: 'no' },
      { ...ANA, extra: 1 },
      { signedIn: false, discordId: '123456789012345678' },
      { signedIn: 'yes' },
    ]) {
      expect(() => encodeMe(bad as unknown as Me), JSON.stringify(bad)).toThrow(RangeError);
    }
  });

  it('the decoder refuses a missing or unknown member, naming it, and a body that is not an object', () => {
    expect(readMe({ signedIn: true, discordId: ANA.signedIn ? ANA.discordId : '', name: 'Ana', avatar: null })).toStrictEqual({ ok: false, field: 'admin' });
    expect(readMe({ signedIn: false, extra: 1 })).toStrictEqual({ ok: false, field: 'extra' });
    expect(readMe({ signedIn: true, discordId: '12', name: 'Ana', avatar: null, admin: false })).toStrictEqual({ ok: false, field: 'discordId' });
    for (const v of [null, [], 'x', 3]) expect(readMe(v)).toStrictEqual({ ok: false, field: 'body' });
  });

  it('a Discord id is 17 to 20 digits and an avatar reference is a Discord hash', () => {
    expect(['1'.repeat(16), '1'.repeat(17), '1'.repeat(20), '1'.repeat(21), 'a'.repeat(17)].map(isDiscordId)).toStrictEqual([false, true, true, false, false]);
    expect(['f'.repeat(32), `a_${'0'.repeat(32)}`, '', 'a b', 'f'.repeat(31), 'F'.repeat(32)].map(isAvatarRef)).toStrictEqual([true, true, false, false, false, false]);
  });

  it('FR-821 the sign-in codes are the closed list', () => {
    expect([...SIGN_IN_CODES]).toStrictEqual(['state', 'denied', 'discord', 'unavailable']);
  });
});
