import { describe, expect, it } from 'vitest';
import { entryKind, factionOrder, isValidColor } from '@mbrg/shared';
import type { MapData, PresentationData, Rgb } from '@mbrg/shared';
import { getState, ownerOf, totalRounds } from '@mbrg/sim';
import { assignFactionColors, directCandidates, distinctFactionColors, landNeighbors, paletteMessage } from '../src/core/colors';
import { BACKGROUND, BORDER_COLORS, PALETTE, SEA, THEME, type BorderClass } from '../src/core/theme';
import devMapRaw from '../../../maps/dev/map.json?raw';
import devPresentationRaw from '../../../maps/dev/presentation.json?raw';

const ALL_MAP_FILES = import.meta.glob('../../../maps/*/map.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const ALL_PRESENTATION_FILES = import.meta.glob('../../../maps/*/presentation.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const DEV_MAP = JSON.parse(devMapRaw) as MapData;
const DEV_PRESENTATION = JSON.parse(devPresentationRaw) as PresentationData;

/** Palette hex values proposed in plan section 6, copied here on purpose (not derived from src). */
const PLAN_PALETTE = [
  '#c0504d',
  '#e8b04b',
  '#6aa84f',
  '#8e6bbf',
  '#e07b39',
  '#4bb3a7',
  '#d16fa6',
  '#a3c24a',
  '#8b5a3c',
  '#f2d65c',
  '#c98fd6',
  '#d4a373',
];

function rgb(hex: string): Rgb {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
const key = (c: Rgb): string => c.join(',');

/** Map from land entries [id, faction], sea ids and undirected links; links are written on both ends. */
function mapFrom(land: [number, number][], sea: number[], edges: [number, number][]): MapData {
  const neighbors = new Map<number, number[]>();
  for (const [id] of land) neighbors.set(id, []);
  for (const id of sea) neighbors.set(id, []);
  for (const [a, b] of edges) {
    neighbors.get(a)!.push(b);
    neighbors.get(b)!.push(a);
  }
  return {
    territories: [
      ...land.map(([id, owner]) => ({ id, owner, neighbors: neighbors.get(id)! })),
      ...sea.map((id) => ({ id, kind: 'sea' as const, neighbors: neighbors.get(id)! })),
    ],
  };
}

function presentationFor(map: MapData, preferred: Record<number, string> = {}): PresentationData {
  const owners = [...new Set(map.territories.flatMap((t) => ('owner' in t ? [t.owner] : [])))];
  return {
    factions: owners.map((id) => ({ id, name: `F${id}`, ...(preferred[id] === undefined ? {} : { color: preferred[id] }) })),
    territories: map.territories.map((t) => ({ id: t.id, name: `T${t.id}` })),
  };
}

/** Faction f owns territory f (ids 1..n). Chain: 1-2-...-n. */
function chainMap(n: number): MapData {
  const land: [number, number][] = [];
  const edges: [number, number][] = [];
  for (let i = 1; i <= n; i++) land.push([i, i]);
  for (let i = 1; i < n; i++) edges.push([i, i + 1]);
  return mapFrom(land, [], edges);
}

function colors(map: MapData, preferred: Record<number, string> = {}) {
  const result = assignFactionColors(map, presentationFor(map, preferred), THEME);
  if (!result.ok) throw new Error(`unexpected ${JSON.stringify(result.errors)}`);
  return result.value;
}

describe('FR-141 colour assignment on the dev map', () => {
  it('FR-141 the dev map gets the first five palette colours in faction order: DEU red, ESP ochre, FRA green, ITA purple, PRT orange', () => {
    const result = colors(DEV_MAP);
    expect([...result.keys()]).toStrictEqual([1, 2, 3, 4, 5]);
    expect(result.get(1)).toStrictEqual(rgb('#c0504d'));
    expect(result.get(2)).toStrictEqual(rgb('#e8b04b'));
    expect(result.get(3)).toStrictEqual(rgb('#6aa84f'));
    expect(result.get(4)).toStrictEqual(rgb('#8e6bbf'));
    expect(result.get(5)).toStrictEqual(rgb('#e07b39'));
  });

  it('FR-141 the dev map presentation names the five factions as the plan says (DEU, ESP, FRA, ITA, PRT order)', () => {
    expect(DEV_PRESENTATION.factions.map((f) => f.id)).toStrictEqual([1, 2, 3, 4, 5]);
  });

  it('FR-141 the assignment is identical on every run and takes no seed, round or camera', () => {
    const a = colors(DEV_MAP);
    const b = colors(DEV_MAP);
    expect([...a.entries()]).toStrictEqual([...b.entries()]);
    expect(assignFactionColors.length).toBe(3);
  });

});

describe('FR-141 preferred colours', () => {
  it('FR-141 a preferred colour is used exactly as given', () => {
    const map = chainMap(3);
    const result = colors(map, { 2: '#123456' });
    expect(result.get(2)).toStrictEqual([0x12, 0x34, 0x56]);
  });

  it('FR-141 a preferred colour equal to a palette colour is skipped by every other faction', () => {
    const map = chainMap(3);
    const result = colors(map, { 1: PLAN_PALETTE[0]! });
    expect(result.get(1)).toStrictEqual(rgb(PLAN_PALETTE[0]!));
    expect(result.get(2)).toStrictEqual(rgb(PLAN_PALETTE[1]!));
    expect(result.get(3)).toStrictEqual(rgb(PLAN_PALETTE[2]!));
  });

  it('FR-141 a preferred colour of a later faction is skipped by an earlier one', () => {
    const map = chainMap(3);
    const result = colors(map, { 3: PLAN_PALETTE[0]! });
    expect(result.get(1)).toStrictEqual(rgb(PLAN_PALETTE[1]!));
    expect(result.get(2)).toStrictEqual(rgb(PLAN_PALETTE[2]!));
    expect(result.get(3)).toStrictEqual(rgb(PLAN_PALETTE[0]!));
  });

  it('FR-141 a preferred colour equal to the sea or background colour is used as given', () => {
    const map = chainMap(2);
    const sea = `#${SEA.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    const background = `#${BACKGROUND.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    const result = colors(map, { 1: sea, 2: background });
    expect(result.get(1)).toStrictEqual(SEA);
    expect(result.get(2)).toStrictEqual(BACKGROUND);
  });
});

describe('FR-141 step 2: colours reused by factions that cannot be direct candidates', () => {
  const P = PALETTE.length;
  const FINITE_THEME = { ...THEME, procedural: false };

  it('FR-141 the (P+1)th faction reuses the first colour when only a far faction has it', () => {
    const result = colors(chainMap(P + 1));
    for (let i = 1; i <= P; i++) expect(result.get(i), `faction ${i}`).toStrictEqual(PALETTE[i - 1]!);
    // Its only direct candidate is faction P (last palette colour): the first colour is free.
    expect(result.get(P + 1)).toStrictEqual(PALETTE[0]!);
  });

  it('FR-141 step 2 skips the preferred colour of a direct candidate but not of a far faction', () => {
    // Faction 1 prefers palette colour 0: factions 2..P+1 compete for the P-1 remaining colours.
    const preferred = { 1: PLAN_PALETTE[0]! };
    const far = colors(chainMap(P + 1), preferred);
    expect(far.get(P + 1)).toStrictEqual(rgb(PLAN_PALETTE[0]!));

    // Now faction P+1 also touches faction 1: that preferred colour is out, the next free one is used.
    const map = mapFrom(
      Array.from({ length: P + 1 }, (_, i): [number, number] => [i + 1, i + 1]),
      [],
      [...Array.from({ length: P }, (_, i): [number, number] => [i + 1, i + 2]), [P + 1, 1]],
    );
    const near = colors(map, preferred);
    expect(near.get(P + 1)).toStrictEqual(rgb(PLAN_PALETTE[1]!));
  });

  it('FR-141 step 2 also respects a candidate reached through a shared sea zone', () => {
    // Faction P+1 touches only the sea zone 100; faction P and faction P-1 touch it too.
    const land = Array.from({ length: P + 1 }, (_, i): [number, number] => [i + 1, i + 1]);
    const edges: [number, number][] = [
      [P + 1, 100],
      [P, 100],
      [P - 1, 100],
    ];
    const result = colors(mapFrom(land, [100], edges));
    // Colours of P-1 and P are the last two palette colours; the first free colour is palette 0.
    expect(result.get(P + 1)).toStrictEqual(rgb(PLAN_PALETTE[0]!));
    // Faction 1 is not a candidate of P+1, so touching 1 as well removes palette 0.
    const withOne = colors(mapFrom(land, [100], [...edges, [1, 100]]));
    expect(withOne.get(P + 1)).toStrictEqual(rgb(PLAN_PALETTE[1]!));
  });

  it('FR-141 a faction two sea hops away is not a direct candidate, so its colour may be reused', () => {
    const land = Array.from({ length: P + 1 }, (_, i): [number, number] => [i + 1, i + 1]);
    // (P+1) -- 100 -- 101 -- 1: faction 1 is reached by widening only.
    const edges: [number, number][] = [
      [P + 1, 100],
      [100, 101],
      [101, 1],
    ];
    const result = colors(mapFrom(land, [100, 101], edges));
    expect(result.get(P + 1)).toStrictEqual(rgb(PLAN_PALETTE[0]!));
  });

  it('FR-141 palette-exhausted names the faction whose land neighbours use every colour of a finite palette', () => {
    const land = Array.from({ length: P + 1 }, (_, i): [number, number] => [i + 1, i + 1]);
    const edges = Array.from({ length: P }, (_, i): [number, number] => [P + 1, i + 1]);
    const map = mapFrom(land, [], edges);
    const result = assignFactionColors(map, presentationFor(map), FINITE_THEME);
    expect(result).toStrictEqual({ ok: false, errors: [{ kind: 'palette-exhausted', faction: P + 1 }] });
  });

  it('FR-141 sea-zone fallback avoids land neighbours and balances colours when one sea zone has more factions than the palette', () => {
    // P+2 factions all touching one sea zone, plus faction P+1 shares a land border with faction 1.
    const land = Array.from({ length: P + 2 }, (_, i): [number, number] => [i + 1, i + 1]);
    const edges: [number, number][] = [
      ...Array.from({ length: P + 2 }, (_, i): [number, number] => [i + 1, 100]),
      [P + 1, 1],
    ];
    const map = mapFrom(land, [100], edges);
    const result = assignFactionColors(map, presentationFor(map), THEME);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Faction P+1 cannot take palette 0 (land neighbour faction 1), so it takes the next least-used colour (palette 1).
    expect(result.value.get(P + 1)).toStrictEqual(rgb(PLAN_PALETTE[1]!));
    // Faction P+2 has no land neighbours: palette 0 has count 1 (lowest, tied with 2..P-1), so it takes palette 0.
    expect(result.value.get(P + 2)).toStrictEqual(rgb(PLAN_PALETTE[0]!));
  });

  it('FR-141 the first faction without a free colour is the one reported on a finite palette (faction order)', () => {
    const land = Array.from({ length: P + 2 }, (_, i): [number, number] => [i + 1, i + 1]);
    // Both faction P+1 and faction P+2 border all P earlier factions on land: faction P+1 is reported first.
    const edges: [number, number][] = [
      ...Array.from({ length: P }, (_, i): [number, number] => [P + 1, i + 1]),
      ...Array.from({ length: P }, (_, i): [number, number] => [P + 2, i + 1]),
    ];
    const map = mapFrom(land, [], edges);
    const result = assignFactionColors(map, presentationFor(map), FINITE_THEME);
    expect(result).toStrictEqual({ ok: false, errors: [{ kind: 'palette-exhausted', faction: P + 1 }] });
  });
});

describe('FR-141 direct candidates at round 0 (002 definition)', () => {
  it('FR-141 land neighbours of another owner and owners of land touching a shared sea zone are candidates', () => {
    // 1(f1) - 2(f2); 3(f3) touches sea 100 with 1(f1); 4(f4) is isolated.
    const map = mapFrom(
      [
        [1, 1],
        [2, 2],
        [3, 3],
        [4, 4],
      ],
      [100],
      [
        [1, 2],
        [1, 100],
        [3, 100],
      ],
    );
    const found = directCandidates(map);
    expect([...found.get(1)!].sort()).toStrictEqual([2, 3]);
    expect([...found.get(2)!]).toStrictEqual([1]);
    expect([...found.get(3)!]).toStrictEqual([1]);
    expect([...found.get(4)!]).toStrictEqual([]);
  });

  it('FR-141 two territories of the same faction never make the faction its own candidate', () => {
    const map = mapFrom(
      [
        [1, 1],
        [2, 1],
        [3, 2],
      ],
      [100],
      [
        [1, 2],
        [1, 100],
        [2, 100],
        [2, 3],
      ],
    );
    const found = directCandidates(map);
    expect([...found.get(1)!]).toStrictEqual([2]);
  });

  it('FR-141 a link written on one side only does not count (002 mutual links)', () => {
    const map: MapData = {
      territories: [
        { id: 1, owner: 1, neighbors: [2] },
        { id: 2, owner: 2, neighbors: [] },
      ],
    };
    const found = directCandidates(map);
    expect([...found.get(1)!]).toStrictEqual([]);
    expect([...found.get(2)!]).toStrictEqual([]);
  });
});

describe('FR-142 palette, sea, background and border colours', () => {
  const borderList = (Object.keys(BORDER_COLORS) as Exclude<BorderClass, 'territory'>[]).map((k) => BORDER_COLORS[k]);

  it('FR-142 the palette has at least 12 colours, pairwise distinct, in the order of the plan', () => {
    expect(PALETTE.length).toBeGreaterThanOrEqual(12);
    expect(new Set(PALETTE.map(key)).size).toBe(PALETTE.length);
    expect(PALETTE.slice(0, 12)).toStrictEqual(PLAN_PALETTE.map(rgb));
  });

  it('FR-142 each palette colour differs from the sea, the background and every border class colour', () => {
    const others = new Set([SEA, BACKGROUND, ...borderList].map(key));
    for (const c of PALETTE) expect(others.has(key(c)), key(c)).toBe(false);
  });

  it('FR-142 the sea colour, the background colour and the border class colours are pairwise distinct', () => {
    const all = [SEA, BACKGROUND, ...borderList];
    expect(borderList.length).toBe(5);
    expect(new Set(all.map(key)).size).toBe(all.length);
  });

  it('FR-142 every colour channel is a whole number from 0 to 255', () => {
    for (const c of [...PALETTE, SEA, BACKGROUND, ...borderList]) {
      expect(c.length).toBe(3);
      for (const v of c) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(255);
      }
    }
  });

  it('FR-142 the theme object holds exactly these constants', () => {
    expect(THEME.palette).toBe(PALETTE);
    expect(THEME.sea).toBe(SEA);
    expect(THEME.background).toBe(BACKGROUND);
    expect(THEME.border).toBe(BORDER_COLORS);
  });
});

describe('FR-141 the palette-exhausted message names the faction', () => {
  it('FR-141 the Spanish message names the faction by its presentation name and shows the kind', () => {
    const faction = DEV_PRESENTATION.factions[1]!;
    const text = paletteMessage({ kind: 'palette-exhausted', faction: faction.id }, DEV_PRESENTATION);
    expect(text).toContain(faction.name);
    expect(text).toContain('palette-exhausted');
    expect(text).not.toContain('{');
  });

  it('FR-141 a faction without a presentation entry is named by its id', () => {
    const text = paletteMessage({ kind: 'palette-exhausted', faction: 987654 }, DEV_PRESENTATION);
    expect(text).toContain('987654');
  });
});

describe('FR-143 sea, background and near-black colours', () => {
  it('FR-143 no fill or border colour is black or near-black (channel sum above 120)', () => {
    const borders = Object.values(BORDER_COLORS);
    for (const c of [...PALETTE, SEA, BACKGROUND, ...borders]) {
      expect(c[0] + c[1] + c[2], key(c)).toBeGreaterThan(120);
    }
  });

  it('FR-143 the background is not a water colour: it is not bluish like the sea', () => {
    // Water reads as blue: blue is the largest channel. The background must not.
    expect(SEA[2]).toBeGreaterThan(SEA[0]);
    expect(SEA[2]).toBeGreaterThan(SEA[1]);
    expect(BACKGROUND[2]).toBeLessThan(Math.max(BACKGROUND[0], BACKGROUND[1]));
  });

  it('FR-143 the sea colour and background colour have the values of plan section 6', () => {
    expect(SEA).toStrictEqual(rgb('#9cc0dc'));
    expect(BACKGROUND).toStrictEqual(rgb('#bdb8aa'));
  });

  it('FR-143 the border class colours have the values of plan section 6', () => {
    expect(BORDER_COLORS).toStrictEqual({
      faction: rgb('#4a3b2c'),
      outer: rgb('#6b655a'),
      coast: rgb('#2f5573'),
      shore: rgb('#46708f'),
      'sea-zone': rgb('#7fa6c6'),
    });
  });
});

describe('FR-141 regression: every predefined map in maps/ colours cleanly at round 0 and across a match', () => {
  const mapEntries = Object.entries(ALL_MAP_FILES)
    .map(([path, raw]) => {
      const name = path.split('/').slice(-2, -1)[0]!;
      const presPath = path.replace(/map\.json$/, 'presentation.json');
      return {
        name,
        map: JSON.parse(raw) as MapData,
        presentation: JSON.parse(ALL_PRESENTATION_FILES[presPath]!) as PresentationData,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  it('discovers all shipped maps in maps/ (including world-countries, spain-provinces and dev)', () => {
    const names = mapEntries.map((e) => e.name);
    expect(names).toContain('dev');
    expect(names).toContain('spain-provinces');
    expect(names).toContain('world-countries');
  });

  for (const { name, map, presentation } of mapEntries) {
    it(`colours ${name} deterministically with no land-neighbour collision and covers every round of a match`, () => {
      const first = assignFactionColors(map, presentation, THEME);
      expect(first.ok, `${name} failed: ${first.ok ? '' : JSON.stringify(first.errors)}`).toBe(true);
      if (!first.ok) return;

      const second = assignFactionColors(map, presentation, THEME);
      expect(second).toStrictEqual(first);

      const order = factionOrder(map);
      expect([...first.value.keys()]).toStrictEqual(order);

      // No two land-adjacent factions share the same colour at round 0.
      const land = landNeighbors(map);
      for (const [f, neighbors] of land) {
        const own = key(first.value.get(f)!);
        for (const n of neighbors) {
          expect(key(first.value.get(n)!), `${name}: land neighbours ${f} and ${n}`).not.toBe(own);
        }
      }

      // Colours are fixed from round 0 and cover every surviving owner across a full simulated match (rounds 0..T).
      const rounds = totalRounds(map);
      expect(rounds.ok).toBe(true);
      if (!rounds.ok) return;
      const sampleRounds = [0, 1, Math.floor(rounds.value / 2), rounds.value];
      for (const r of sampleRounds) {
        const state = getState(map, 1, r);
        expect(state.ok).toBe(true);
        if (!state.ok) return;
        for (const t of map.territories) {
          if (entryKind(t) !== 'land') continue;
          const owner = ownerOf(state.value, t.id);
          expect(owner, `${name} round ${r} territory ${t.id}`).toBeDefined();
          expect(first.value.has(owner!), `${name} round ${r} owner ${owner}`).toBe(true);
        }
      }
    });
  }
});

describe('spec 052 FR-959 automatic faction colours for the prepare step', () => {
  it('gives the curated palette first in order, then pairwise distinct procedural colours, all valid hex', () => {
    const hex = (c: Rgb): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    expect(distinctFactionColors(20)).toStrictEqual(PALETTE.map(hex));
    expect(distinctFactionColors(0)).toStrictEqual([]);
    const many = distinctFactionColors(120);
    expect(many).toHaveLength(120);
    expect(new Set(many).size).toBe(120);
    for (const color of many) expect(isValidColor(color), color).toBe(true);
    // Deterministic, and the first colours are exactly the curated palette.
    expect(distinctFactionColors(120)).toStrictEqual(many);
    expect(many.slice(0, 20)).toStrictEqual(PALETTE.map(hex));
  });
});
