import { describe, expect, it } from 'vitest';
import { CURATION_KIND_ORDER, type ViewerWarning } from '@mbrg/build-map/importer';
import { ERROR_ORDER, UPLOAD_FRAME_ITEMS } from '@mbrg/protocol';
import { ID_IMAGE_KIND_ORDER, PRESENTATION_KIND_ORDER, VALIDATION_KIND_ORDER } from '@mbrg/shared';
import {
  stageProgress,
  importErrorItem,
  jobFailureItems,
  uploadFailureItems,
  viewerWarningText,
} from '../src/core/import-errors';
import { errorText } from '../src/core/live-text';
import { JOB_STAGES, type JobFailure } from '../src/core/import-messages';

const SOURCE_KINDS = [
  'invalid-source',
  'unsupported-geometry',
  'unsupported-crs',
  'coordinates-not-degrees',
  'source-too-large',
  'projected-crs',
  'unknown-dbf-encoding',
  'invalid-dbf-text',
] as const;

const PIPELINE_KINDS = [
  'antimeridian-edge',
  'selection-too-wide',
  'empty-inset',
  'unit-in-two-insets',
  'inset-outside-image',
  'insets-overlap',
  'inset-hides-land',
  'no-sea-seeds',
  'seed-outside-frame',
  'seed-not-water',
  'duplicate-seed-pixel',
  'territory-below-min-size',
  'vanished-entry',
  'unreachable-exclave',
  'unknown-sea',
  'too-many-tiles',
  'tile-name-too-long',
  'invalid-input',
  'invalid-png',
  'png-round-trip-mismatch',
  'empty-flag-atlas',
  'flag-atlas-too-large',
  'flag-bad-format',
  'flag-invalid-png',
  'flag-too-large',
  'flag-too-many',
  'flag-svg-no-size',
  'flag-decode-failed',
  'flag-tainted-canvas',
  'invalid-flag-cell',
  'invalid-stripe-flag',
  'flag-atlas-encode-failed',
  'commons-no-response',
  'commons-rate-limited',
  'commons-empty',
  'commons-too-large',
  'commons-unusable',
  'own-flag-invalid-author',
  'own-flag-invalid-url',
  'own-flag-not-free',
  'own-flag-commons-link',
] as const;

const BROWSER_PREPARE_KINDS = ['duplicate-faction-name', 'duplicate-color', 'too-few-factions'] as const;

describe('FR-962 Spanish error mapping covers every error kind', () => {
  it('maps every importer, protocol, browser-prepare, package-check, and upload-frame error kind to non-empty Spanish text', () => {
    const allKinds = new Set<string>([
      ...SOURCE_KINDS,
      ...CURATION_KIND_ORDER,
      ...PIPELINE_KINDS,
      ...BROWSER_PREPARE_KINDS,
      ...VALIDATION_KIND_ORDER,
      ...PRESENTATION_KIND_ORDER,
      ...ID_IMAGE_KIND_ORDER,
      ...ERROR_ORDER,
      ...UPLOAD_FRAME_ITEMS,
      'network',
      'retry',
      'fatal',
    ]);
    expect(allKinds.size).toBeGreaterThan(95);

    for (const kind of allKinds) {
      const item = importErrorItem(kind, {
        path: 'params.side',
        unit: 'u1',
        name: 'Andalucia',
        color: '#c45b4d',
        crs: 'EPSG:25830',
        type: 'Point',
        count: 1,
        cap: 9999,
        retryAfter: 12,
      });
      expect(item.title.trim().length, `${kind} title`).toBeGreaterThan(0);
      expect(item.detail.trim().length, `${kind} detail`).toBeGreaterThan(0);
      expect(item.title, `${kind} title placeholder`).not.toMatch(/\{\w+\}/);
      expect(item.detail, `${kind} detail placeholder`).not.toMatch(/\{\w+\}/);
    }
  });

  it('puts plain-Spanish guidance first and technical detail at the end for coordinates-not-degrees', () => {
    const item = importErrorItem('coordinates-not-degrees');
    expect(item.title).toBe('El archivo usa metros en lugar de grados');
    expect(item.detail).toContain('coordenadas de longitud y latitud');
    expect(item.detail).toMatch(/WGS84 \/ EPSG:4326\.\)$/);
  });

  it('names the territory that is too small, and says it can be left out', () => {
    const item = importErrorItem('territory-below-min-size', { territory: 'ESP-5815', name: 'Ceuta', pixels: 1, largest: 1 });
    expect(item.title).toBe('Ceuta es demasiado pequeño para este detalle');
    expect(item.detail).toContain('excluye esta zona');
    expect(importErrorItem('territory-below-min-size').title).toBe('Un territorio es demasiado pequeño para este detalle');
  });

  it('names the islands out of reach and gives the option that joins them', () => {
    const item = importErrorItem('unreachable-exclave', { territories: [27, 28], names: ['Las Palmas', 'Tenerife'], reach: 64 });
    expect(item.title).toBe('Las Palmas, Tenerife: demasiado lejos del resto del mapa');
    expect(item.detail).toContain('Alcance para unir exclaves');
    expect(importErrorItem('unreachable-exclave').title).toBe('Un territorio aislado no puede unirse a su vecino');
  });

  it('maps every JobFailure problem, upload failure, stage, and ViewerWarning cleanly', () => {
    const failures: JobFailure[] = [
      { ok: false, problem: 'file-too-large', bytes: 50 * 1024 * 1024, cap: 40 * 1024 * 1024 },
      { ok: false, problem: 'image-not-supported' },
      { ok: false, problem: 'side-too-large', side: 8192, cap: 4096 },
      { ok: false, problem: 'import', stage: 'sources', errors: [{ kind: 'coordinates-not-degrees', file: 'a.geojson', feature: 0 }] },
      { ok: false, problem: 'worker-failed' },
      { ok: false, problem: 'cancelled' },
      { ok: false, problem: 'busy' },
    ];
    for (const f of failures) {
      const items = jobFailureItems(f);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.title).not.toMatch(/\{\w+\}/);
        expect(item.detail).not.toMatch(/\{\w+\}/);
      }
    }

    expect(stageProgress().map((s) => s.stage)).toStrictEqual([...JOB_STAGES]);

    const warnings: ViewerWarning[] = [
      { kind: 'textureAbove2048', size: 4096 },
      { kind: 'entriesAbove65535', entries: 70000 },
      { kind: 'factionsAbove65535', factions: 70000 },
      { kind: 'paletteExhaustedFaction', faction: 'Norte' },
    ];
    for (const w of warnings) {
      const text = viewerWarningText(w);
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toMatch(/\{\w+\}/);
    }

    const pkgErrs = uploadFailureItems('invalid-package', ['bad-map-name', 'missing-file']);
    expect(pkgErrs).toHaveLength(2);
    const rateErrs = uploadFailureItems('rate-limited', undefined, 15);
    expect(rateErrs[0]!.detail).toContain('15 s');
  });

  it('regression: existing viewer error texts remain unchanged', () => {
    expect(errorText('unknown-match')).toBe('No existe ninguna partida con ese identificador. No se dibuja ningún mapa.');
    expect(errorText('digest-mismatch')).toBe('Los archivos del mapa no coinciden con la huella de la partida. No se dibuja nada.');
    expect(errorText('both')).toBe('La dirección no puede llevar a la vez una semilla y el identificador de una partida.');
    expect(errorText('need-match')).toBe('Hace falta el identificador de una partida en la dirección.');
    expect(errorText('bad-match')).toBe('El identificador de la partida de la dirección no es válido.');
  });
});
