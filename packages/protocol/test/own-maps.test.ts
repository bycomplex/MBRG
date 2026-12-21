import { describe, expect, it } from 'vitest';
import { OWN_MAP_KEYS, encodeOwnMap, encodeOwnMapList, readOwnMap, readOwnMapList, type OwnMap } from '../src/index';

const MAP: OwnMap = {
  id: `u-${'ab12'.repeat(6)}cd`,
  name: 'Mapa de España',
  version: 3,
  digest: 'a'.repeat(64),
  territories: 120,
  factions: 8,
  bytes: 90_000,
  flags: false,
  updatedAt: 1_766_000_000_000,
};

describe('spec 052 own-map wire (FR-975)', () => {
  it('writes the members in the key order, and the list in the order given', () => {
    const text = encodeOwnMap(MAP);
    expect(Object.keys(JSON.parse(text) as object)).toStrictEqual(OWN_MAP_KEYS.filter((k) => k !== 'pending'));
    expect(text).toBe(
      '{"id":"u-ab12ab12ab12ab12ab12ab12cd","name":"Mapa de España","version":3,"digest":"' + 'a'.repeat(64) + '","territories":120,"factions":8,"bytes":90000,"flags":false,"updatedAt":1766000000000}',
    );
    const other = { ...MAP, id: `u-${'z'.repeat(26)}`, name: 'Otro' };
    expect(encodeOwnMapList({ items: [MAP, other] })).toBe(`{"items":[${text},${encodeOwnMap(other)}]}`);
    expect(encodeOwnMapList({ items: [] })).toBe('{"items":[]}');
  });

  it('round trips one map and a list', () => {
    const one = readOwnMap(JSON.parse(encodeOwnMap(MAP)));
    expect(one.ok && one.value).toStrictEqual(MAP);
    const list = readOwnMapList(JSON.parse(encodeOwnMapList({ items: [MAP, MAP] })));
    expect(list.ok && list.value.items).toHaveLength(2);
  });

  it('the encoder refuses a member outside the list, a missing one, and a bad value', () => {
    expect(() => encodeOwnMap({ ...MAP, ownerId: 'discord:1' } as unknown as OwnMap)).toThrow();
    const { digest: _digest, ...noDigest } = MAP;
    expect(() => encodeOwnMap(noDigest as OwnMap)).toThrow();
    for (const patch of [{ id: 'dev' }, { name: '' }, { name: ' x' }, { version: 0 }, { digest: 'A'.repeat(64) }, { factions: 1 }, { flags: 'no' }, { updatedAt: -1 }, { bytes: 1.5 }]) {
      expect(() => encodeOwnMap({ ...MAP, ...patch } as unknown as OwnMap), JSON.stringify(patch)).toThrow();
    }
    expect(() => encodeOwnMapList({ items: 'x' } as unknown as { items: OwnMap[] })).toThrow();
  });

  it('the reader refuses the same things, and any extra member', () => {
    const raw = JSON.parse(encodeOwnMap(MAP)) as Record<string, unknown>;
    expect(readOwnMap({ ...raw, owner: 'x' }).ok).toBe(false);
    for (const patch of [{ id: 'dev' }, { name: 5 }, { version: 0 }, { digest: 'xyz' }, { territories: 0 }, { flags: 1 }]) {
      expect(readOwnMap({ ...raw, ...patch }).ok, JSON.stringify(patch)).toBe(false);
    }
    const { name: _name, ...noName } = raw;
    expect(readOwnMap(noName).ok).toBe(false);
    expect(readOwnMapList({ items: [raw], extra: 1 }).ok).toBe(false);
    expect(readOwnMapList({ items: [{ ...raw, flags: 1 }] }).ok).toBe(false);
  });
});
