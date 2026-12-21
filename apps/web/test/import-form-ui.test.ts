import { describe, expect, it } from 'vitest';
import type { SourceSummary } from '@mbrg/build-map/importer';
import {
  DETAIL_OPTIONS,
  PROJECTION_OPTIONS,
  defaultMapName,
  formatBytes,
  formatExcludeText,
  formatFilterText,
  formatLatRange,
  formatLonRange,
  formReadiness,
  groupableProperties,
  initialFactionCount,
  parseExcludeText,
  parseFilterText,
  suggestImportState,
} from '../src/core/import-form-model';
import { emptyImportState } from '../src/core/import-curation';
import entrySource from '../src/ui/entry.ts?raw';
import { stripComments } from './helpers/scan';

const SAMPLE_SUMMARY: SourceSummary = {
  features: 52,
  skippedNull: 0,
  positions: 12000,
  extent: { west: -18.2, east: 4.3, south: 27.6, north: 43.8 },
  properties: [
    { name: 'codigo', features: 52, types: ['string'], distinctValues: 52, unique: true, firstValues: ['01', '02', '03'] },
    { name: 'provincia', features: 52, types: ['string'], distinctValues: 52, unique: true, firstValues: ['Alava', 'Albacete', 'Alicante'] },
    { name: 'comunidad', features: 52, types: ['string'], distinctValues: 19, unique: false, firstValues: ['Andalucia', 'Aragon', 'Asturias'] },
  ],
};

describe('FR-957 FR-958 import form model', () => {
  it('suggests map name, key column and name column from inspect summary', () => {
    const state = suggestImportState('provincias_espana.geojson', SAMPLE_SUMMARY);
    expect(state.mapName).toBe('provincias espana');
    expect(state.columns.key).toBe('codigo');
    expect(state.columns.name).toStrictEqual(['provincia']);
    expect(initialFactionCount(state, SAMPLE_SUMMARY)).toBe(52);
    expect(groupableProperties(SAMPLE_SUMMARY).map((p) => p.name)).toStrictEqual(['comunidad']);

    const grouped = { ...state, factionBy: { property: 'comunidad' } };
    expect(initialFactionCount(grouped, SAMPLE_SUMMARY)).toBe(19);
  });

  it('uses approved Spanish projection labels and image detail labels with pixel sizes', () => {
    expect(PROJECTION_OPTIONS.map((p) => [p.id, p.label])).toStrictEqual([
      ['laea', 'Regional'],
      ['equal-earth', 'Mundial'],
      ['robinson', 'Clásica'],
    ]);
    expect(DETAIL_OPTIONS.map((d) => [d.side, d.label, d.px])).toStrictEqual([
      [1024, 'Ligero', '1024 px'],
      [2048, 'Normal', '2048 px'],
      [4096, 'Muy detallado', '4096 px'],
    ]);
  });

  it('formats bytes and coordinate bounds in Spanish', () => {
    expect(formatBytes(5 * 1024 * 1024)).toBe('5,0 MB');
    expect(formatBytes(512 * 1024)).toBe('512 KB');
    expect(formatLonRange(SAMPLE_SUMMARY.extent)).toBe('18,2° O a 4,3° E');
    expect(formatLatRange(SAMPLE_SUMMARY.extent)).toBe('27,6° N a 43,8° N');
    expect(defaultMapName('espana-comunidades.geojson')).toBe('espana comunidades');
  });

  it('parses and formats advanced filters and exclusions', () => {
    const filters = parseFilterText('comunidad = Andalucia, Galicia; pop >= 100; bbox = -10, 35, 5, 44');
    expect(filters).toStrictEqual([
      { property: 'comunidad', in: ['Andalucia', 'Galicia'] },
      { property: 'pop', gte: 100 },
      { bbox: [-10, 35, 5, 44], mode: 'intersects' },
    ]);
    expect(formatFilterText(filters)).toBe('comunidad = Andalucia, Galicia; pop >= 100; bbox = -10, 35, 5, 44');
    expect(parseExcludeText('Ceuta, Melilla\n51')).toStrictEqual(['Ceuta', 'Melilla', '51']);
    expect(formatExcludeText(['Ceuta', 'Melilla'])).toBe('Ceuta, Melilla');
  });

  it('checks form readiness before preparing', () => {
    const empty = emptyImportState('a.geojson', '');
    expect(formReadiness(empty, false).ok).toBe(false);
    expect(formReadiness(empty, true).ok).toBe(false);
    const ready = suggestImportState('provincias.geojson', SAMPLE_SUMMARY);
    expect(formReadiness(ready, true)).toStrictEqual({ ok: true });
    expect(formReadiness({ ...ready, params: { ...ready.params, side: 8192 } }, true).ok).toBe(false);
  });

  it('lazy-loads the importer UI from entry.ts so first load stays free of @mbrg/build-map', () => {
    const code = stripComments(entrySource);
    expect(code).toMatch(/import\(\s*['"]\.\/import-main['"]\s*\)/);
    expect(code).not.toMatch(/^\s*import\b[^;]*import-main/m);
  });
});
