import { describe, expect, it } from 'vitest';
import {
  DISCORD_NAMESPACE,
  encodeEvent,
  encodeJoinReply,
  encodePage,
  encodePlayerListItem,
  isDiscordPlayerId,
  isJoinedPlayerId,
  isTokenPlayerId,
  localPartOf,
  namespaceOf,
  readEvent,
  readJoinReply,
  readPlayersPage,
} from '../src/index';
import type { JoinReply, MatchEvent, PlayerListItem, PublicMatch } from '../src/index';

// Spec 048 T8 (FR-829): a player who joined with a Discord session is `discord:<snowflake>`. The id of a player who holds a
// match token is `player:<local id>` or that; `isJoinedPlayerId` stays `player:` only (a client player id is never it).

const ID = '123456789012345678';
const DISCORD = `discord:${ID}`;
const TOKEN = 'Tq7_-' + 'a'.repeat(38);
const hex = (c: string): string => c.repeat(64);
const match: PublicMatch = {
  matchId: 'm-1',
  mapId: 'dev',
  mapDigest: hex('a'),
  totalRounds: 2,
  timing: 'manual',
  commitment: hex('c'),
  stage: 'lobby',
  appliedRounds: 0,
  state: { mode: 'classic', round: 0, owners: [[1, 1], [2, 2], [3, 3]] },
  stateDigest: hex('d'),
  lastSeq: 1,
  reportedTime: 1_000_000,
  playerCount: 1,
};

describe('ids of token-holding players (spec 048 FR-829)', () => {
  it('the namespace is `discord` and the id is the snowflake of 17 to 20 digits', () => {
    expect(DISCORD_NAMESPACE).toBe('discord');
    expect([DISCORD, `discord:${'1'.repeat(17)}`, `discord:${'1'.repeat(20)}`].map(isDiscordPlayerId)).toStrictEqual([true, true, true]);
    for (const bad of ['discord:1234', `discord:${'1'.repeat(21)}`, 'discord:abc', 'web:' + ID, 'player:Ab3', `discord:${ID}\n`, '', null, 7]) {
      expect(isDiscordPlayerId(bad), String(bad)).toBe(false);
    }
  });

  it('a token player id is `player:<local id>` or `discord:<snowflake>`; the joined-by-name test stays `player:` only', () => {
    expect(isTokenPlayerId(DISCORD)).toBe(true);
    expect(isTokenPlayerId('player:Ab3_x-9.Qz1k')).toBe(true);
    expect(isTokenPlayerId('web:Ana')).toBe(false);
    expect(isTokenPlayerId('discord:Ana')).toBe(false);
    expect(isJoinedPlayerId(DISCORD)).toBe(false);
    expect(isJoinedPlayerId('player:Ab3_x-9.Qz1k')).toBe(true);
  });

  it('the parts of a namespaced id', () => {
    expect(namespaceOf(DISCORD)).toBe('discord');
    expect(localPartOf(DISCORD)).toBe(ID);
    expect(namespaceOf('player:Ab3_x-9.Qz1k')).toBe('player');
    expect(localPartOf('player:Ab3_x-9.Qz1k')).toBe('Ab3_x-9.Qz1k');
  });
});

describe('the wire carries a discord player id wherever a player id of a token holder goes', () => {
  const joined: JoinReply = { playerId: DISCORD, name: 'Ana', playerToken: TOKEN, match };

  it('a join reply round trips with a discord id and still refuses a client or malformed one', () => {
    const text = encodeJoinReply(joined);
    expect(JSON.parse(text).playerId).toBe(DISCORD);
    expect(readJoinReply(JSON.parse(text))).toStrictEqual({ ok: true, value: joined });
    for (const bad of ['web:Ana', 'discord:Ana', 'discord:12']) {
      expect(() => encodeJoinReply({ ...joined, playerId: bad }), bad).toThrow(RangeError);
      expect(readJoinReply({ ...JSON.parse(text), playerId: bad }), bad).toStrictEqual({ ok: false, field: 'playerId' });
    }
  });

  it('a page of players and a player-joined event carry it too', () => {
    const items: PlayerListItem[] = [
      { playerId: DISCORD, name: 'Ana', joinedSeq: 2 },
      { playerId: 'player:Zz9', name: 'Beto', joinedSeq: 3 },
    ];
    const page = encodePage({ items }, encodePlayerListItem);
    expect(readPlayersPage(JSON.parse(page))).toStrictEqual({ ok: true, value: { items } });
    const event: MatchEvent = { type: 'player-joined', seq: 4, playerId: DISCORD, name: 'Ana' };
    expect(encodeEvent(event)).toBe(`{"type":"player-joined","seq":4,"playerId":"${DISCORD}","name":"Ana"}`);
    expect(readEvent(JSON.parse(encodeEvent(event)))).toStrictEqual({ status: 'known', event });
  });
});
