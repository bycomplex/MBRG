// Tests for Spec 046 (FR-793..FR-809, NFR-222..NFR-225): dedicated create screen routing,
// map catalog metadata and duration formatting, candidate filter, sharp-corner cartographic invariants.
import { describe, expect, it } from 'vitest';
import { chooseScene } from '../src/core/live-address';
import {
  filterChoices,
  formatEstimatedDuration,
  mapCatalogCard,
  mapDisplayName,
  parseMapCounts,
} from '../src/core/map-catalog';
import { enter, type EnterActions } from '../src/ui/enter';
import playDomSource from '../src/ui/play-dom.ts?raw';
import playJoinSource from '../src/ui/play-join.ts?raw';
import playLobbySource from '../src/ui/play-lobby.ts?raw';
import livePanelSource from '../src/ui/live-panel.ts?raw';
import { PANEL_CSS } from '../src/ui/live-panel-style';

function testActions(debug: boolean): EnterActions & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    debug: debug ? async () => void calls.push('debug') : undefined,
    live: (id, spectate) => void calls.push(spectate === true ? `live:${id}:spectate` : `live:${id}`),
    message: (text) => void calls.push(`message:${text}`),
    start: () => void calls.push('start'),
    create: () => void calls.push('create'),
    capture: () => void calls.push('capture'),
  };
}

describe('FR-795 dedicated create screen routing', () => {
  it('FR-795 chooseScene routes ?create=1 and ?create to the create scene in both builds', async () => {
    for (const dev of [true, false]) {
      for (const search of ['?create=1', '?create']) {
        expect(chooseScene(search, dev), `${dev}:${search}`).toStrictEqual({ kind: 'create' });
        const a = testActions(dev);
        await enter(search, dev, a);
        expect(a.calls).toStrictEqual(['create']);
      }
    }
  });

  it('FR-795 match and seed precedence stays intact when create is also present', () => {
    const id = 'AbCdEfGh01234567';
    expect(chooseScene(`?match=${id}&create=1`, false)).toStrictEqual({ kind: 'live', matchId: id });
    expect(chooseScene('?seed=1&create=1', true)).toStrictEqual({ kind: 'debug' });
    expect(chooseScene('?seed=1&create=1', false)).toStrictEqual({ kind: 'message', error: 'need-match' });
  });
});

describe('FR-796 map catalog presentation, counts and duration', () => {
  it('FR-796 known official maps get Spanish display names and unknown ids fall back to the raw id', () => {
    expect(mapDisplayName('spain-provinces')).toContain('España');
    expect(mapDisplayName('world-countries')).toContain('Mundo');
    expect(mapDisplayName('world-1815')).toContain('1815');
    expect(mapDisplayName('spain-municipios')).toContain('Municipios');
    expect(mapDisplayName('custom-iberia-1250')).toBe('custom-iberia-1250');
  });

  it('FR-796 formatEstimatedDuration formats minutes and hours cleanly', () => {
    expect(formatEstimatedDuration(51, 45)).toBe('38 min');
    expect(formatEstimatedDuration(192, 45)).toBe('2 h 24 min');
    expect(formatEstimatedDuration(80, 45)).toBe('1 h');
    expect(formatEstimatedDuration(1, 15)).toBe('1 min');
  });

  it('FR-796 parseMapCounts extracts faction and territory counts from both real map.json and legacy shapes, returning undefined on invalid input', () => {
    expect(parseMapCounts({ factions: [{}, {}, {}], territories: [{}, {}, {}, {}] })).toStrictEqual({
      factions: 3,
      territories: 4,
    });
    expect(
      parseMapCounts({
        territories: [
          { id: 1, owner: 1, neighbors: [2] },
          { id: 2, owner: 2, neighbors: [1, 3] },
          { id: 3, kind: 'sea', neighbors: [2] },
        ],
      }),
    ).toStrictEqual({
      factions: 2,
      territories: 2,
    });
    expect(parseMapCounts(null)).toBeUndefined();
    expect(parseMapCounts({})).toBeUndefined();
    expect(parseMapCounts({ factions: [], territories: [{}] })).toBeUndefined();
  });

  it('FR-796 mapCatalogCard computes rounds and duration when counts and interval are given, and never assigns another map static plate', () => {
    const spain = mapCatalogCard('spain-provinces', { factions: 52, territories: 52 }, 45);
    expect(spain.name).toContain('España');
    expect(spain.factions).toBe(52);
    expect(spain.rounds).toBe(51);
    expect(spain.estimatedDuration).toBe('38 min');
    expect(spain.thumbnailUrl).toBeUndefined();

    const dev = mapCatalogCard('dev', { factions: 5, territories: 82 }, 45);
    expect(dev.thumbnailUrl).toBe('/atlas/dev-s101-r1.webp');

    const fallback = mapCatalogCard('unknown-community-map', undefined, 45);
    expect(fallback.name).toBe('unknown-community-map');
    expect(fallback.factions).toBeUndefined();
    expect(fallback.rounds).toBeUndefined();
    expect(fallback.estimatedDuration).toBeUndefined();
    expect(fallback.thumbnailUrl).toBeUndefined();
  });
});

describe('FR-807 desktop prediction candidate quick filter', () => {
  const sample = [
    { faction: 1, name: 'Álava' },
    { faction: 2, name: 'Albacete' },
    { faction: 3, name: 'Cádiz' },
    { faction: 4, name: 'Santa Cruz de Tenerife' },
  ];

  it('FR-807 filters case-insensitively and accent-insensitively, returning all when query is blank', () => {
    expect(filterChoices(sample, '')).toHaveLength(4);
    expect(filterChoices(sample, '   ')).toHaveLength(4);
    expect(filterChoices(sample, 'alava').map((c) => c.faction)).toStrictEqual([1]);
    expect(filterChoices(sample, 'CADIZ').map((c) => c.faction)).toStrictEqual([3]);
    expect(filterChoices(sample, 'tenerife').map((c) => c.faction)).toStrictEqual([4]);
    expect(filterChoices(sample, 'zzzz')).toStrictEqual([]);
  });
});

describe('FR-799..FR-802 Join and Lobby hierarchy, private link safety, and metadata', () => {
  it('FR-799 linkRow uses secondary button styling instead of competing primary gold', () => {
    expect(playDomSource).toContain("'hud-btn hud-secondary'");
    expect(playDomSource).not.toContain("'hud-btn primary'");
  });

  it('FR-800 personalBlock collapses behind a disclosure and disables Share', () => {
    expect(playJoinSource).toContain("h('details', 'hud-personal-disclosure'");
    expect(playJoinSource).toContain('{ shareable: false }');
  });

  it('FR-801 Lobby displays map name and pace context from the public match read', () => {
    expect(playLobbySource).toContain('mapDisplayName(read.value.mapId)');
    expect(playLobbySource).toContain('durationText(timing.i)');
    expect(playLobbySource).toContain('STRINGS.lobbyMeta');
  });
});

describe('FR-803..FR-809 NFR-222 Live Match mobile and desktop fixes', () => {
  it('FR-803 places mobile victim banner above predictBox and stacks duel sides on phone', () => {
    expect(livePanelSource).toContain('command.insertBefore(victim, predictBox)');
    expect(PANEL_CSS).toContain('.hud[data-layout="phone"] .hud-duel-sides { flex-direction: column;');
  });

  it('FR-804 hides mobile minimap by default behind an on-demand toggle button', () => {
    expect(livePanelSource).toContain('STRINGS.hudMinimapToggle');
    expect(PANEL_CSS).toContain('.hud[data-layout="phone"]:not([data-minimap="open"]) .hud-mini { display: none; }');
  });

  it('FR-805 compacts mobile round strip to a single row and hides when no history exists', () => {
    expect(PANEL_CSS).toContain('.hud[data-layout="phone"] .hud-controls { flex-direction: row;');
    expect(PANEL_CSS).toContain('.hud[data-layout="phone"][data-history="none"] .hud-strip');
  });

  it('FR-806..FR-809 deduplicates desktop countdown, adds >12 candidate filter, simplifies arrows, and auto-sizes leaderboard', () => {
    expect(PANEL_CSS).toContain('.hud[data-layout="desk"] .hud-predict-count { display: none; }');
    expect(PANEL_CSS).toContain('.hud[data-layout="desk"] .hud-nav-ends { display: none; }');
    expect(livePanelSource).toContain('view.choices.length > 12');
    expect(livePanelSource).toContain('filterChoices(view.choices');
    expect(PANEL_CSS).toContain('.hud-right:has(.hud-boardscroll) { display: flex; flex-direction: column; height: auto;');
  });
});
