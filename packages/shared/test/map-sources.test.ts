import { describe, expect, it } from 'vitest';
import { MAP_SOURCES, isMapSourceId, mapSourceIdOf } from '../src/map-sources';
import { checkPresentation } from '../src/presentation';
import { twoLandMap, twoLandPresentation } from './helpers/package-fixtures';

// Spec 052 FR-987: the optional `source` of the presentation data is a code of a closed list; the facts behind it live here.

const map = twoLandMap();

describe('spec 052 FR-987 the closed list of map sources', () => {
  it('FR-987 two sources, each with its licence and what was changed', () => {
    expect(Object.keys(MAP_SOURCES)).toStrictEqual(['natural-earth', 'cliopatria']);
    expect(MAP_SOURCES['natural-earth']).toMatchObject({ licence: 'public-domain', changes: 'simplified' });
    expect(MAP_SOURCES.cliopatria).toMatchObject({
      provider: 'Seshat Global History Databank',
      licence: 'cc-by-4.0',
      doi: '10.1038/s41597-025-04516-9',
      changes: 'filtered-simplified',
    });
  });

  it('FR-987 only a code of the list is one: not a text, not another type, not an inherited key', () => {
    expect(isMapSourceId('natural-earth')).toBe(true);
    expect(isMapSourceId('cliopatria')).toBe(true);
    for (const value of ['Natural Earth', 'mi-fuente', '', 'toString', '__proto__', 5, true, null, undefined, {}, ['cliopatria']]) {
      expect(isMapSourceId(value), JSON.stringify(value) ?? 'undefined').toBe(false);
    }
  });

  it('FR-987 data without a known code names no source', () => {
    expect(mapSourceIdOf({ source: 'cliopatria' })).toBe('cliopatria');
    for (const data of [{}, { source: 'mi-fuente' }, { source: 7 }, { source: null }, Object.create({ source: 'cliopatria' }) as unknown, null, 'natural-earth', undefined]) {
      expect(mapSourceIdOf(data)).toBeUndefined();
    }
  });

  it('FR-987 the package check accepts the field, with any value, so that a map never stops loading over it', () => {
    for (const source of ['natural-earth', 'cliopatria', 'mi-fuente', 5]) {
      expect(checkPresentation(map, { ...twoLandPresentation(), source }).ok, String(source)).toBe(true);
    }
    expect(checkPresentation(map, twoLandPresentation()).ok).toBe(true);
    // Every other field is still refused.
    expect(checkPresentation(map, { ...twoLandPresentation(), attribution: 'x' })).toStrictEqual({ ok: false, errors: [{ kind: 'presentation-unknown-field', location: { at: 'presentation' }, field: 'attribution' }] });
  });
});
