import { describe, expect, it } from 'vitest';
import { windowOf, MAX_DOM_ROWS } from '../src/core/board-window';
import { emptyImportState } from '../src/core/import-curation';
import type { PreparedMap, PreparedTerritory } from '../src/core/import-messages';
import { addFaction, assignFactions, autoAssignColors, prepareErrors, prepareState, setFactionColor } from '../src/core/import-prepare';
import {
  canvasToLonLat,
  curationDownloadName,
  factionTerritoryCounts,
  filterTerritories,
  hitTestLandTerritory,
  isPointOnLand,
  lonLatToCanvas,
  prepareWarningText,
  previewFrame,
} from '../src/core/import-prepare-view';

function makePrepared(count: number): PreparedMap {
  const territories: PreparedTerritory[] = [];
  for (let i = 0; i < count; i++) {
    const lon = -10 + (i % 40) * 0.5;
    const lat = 35 + Math.floor(i / 40) * 0.5;
    const ring = new Float32Array([lon, lat, lon + 0.4, lat, lon + 0.4, lat + 0.4, lon, lat + 0.4, lon, lat]);
    territories.push({
      key: `t${i}`,
      type: 'land',
      name: `Territorio ${i}`,
      units: [`u${i}`],
      faction: i % 2 === 0 ? 'f1' : 'f2',
      rings: [ring],
    });
  }
  return {
    territories,
    factions: [
      { key: 'f1', name: 'Norte', color: '#c45b4d' },
      { key: 'f2', name: 'Sur', color: '#5c8fc4' },
    ],
    other: [],
    extent: { west: -10, east: 10, south: 35, north: 48 },
    errors: [],
  };
}

describe('FR-959 FR-960 prepare step view model', () => {
  it('handles 1,000 territories with windowed rendering capped at MAX_DOM_ROWS', () => {
    const prepared = makePrepared(1000);
    const state = prepareState(emptyImportState('big.geojson', 'Grande'), prepared);
    const all = filterTerritories(state, prepared, '');
    expect(all).toHaveLength(1000);
    const win = windowOf(all.length, 4000, 360, 40);
    expect(win.last - win.first).toBeLessThanOrEqual(MAX_DOM_ROWS);
    expect(win.height).toBe(40_000);
    const filtered = filterTerritories(state, prepared, 'Territorio 999');
    expect(filtered.map((t) => t.key)).toStrictEqual(['t999']);
  });

  it('round-trips 2-D preview projection and detects land vs water', () => {
    const prepared = makePrepared(4);
    const frame = previewFrame(prepared.extent, 512, 464);
    const pt = lonLatToCanvas(frame, -9.8, 35.2);
    const back = canvasToLonLat(frame, pt.x, pt.y);
    expect(back.lon).toBeCloseTo(-9.8, 4);
    expect(back.lat).toBeCloseTo(35.2, 4);
    expect(hitTestLandTerritory(prepared, -9.8, 35.2)?.key).toBe('t0');
    expect(isPointOnLand(prepared, -9.8, 35.2)).toBe(true);
    expect(isPointOnLand(prepared, -15, 30)).toBe(false);
  });

  it('produces live Spanish warnings for duplicate faction colours and empty factions before converting', () => {
    const prepared = makePrepared(4);
    let state = prepareState(emptyImportState('small.geojson', 'Demo'), prepared);
    expect(prepareErrors(state, prepared)).toStrictEqual([]);

    // Duplicate colour warning
    const dupColor = setFactionColor(state, 'f2', '#c45b4d');
    const colorErrs = prepareErrors(dupColor, prepared);
    expect(colorErrs.some((e) => e.kind === 'duplicate-color')).toBe(true);
    expect(prepareWarningText(colorErrs[0]!, dupColor)).toContain('#c45b4d');

    // Empty faction warning
    const added = addFaction(state, 'Este', '#6b9e59');
    const emptyErrs = prepareErrors(added.state, prepared);
    expect(emptyErrs.some((e) => e.kind === 'faction-without-territory')).toBe(true);
    expect(prepareWarningText(emptyErrs[0]!, added.state)).toContain('Este');

    // Bulk assign fixes empty faction and updates counts
    state = assignFactions(added.state, [prepared.territories[0]!], added.key);
    expect(prepareErrors(state, prepared)).toStrictEqual([]);
    const counts = factionTerritoryCounts(state, prepared);
    expect(counts.get(added.key)).toBe(1);

    // Auto-assign colours gives distinct colours
    const colored = autoAssignColors(state);
    expect(new Set(colored.factions.map((f) => f.color)).size).toBe(3);
    expect(curationDownloadName('España 1833')).toBe('espa-a-1833-borrador.json');
  });
});
