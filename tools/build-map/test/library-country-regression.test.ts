import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const LIBRARY = new URL('../../../apps/web/public/library/countries/', import.meta.url);

interface MainCountry {
  rotation?: number;
  seas: number;
  playable: number;
}

// Countries whose stored map changed from main (bf1337f8) when tiny territories started
// growing instead of lowering minPieceSize. The sea plan, rotation and playable zones must
// not regress from that main baseline.
const MAIN_COUNTRIES: Readonly<Record<string, MainCountry>> = {
  AU: { rotation: undefined, seas: 4, playable: 11 },
  BS: { rotation: undefined, seas: 1, playable: 30 },
  CN: { rotation: undefined, seas: 8, playable: 32 },
  CO: { rotation: undefined, seas: 2, playable: 33 },
  EG: { rotation: undefined, seas: 3, playable: 27 },
  GB: { rotation: undefined, seas: 3, playable: 232 },
  GL: { rotation: undefined, seas: 3, playable: 6 },
  ID: { rotation: undefined, seas: 1, playable: 33 },
  IN: { rotation: undefined, seas: 3, playable: 36 },
  JP: { rotation: undefined, seas: 1, playable: 47 },
  MV: { rotation: undefined, seas: 1, playable: 21 },
  MX: { rotation: undefined, seas: 3, playable: 32 },
  MY: { rotation: undefined, seas: 1, playable: 16 },
  NO: { rotation: undefined, seas: 10, playable: 21 },
  NZ: { rotation: 186.8900311393665, seas: 9, playable: 24 },
  PE: { rotation: undefined, seas: 1, playable: 26 },
  PF: { rotation: undefined, seas: 1, playable: 5 },
  PH: { rotation: undefined, seas: 2, playable: 118 },
  RU: { rotation: 277.7522550310474, seas: 3, playable: 85 },
  SC: { rotation: undefined, seas: 1, playable: 26 },
  US: { rotation: 113.57407143234559, seas: 7, playable: 51 },
  VE: { rotation: undefined, seas: 3, playable: 25 },
};

interface StoredCountry {
  rotation?: number;
  seas?: unknown[];
  zones: unknown[];
  exclude: string[];
}

describe('spec 052 grown country maps keep the main sea plan and rotation', () => {
  it('keeps rotation, sea count and playable zones for every country that differs from main', () => {
    expect(Object.keys(MAIN_COUNTRIES)).toHaveLength(22);
    for (const [id, main] of Object.entries(MAIN_COUNTRIES)) {
      const stored = JSON.parse(readFileSync(new URL(`${id}.json`, LIBRARY), 'utf8')) as StoredCountry;
      expect(stored.rotation, `${id} rotation`).toStrictEqual(main.rotation);
      expect(stored.seas?.length ?? 0, `${id} seas`).toBeGreaterThanOrEqual(main.seas);
      expect(stored.zones.length - stored.exclude.length, `${id} playable zones`).toBeGreaterThanOrEqual(main.playable);
    }
  });
});
